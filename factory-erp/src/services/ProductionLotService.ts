import { where, doc, getDoc, Timestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
import { COLLECTIONS } from '../constants/collections';
import { documentNumberService } from './DocumentNumberService';
import { runBusinessTransaction, type TransactionContext } from './TransactionContext';
import { assertNotInFuture, assertOnOrAfter } from './dateCompatibility';
import { productionService } from './ProductionService';
import { quantityToKg } from './UomService';
import { db } from '../lib/firebase';
import {
  lotAllocatedQuantities,
  aggregateLotQuantities,
  type ProductionLot,
  type ProductionLotCreate,
  type ProductionLotStatus,
  type LotComponentLine,
} from '../types/firebase/production_lots';

/** Same set ProductionService uses for archive guards. */
const OPEN_ORDER_STATUSES = new Set<string>(['pending', 'approved', 'processing', 'partially_completed']);

/**
 * Normalize an operator-entered component weight to the exact document shape
 * the rules validate: all four keys present, quantity a finite non-negative
 * number, productName always a string (display text may be '').
 */
function normalizeIssuedLine(line: Partial<LotComponentLine>): LotComponentLine {
  if (!line?.productId) throw new Error('وزن صادر بدون منتج');
  if (typeof line.quantity !== 'number' || !Number.isFinite(line.quantity) || line.quantity < 0) {
    throw new Error(`الوزن الصادر للصنف ${line.productName || line.productId} يجب أن يكون رقماً غير سالب`);
  }
  return {
    productId: line.productId,
    productName: line.productName ?? '',
    unit: line.unit ?? '',
    quantity: line.quantity,
  };
}

/**
 * ProductionLotService — the تشغيلة (production lot / batch) registry.
 *
 * A lot is ONE material load charged into a machine, from which several
 * production orders (different pack sizes of the same product family) draw.
 * The service owns:
 *
 *  - `createLot`      — a shell the shop floor plans against (no orders yet).
 *  - `attachOrder`    — called from `createProductionOrder` when the order
 *                       carries `lotId`; freezes the member's allocation.
 *  - `startLot`       — the machine load: records the operator's issued
 *                       weights and flips planned → in_progress.
 *  - `completeLot`    — closes the lot once every member order has finished.
 *  - `cancelLot`      — refuses while members still exist (cancel the orders
 *                       first), mirroring `archiveBom`'s open-order guard.
 *
 * DELIBERATE SCOPE — what this service does NOT do:
 *
 *  - It does NOT move stock. Each member order's `completeProduction` keeps
 *    consuming `basis.items × (produced + scrap)` and posting its own F1–F5
 *    journal entries, exactly as before. The lot's issued weights are an
 *    additive shop-floor record of the real machine load, not a second,
 *    competing accounting path (a lot-level bulk issue would double-consume
 *    every member's completion).
 *  - It does NOT require same-BOM membership. Allocations are computed per
 *    member from that member's own frozen BOM snapshot, then aggregated; two
 *    pack-size variants of one mix share identical component ids, so their
 *    lot total is arithmetically exact.
 */
export class ProductionLotService {
  private static instance: ProductionLotService;

  private readonly lots: BaseService<ProductionLot>;

  private constructor() {
    this.lots = new BaseService<ProductionLot>(COLLECTIONS.PRODUCTION_LOTS);
  }

  static getInstance(): ProductionLotService {
    if (!ProductionLotService.instance) {
      ProductionLotService.instance = new ProductionLotService();
    }
    return ProductionLotService.instance;
  }

  /** Ordered shells for list views, newest first. */
  async listLots(params: {
    cursor?: unknown;
    pageSize?: number;
    status?: string;
    search?: string;
    /** Field the search term matches; defaults to the lot number. */
    searchField?: 'lotNumber' | 'name';
  } = {}): Promise<PaginatedResult<ProductionLot>> {
    if (params.search?.trim()) {
      const term = params.search.trim();
      // One field per search: a range filter and its orderBy must address the
      // same field, and matching number OR name in one query would need an
      // undeployed composite index. Both fields have a single-field index, so
      // the caller picks which one the term belongs to.
      const field = params.searchField === 'name' ? 'name' : 'lotNumber';
      const constraints: QueryConstraint[] = [
        where(field, '>=', term),
        where(field, '<=', term + '\uf8ff'),
      ];
      // NOTE — `status` is deliberately NOT combined with the search range.
      //
      // Doing so needs a `status + <search field>` composite that
      // `firestore.indexes.json` does not carry, so the query would fail at
      // runtime with FAILED_PRECONDITION — an empty list, which reads as "your
      // search found nothing". The UI therefore disables the status filter while
      // a search is active and says so, rather than silently returning lots the
      // filter visibly excludes.
      //
      // Adding the composites (`status ASC, lotNumber ASC` and `status ASC, name
      // ASC`) and deploying them is the real fix; until that ships, do not add
      // the constraint here.
      return this.lots.queryPaginated({
        constraints,
        orderByField: field,
        orderDirection: 'asc',
        limitCount: params.pageSize ?? 20,
        cursor: params.cursor,
      });
    }
    if (params.status) {
      return this.lots.queryPaginated({
        constraints: [where('status', '==', params.status)],
        orderByField: 'createdAt',
        orderDirection: 'desc',
        limitCount: params.pageSize ?? 20,
        cursor: params.cursor,
      });
    }
    return this.lots.queryPaginated({
      constraints: [],
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  async getLotById(id: string): Promise<ProductionLot | null> {
    return this.lots.getById(id);
  }

  /**
   * Orders currently in the lot, ANY status.
   *
   * Deliberately unfiltered: the lot lifecycle guards (`completeLot`,
   * `cancelLot`) must see cancelled and completed members too, and the detail
   * view reports each member's status. The single-field equality query keeps it
   * off a composite index.
   */
  async getOrdersByLot(lotId: string): Promise<import('../types/firebase/production_orders').ProductionOrder[]> {
    const orders = await productionService.listByLot(lotId);
    return orders;
  }

  /**
   * Create an empty lot shell. The shop floor plans the load first, then
   * raises member orders against it. `lotNumber` comes from the dedicated
   * `PLOT` document counter.
   */
  async createLot(data: ProductionLotCreate): Promise<ProductionLot> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const name = data.name?.trim();
    if (!name) throw new Error('اسم التشغيلة مطلوب');

    const issued = (data.issuedQuantities ?? []).map(normalizeIssuedLine);

    const lotNumber = await documentNumberService.next('PLOT', COLLECTIONS.PRODUCTION_LOTS);

    return runBusinessTransaction({
      operation: async (ctx) => {
        // Same two-hop auto-id shape every other service uses (doc(collectionRef)).
        const ref = doc(ctx.collectionRef(COLLECTIONS.PRODUCTION_LOTS));
        const docData = {
          lotNumber,
          name,
          status: 'planned' as ProductionLotStatus,
          plannedQuantities: [],
          ...(Number.isFinite(data.weightKg) && (data.weightKg ?? 0) > 0 ? { weightKg: data.weightKg } : {}),
          allocatedWeightKg: 0,
          ...(issued.length > 0 ? { issuedQuantities: issued } : {}),
          totalOrderQuantity: 0,
          orderCount: 0,
          productionOrderIds: [],
          ...(data.notes?.trim() ? { notes: data.notes.trim() } : {}),
          createdBy: ctx.userId,
        };
        ctx.set(ref, docData);
        // createdAt/updatedAt are stamped by ctx.set (stampMeta); the returned
        // value is the persisted shape the UI immediately renders.
        return {
          id: ref.id,
          ...docData,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        } as ProductionLot;
      },
      audit: {
        action: 'PRODUCTION_LOT_CREATED',
        resource: COLLECTIONS.PRODUCTION_LOTS,
        resourceId: (r) => r.id,
        metadata: { lotNumber, name },
      },
    });
  }

  /**
   * Membership, called INSIDE `createProductionOrder`'s transaction context
   * AFTER the lot has been freshly read there (transactions forbid
   * read-after-write, so the read is the caller's). Pure update on the fresh
   * snapshot: appends the member's allocation, ids and quantity. Status was
   * already re-checked by the caller against the same fresh snapshot.
   */
  attachOrder(
    lotId: string,
    lot: ProductionLot,
    order: { id: string; orderNumber: string; productId: string; productName?: string; bomId: string; quantity: number },
    allocation: ReturnType<typeof lotAllocatedQuantities>,
    ctx: TransactionContext,
  ): void {
    // The id comes from the caller's getById result, NOT from `lot`: an
    // in-transaction snapshot's data() does not carry the document id, and
    // addressing the update from it would silently write to id `undefined`.
    const lotRef = ctx.docRef(COLLECTIONS.PRODUCTION_LOTS, lotId);
    const planned = aggregateLotQuantities([
      (lot.plannedQuantities ?? []) as LotComponentLine[],
      allocation,
    ]);
    const orderIds = [...new Set([...(lot.productionOrderIds ?? []), order.id])];

    // Weigh the member's BOM requirement against the lot's load. Non-mass
    // components (packaging, pieces) cannot be converted to kilograms without a
    // density, so they contribute zero to the weigh-bridge; mass components do.
    const newWeightKg = allocation.reduce(
      (sum, line) => sum + (quantityToKg(line.quantity, line.unit) ?? 0),
      0,
    );
    const weightKg = lot.weightKg;
    if (weightKg && weightKg > 0) {
      const allocated = lot.allocatedWeightKg ?? 0;
      const availableKg = weightKg - allocated;
      if (newWeightKg > availableKg + 1e-9) {
        const maxQuantity = order.quantity > 0
          ? Math.max(0, Math.floor((order.quantity * availableKg) / newWeightKg))
          : 0;
        throw new Error(
          `التشغيلة لا تكفي لإنتاج الأمر ${order.orderNumber}: المطلوب ${newWeightKg.toFixed(2)} كغ والمتاح ${availableKg.toFixed(2)} كغ. الحد الأقصى التقريبي ${maxQuantity} من وحدات ${order.productId}.`,
        );
      }
    }

    ctx.update(lotRef, {
      plannedQuantities: planned,
      productionOrderIds: orderIds,
      orderCount: orderIds.length,
      totalOrderQuantity: (lot.totalOrderQuantity ?? 0) + order.quantity,
      allocatedWeightKg: (lot.allocatedWeightKg ?? 0) + newWeightKg,
      updatedAt: new Date(),
      updatedBy: ctx.userId,
    });

    ctx.addAuditEntry('PRODUCTION_LOT_ORDER_ATTACHED', COLLECTIONS.PRODUCTION_LOTS, lotId, {
      lotNumber: lot.lotNumber,
      orderNumber: order.orderNumber,
      orderQuantity: order.quantity,
    });
  }

  /**
   * THE MACHINE LOAD. Records the operator's issued weights (defaulting to the
   * planned recipe when omitted) and opens the lot. This is the moment the
   * 300 kg went into the mixer.
   */
  async startLot(
    id: string,
    issuedQuantities?: ProductionLot['issuedQuantities'],
    notes?: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const lot = await this.lots.getById(id);
    if (!lot) throw new Error('التشغيلة غير موجودة');
    if (lot.status !== 'planned') throw new Error('يمكن بدء التشغيلة من حالة التخطيط فقط');

    const issued = issuedQuantities && issuedQuantities.length > 0
      ? issuedQuantities.map(normalizeIssuedLine)
      : lot.plannedQuantities;
    if (!issued || issued.length === 0) {
      throw new Error(
        'لا توجد أوزان لصرفها: التشغيلة لا تحتوي أوامر إنتاج بعد، ولم تُدخل أوزان صرف يدوية. أضف أوامر الإنتاج أولاً أو أدخل الأوزان يدوياً.',
      );
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_LOTS, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as ProductionLot | undefined;
        if (!fresh) throw new Error('التشغيلة غير موجودة');
        if (fresh.status !== 'planned') throw new Error('يمكن بدء التشغيلة من حالة التخطيط فقط');

        const startedAt = new Date();
        assertNotInFuture(startedAt, 'Start date');
        const lotCreatedAt = fresh.createdAt ?? fresh.issuedAt;
        if (lotCreatedAt) {
          assertOnOrAfter(startedAt, lotCreatedAt, 'Start date', 'Lot creation date');
        }

        ctx.update(ref, {
          status: 'in_progress',
          issuedQuantities: issued,
          ...(notes?.trim() ? { notes: notes.trim() } : {}),
          startedBy: ctx.userId,
          startedAt,
          updatedAt: new Date(),
          updatedBy: ctx.userId,
        });
      },
      audit: {
        action: 'PRODUCTION_LOT_STARTED',
        resource: COLLECTIONS.PRODUCTION_LOTS,
        resourceId: id,
        metadata: { lotNumber: lot.lotNumber, componentCount: issued.length },
      },
    });
  }

  /**
   * Correct the recorded machine-load weights while the lot runs.
   *
   * `issuedQuantities` was write-once at start: a mistyped weight (a digit
   * dropped from 300 kg) stayed wrong for the life of the lot and there was no
   * way to fix it. Corrections are edits of a shop-floor record, so they are
   * only allowed on an `in_progress` lot, require a reason, and are audited
   * with that reason. The planned aggregates are NOT touched.
   */
  async updateIssuedQuantities(
    id: string,
    issuedQuantities: ProductionLot['issuedQuantities'],
    reason: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const lot = await this.lots.getById(id);
    if (!lot) throw new Error('التشغيلة غير موجودة');
    if (lot.status !== 'in_progress') {
      throw new Error('يمكن تصحيح الأوزان في تشغيلة قيد التنفيذ فقط');
    }
    if (!reason?.trim()) throw new Error('سبب تعديل الأوزان مطلوب');
    const issued = (issuedQuantities ?? []).map(normalizeIssuedLine);
    if (issued.length === 0) throw new Error('لا توجد أوزان لتسجيلها');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_LOTS, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as ProductionLot | undefined;
        if (!fresh) throw new Error('التشغيلة غير موجودة');
        if (fresh.status !== 'in_progress') {
          throw new Error('يمكن تصحيح الأوزان في تشغيلة قيد التنفيذ فقط');
        }
        ctx.update(ref, {
          issuedQuantities: issued,
          updatedAt: new Date(),
          updatedBy: ctx.userId,
        });
      },
      audit: {
        action: 'PRODUCTION_LOT_WEIGHTS_CORRECTED',
        resource: COLLECTIONS.PRODUCTION_LOTS,
        resourceId: id,
        metadata: {
          lotNumber: lot.lotNumber,
          reason: reason.trim(),
          componentCount: issued.length,
          before: lot.issuedQuantities ?? [],
          after: issued,
        },
      },
    });
  }

  /**
   * Re-read the lot's member orders INSIDE the transaction and classify them.
   *
   * The pre-flight checks in `completeLot` / `cancelLot` capture a member list in
   * the enclosing scope. On an optimistic-concurrency retry the operation body
   * re-runs with that SAME stale list, so the guard that exists precisely to
   * handle concurrency was the one part not re-evaluated under it — a member
   * order attached between the two reads, or moved out of the open set, was
   * invisible and the lot committed on stale membership.
   *
   * The membership is read from the lot document's own `productionOrderIds`,
   * which `attachOrder` maintains inside its own transaction, and each member is
   * fetched by DOCUMENT reference — the client SDK cannot run a query inside a
   * transaction at all, so this is the only way to see fresh membership from
   * inside the transaction's snapshot.
   *
   * Must be called in the READ phase, before any write.
   */
  private async readMembersInTransaction(
    ctx: TransactionContext,
    lot: ProductionLot,
  ): Promise<Array<{ orderNumber: string; status: string }>> {
    const ids = lot.productionOrderIds ?? [];
    const snaps = await Promise.all(
      ids.map((orderId) => ctx.get(ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, orderId))),
    );
    return snaps
      .map((snap, i) => {
        const data = snap.data() as { orderNumber?: string; status?: string } | undefined;
        // A member id with no readable document is reported by id rather than
        // dropped: silently ignoring it would let the lot close while a member the
        // lot still lists is unaccounted for.
        return { orderNumber: data?.orderNumber ?? ids[i] ?? '(unknown)', status: data?.status ?? 'unknown' };
      });
  }

  /**
   * Close the lot. Allowed once every member order has left the open set
   * (completed / cancelled / short-closed). A lot may also be closed from
   * `in_progress` — the load has been consumed, the packing orders are done.
   */
  async completeLot(id: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const lot = await this.lots.getById(id);
    if (!lot) throw new Error('التشغيلة غير موجودة');
    if (lot.status !== 'in_progress' && lot.status !== 'planned') {
      throw new Error('يمكن إغلاق التشغيلات في حالة التخطيط أو التنفيذ فقط');
    }

    // Fail fast so an obvious refusal costs nothing — but the AUTHORITATIVE check
    // is the in-transaction one below.
    const members = await this.getOrdersByLot(id);
    const stillOpen = members.filter((o) => OPEN_ORDER_STATUSES.has(o.status));
    if (stillOpen.length > 0) {
      const numbers = stillOpen.map((o) => o.orderNumber).join('، ');
      throw new Error(`لا يمكن إغلاق التشغيلة: لا تزال هناك أوامر إنتاج قيد التنفيذ (${numbers})`);
    }
    // Terminal members: a CANCELLED member has already detached its allocation
    // (its lotId stays on the document by design — clearing it would need a
    // dedicated rules branch), so it must not count as "the load was used".
    // A completed/short-closed member genuinely consumed its share.
    const consumedOrDone = members.filter((o) => o.status !== 'cancelled');
    if (consumedOrDone.length === 0) {
      throw new Error('لا يمكن إغلاق تشغيلة لا تحتوي أوامر إنتاج. ألغها إن لم تعد مطلوبة.');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_LOTS, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as ProductionLot | undefined;
        if (!fresh) throw new Error('التشغيلة غير موجودة');
        if (fresh.status !== 'in_progress' && fresh.status !== 'planned') {
          throw new Error('يمكن إغلاق التشغيلات في حالة التخطيط أو التنفيذ فقط');
        }

        // READ phase (ahead of the write below) — membership as of THIS attempt.
        const freshMembers = await this.readMembersInTransaction(ctx, fresh);
        const freshOpen = freshMembers.filter((o) => OPEN_ORDER_STATUSES.has(o.status));
        if (freshOpen.length > 0) {
          throw new Error(`لا يمكن إغلاق التشغيلة: لا تزال هناك أوامر إنتاج قيد التنفيذ (${freshOpen.map((o) => o.orderNumber).join('، ')})`);
        }
        if (freshMembers.filter((o) => o.status !== 'cancelled').length === 0) {
          throw new Error('لا يمكن إغلاق تشغيلة لا تحتوي أوامر إنتاج. ألغها إن لم تعد مطلوبة.');
        }

        const completedAt = new Date();
        assertNotInFuture(completedAt, 'Completion date');
        if (fresh.startedAt) {
          assertOnOrAfter(completedAt, fresh.startedAt, 'Completion date', 'Lot start date');
        }
        if (fresh.createdAt) {
          assertOnOrAfter(completedAt, fresh.createdAt, 'Completion date', 'Lot creation date');
        }

        ctx.update(ref, {
          status: 'completed',
          completedAt,
          updatedAt: new Date(),
          updatedBy: ctx.userId,
        });
      },
      audit: {
        action: 'PRODUCTION_LOT_COMPLETED',
        resource: COLLECTIONS.PRODUCTION_LOTS,
        resourceId: id,
        metadata: { lotNumber: lot.lotNumber },
      },
    });
  }

  /**
   * Cancel an EMPTY lot only. Cancelling a load whose members already consumed
   * stock would orphan the issue; cancel the member orders first (or complete
   * them). This mirrors `cancelProductionOrder`'s refuse-if-consumed stance.
   */
  async cancelLot(id: string, reason?: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const lot = await this.lots.getById(id);
    if (!lot) throw new Error('التشغيلة غير موجودة');
    if (lot.status === 'completed' || lot.status === 'cancelled') {
      throw new Error('لا يمكن إلغاء تشغيلة مكتملة أو ملغاة مسبقاً');
    }

    const members = await this.getOrdersByLot(id);
    // Same terminal-member semantics as completeLot: cancelled members have
    // already left the load, and completed members cannot be undone by a
    // cancel — only orders still in flight block it.
    const blocking = members.filter((o) => o.status !== 'cancelled');
    if (blocking.length > 0) {
      const numbers = blocking.map((o) => o.orderNumber).join('، ');
      throw new Error(`لا يمكن إلغاء التشغيلة: تحتوي أوامر إنتاج (${numbers}). ألغِ الأوامر أولاً.`);
    }
    if (!reason?.trim()) throw new Error('سبب إلغاء التشغيلة مطلوب');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_LOTS, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as ProductionLot | undefined;
        if (!fresh) throw new Error('التشغيلة غير موجودة');
        if (fresh.status === 'completed' || fresh.status === 'cancelled') {
          throw new Error('لا يمكن إلغاء تشغيلة مكتملة أو ملغاة مسبقاً');
        }

        // READ phase (ahead of the write below). Same reason as `completeLot`:
        // the captured member list is not recomputed on a retry, so without this
        // a member order attached concurrently would not block the cancellation.
        const freshMembers = await this.readMembersInTransaction(ctx, fresh);
        const freshBlocking = freshMembers.filter((o) => o.status !== 'cancelled');
        if (freshBlocking.length > 0) {
          throw new Error(`لا يمكن إلغاء التشغيلة: تحتوي أوامر إنتاج (${freshBlocking.map((o) => o.orderNumber).join('، ')}). ألغِ الأوامر أولاً.`);
        }

        ctx.update(ref, {
          status: 'cancelled',
          cancelReason: reason.trim(),
          cancelledAt: new Date(),
          updatedAt: new Date(),
          updatedBy: ctx.userId,
        });
      },
      audit: {
        action: 'PRODUCTION_LOT_CANCELLED',
        resource: COLLECTIONS.PRODUCTION_LOTS,
        resourceId: id,
        metadata: { lotNumber: lot.lotNumber, reason: reason.trim() },
      },
    });
  }

  /**
   * Direct document read used by rule-level and service-level guards.
   */
  async requireLotDoc(id: string): Promise<ProductionLot> {
    const snap = await getDoc(doc(db, COLLECTIONS.PRODUCTION_LOTS, id));
    if (!snap.exists()) throw new Error(`التشغيلة غير موجودة: ${id}`);
    return { id: snap.id, ...snap.data() } as ProductionLot;
  }
}

export const productionLotService = ProductionLotService.getInstance();
