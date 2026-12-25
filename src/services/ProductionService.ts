import { where, doc, serverTimestamp, Timestamp, deleteField, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import type { TransactionContext } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { productionReservationService, ProductionReservationService } from './ProductionReservationService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingService } from './AccountingService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { accountBalanceService } from './AccountBalanceService';
import { materialCostingService } from './MaterialCostingService';
import { productUnitKey } from './UomService';
import { resolveOrderCostBasis } from './productionCostBasis';
import { laborCostingService } from './LaborCostingService';
import { overheadAllocationService } from './OverheadAllocationService';
import { productionVarianceService } from './ProductionVarianceService';
import { notifyUsers } from './NotificationFanout';
import { productionStageService } from './ProductionStageService';
import { routingService } from './RoutingService';
import { inspectionPlanService } from './InspectionPlanService';
import { qualityService } from './QualityService';
import { resolveActorLabel } from './actorIdentity';
import { COLLECTIONS } from '../constants/collections';
import type { Bom, BomCreate, BomItem, BomActivationClaim, BomActivationClaimEntry } from '../types/firebase/boms';
import type { ProductionOrder, ProductionOrderCreate } from '../types/firebase/production_orders';
import type { ScrapReasonCode, ScrapDisposition } from '../types/firebase/common';
import type { ProductionLot } from '../types/firebase/production_lots';
import { lotAllocatedQuantities } from '../types/firebase/production_lots';
import type { LotComponentLine } from '../types/firebase/production_lots';
import { productionLotService } from './ProductionLotService';
import type { ProductionRouting } from '../types/firebase/production_routings';
import type { MrpPlannedOrder } from '../types/firebase/mrp';
import { Permissions } from '../constants/permissions';
import { AccountingPostingError, ActionRequiredError } from '../types/errors';
import { NEXT_STEP } from '../lib/errorAction';
import type { JournalEntryStatus } from '../types/firebase/journal_entries';
import type { AccountingEvent } from '../types/firebase/accounting_events';
import { resolvePostingAccounts, accountIdsOfLines } from './postingAccounts';

export interface ProductionDashboardSummary {
  activeBoms: number;
  pendingOrders: number;
  processingOrders: number;
  completedToday: number;
}

export interface ListParams {
  cursor?: unknown;
  pageSize?: number;
  status?: string;
  search?: string;
}

function roundCost(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Books the share of an order's WHOLE-ORDER conversion cost (labor F2, overhead
 * F3) that belongs to the work done SO FAR.
 *
 * Conversion cost is a property of the BATCH — one setup, one run through the
 * routing — not of a single unit. So the full-order figure must not land on the
 * first partial completion: it would receive that half of the finished goods at
 * the entire order's conversion cost, book nothing on the second completion,
 * and put two different unit values for the same product into inventory in one
 * order.
 *
 * `orderTotal` is what `computeLaborCost`/`computeOverheadCost` return for the
 * whole order, `alreadyBooked` is what earlier completions booked, and
 * `progressRatio` is the cumulative produced/ordered ratio AFTER this
 * completion. The result is the INCREMENT to book now; it is never negative and
 * the cumulative sequence converges on `orderTotal` once the order is fully
 * produced.
 */
function proratedUnbookedCost(orderTotal: number, alreadyBooked: number, progressRatio: number): number {
  const targetCumulative = roundCost(orderTotal * Math.min(1, Math.max(0, progressRatio)));
  return roundCost(Math.max(0, targetCumulative - alreadyBooked));
}

function toMillis(value: unknown): number {
  if (!value) return NaN;
  const withToDate = value as { toDate?: () => Date };
  if (typeof withToDate.toDate === 'function') return withToDate.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  return NaN;
}

interface WindowRange {
  from: number;
  to: number;
  overlaps(other: WindowRange): boolean;
}

/** Everything a production order records about material/value it has already moved. */
interface ConsumptionFootprint {
  producedQuantity?: number;
  scrappedQuantity?: number;
  totalProductionCost?: number;
  totalMaterialCost?: number;
  /** Share of `totalMaterialCost` already expensed as scrap (out of WIP). */
  scrapMaterialCost?: number;
  materialIssueEntryId?: string;
}

export class ProductionService {
  readonly boms: BaseService<Bom>;
  readonly productionOrders: BaseService<ProductionOrder>;
  readonly bomActivationClaims: BaseService<BomActivationClaim>;

  constructor() {
    this.boms = new BaseService<Bom>(COLLECTIONS.BOMS);
    this.productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
    this.bomActivationClaims = new BaseService<BomActivationClaim>(COLLECTIONS.BOM_ACTIVATION_CLAIMS);
  }

  async getBomsByProduct(productId: string): Promise<Bom[]> {
    return this.boms.query({
      constraints: [where('productId', '==', productId)],
    });
  }

  async getActiveBoms(): Promise<Bom[]> {
    return this.boms.query({
      constraints: [where('status', '==', 'active')],
    });
  }

  async getOrdersByStatus(status: string): Promise<ProductionOrder[]> {
    return this.productionOrders.query({
      constraints: [where('status', '==', status)],
    });
  }

  async getOrdersByProduct(productId: string): Promise<ProductionOrder[]> {
    return this.productionOrders.query({
      constraints: [where('productId', '==', productId)],
    });
  }

  /**
   * G07: statuses that count as "open" for the BOM-archive guard — every
   * non-terminal production-order status. `partially_completed` is included:
   * the order can still be completed/short-closed/cancelled, so archiving its
   * BOM would still break issuance. Terminal: completed, cancelled
   * (short-close lands on completed).
   */
  static readonly OPEN_ORDER_STATUSES = ['pending', 'approved', 'processing', 'partially_completed'] as const;

  /**
   * G07: read-only open-orders-by-BOM lookup. Single-field `bomId` query
   * (no composite index needed); open-status filtering is client-side.
   */
  /**
   * Orders currently in the lot — single-field equality query + client-side
   * status filter (the `getOpenOrdersByBom` shape; avoids a new composite index).
   */
  async getOpenOrdersByBom(bomId: string): Promise<ProductionOrder[]> {
    const orders = await this.productionOrders.query({
      constraints: [where('bomId', '==', bomId)],
    });
    const open = new Set<string>(ProductionService.OPEN_ORDER_STATUSES as readonly string[]);
    return (orders as ProductionOrder[]).filter((o) => open.has(o.status));
  }

  /**
   * تشغيلة membership listing — every order linked to the lot, any status.
   * Single-field equality (the `getOpenOrdersByBom` shape; avoids a new
   * composite index and works on the deployed single-field indexes).
   */
  async listByLot(lotId: string): Promise<ProductionOrder[]> {
    if (!lotId) return [];
    const orders = await this.productionOrders.query({
      constraints: [where('lotId', '==', lotId)],
    });
    return orders as ProductionOrder[];
  }

  /**
   * M14: a BOM must be a real recipe. An empty component list produced a BOM
   * that could be activated, approved, and drive production orders which
   * consumed nothing — the order then received finished goods at zero material
   * cost. Rejected here, before anything is written.
   */
  static normalizeBomItems(items: BomItem[] | undefined): BomItem[] {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('A BOM must contain at least one component line');
    }
    for (const [index, item] of items.entries()) {
      if (!item?.productId?.trim()) {
        throw new Error(`BOM line ${index + 1}: a component product is required`);
      }
      const label = item.productName || item.productId;
      if (typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity <= 0) {
        throw new Error(`BOM line ${index + 1} (${label}): quantity must be a positive finite number`);
      }
      // A MISSING cost is refused; an EXPLICIT `0` is not.
      //
      // These were previously conflated by `item.unitCost ?? 0`, which let an
      // absent cost through as a valid `0` — and then `bomTotalCost` read the RAW
      // field (not the guarded local) and produced `NaN`, so `Bom.totalCost` was
      // persisted as NaN. That figure is displayed on the BOM list, the revision
      // dialog and the production-order cost preview. It never reached the ledger
      // (`MaterialCostingService:85` refuses a non-finite resolved cost and
      // aborts completion), but the document itself was already corrupt.
      //
      // `0` stays legal because it is a real business value: a free or
      // internally-supplied component. `MaterialCostingService.test.ts` pins
      // "still allows an explicitly free component (unit cost 0)". Collapsing
      // `undefined` into `0` destroyed the only distinction that makes both cases
      // expressible, which is how the NaN got in.
      if (item.unitCost === undefined || item.unitCost === null) {
        throw new Error(
          `BOM line ${index + 1} (${label}): a unit cost is required. `
          + 'Enter the cost, or 0 if the component is genuinely free.',
        );
      }
      const unitCost = item.unitCost;
      if (typeof unitCost !== 'number' || !Number.isFinite(unitCost) || unitCost < 0) {
        throw new Error(`BOM line ${index + 1} (${label}): unit cost must be a non-negative finite number`);
      }
    }
    for (const [index, item] of items.entries()) {
      if (item.wastePercentage !== undefined && (!Number.isFinite(item.wastePercentage) || item.wastePercentage < 0)) {
        throw new Error(`BOM line ${index + 1}: waste must be a non-negative finite number`);
      }
    }
    const grouped = new Map<string, BomItem>();
    for (const item of items) {
      const key = JSON.stringify([item.productId, item.unit?.trim().toLowerCase(), item.unitCost, item.wastePercentage ?? 0]);
      const existing = grouped.get(key);
      if (existing) existing.quantity += item.quantity;
      else grouped.set(key, { ...item });
    }
    return [...grouped.values()];
  }

  /**
   * M14: derived, never client-supplied. The figure is waste-INCLUSIVE
   * (quantity × unitCost × (1 + waste%)) because that is the quantity the shop
   * floor actually issues and the cost the ledger books.
   */
  static bomTotalCost(items: BomItem[]): number {
    const total = roundCost(
      items.reduce(
        (sum, item) => sum + item.unitCost * item.quantity * (1 + (item.wastePercentage ?? 0) / 100),
        0,
      ),
    );
    // Defence in depth, mirroring `MaterialCostingService:114-118`. Every input is
    // validated by `normalizeBomItems` before this runs, so NaN here would mean a
    // gap between the two functions rather than bad user data — and this figure is
    // PERSISTED and displayed, so it must never reach Firestore as NaN.
    if (!Number.isFinite(total)) {
      throw new Error(
        'BOM total cost is not a finite number — the BOM was not saved rather than stored with an unusable total',
      );
    }
    return total;
  }

  /**
   * THE BOM content boundary — the single validator for component lines.
   *
   * Public because a BOM's content has two entrances: `createBom`, and
   * `BomRevisionService.approveRevision`, which promotes a revision's items onto
   * the live BOM. Both must reject an unpriced line and derive the total from the
   * items; while approval did its own (no) validation, a revision was the one way
   * to write a BOM that `createBom` would have refused.
   */
  static validateAndTotalBomItems(items: BomItem[] | undefined): { items: BomItem[]; totalCost: number } {
    const normalized = ProductionService.normalizeBomItems(items);
    return { items: normalized, totalCost: ProductionService.bomTotalCost(normalized) };
  }

  /**
   * The order's frozen cost basis, built from the BOM's CURRENT content.
   *
   * `totalCost` is re-derived from the items rather than copied from the BOM
   * document, for two reasons. A BOM's stored total is itself derived at save time,
   * so a stale one would freeze a wrong basis; and re-deriving means the snapshot
   * is internally consistent — its items and its total cannot disagree.
   *
   * Validation runs here because it is the only place it can: `firestore.rules`
   * cannot iterate a list to check each line.
   */
  private static bomSnapshotOf(bom: Bom): Record<string, unknown> {
    const { items, totalCost } = ProductionService.validateAndTotalBomItems(bom.items);
    return {
      bomSnapshot: {
        bomId: bom.id,
        bomName: bom.name,
        bomVersion: bom.version,
        items,
        totalCost,
        snapshottedAt: Timestamp.now(),
      },
    };
  }

  async createBom(data: BomCreate): Promise<Bom> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    if (data.effectiveFrom && data.effectiveTo && data.effectiveTo.getTime() <= data.effectiveFrom.getTime()) {
      throw new Error('BOM effectiveTo must be after effectiveFrom');
    }
    const { items, totalCost } = ProductionService.validateAndTotalBomItems(data.items);

    const product = await new BaseService(COLLECTIONS.PRODUCTS).getById(data.productId);
    if (!product) throw new Error(`Product not found: ${data.productId}`);

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.BOMS));
        const docData = {
          ...data,
          items,
          totalCost,
          effectiveFrom: data.effectiveFrom ? Timestamp.fromDate(data.effectiveFrom) : undefined,
          effectiveTo: data.effectiveTo ? Timestamp.fromDate(data.effectiveTo) : undefined,
          status: 'draft' as const,
        };
        ctx.set(ref, docData as Record<string, unknown>);
        return { id: ref.id, ...docData } as Bom;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.BOMS,
        resourceId: (r) => r.id,
        metadata: { data },
      },
    });
  }

  /** Check if two effective windows overlap. Null means open-ended. */
  private bomWindowsOverlap(a: Bom, b: Bom): boolean {
    return ProductionService.bomWindowRange(a).overlaps(ProductionService.bomWindowRange(b));
  }

  private static bomWindowRange(bom: { effectiveFrom?: unknown; effectiveTo?: unknown }): WindowRange {
    const rawFrom = toMillis(bom.effectiveFrom);
    const rawTo = toMillis(bom.effectiveTo);
    const from = Number.isFinite(rawFrom) ? rawFrom : -Infinity;
    const to = Number.isFinite(rawTo) ? rawTo : Infinity;
    return {
      from,
      to,
      overlaps: (other) => from <= other.to && other.from <= to,
    };
  }

  /** True when the routing's effective window contains `asOf` (null ends are open-ended). */
  private static routingWindowCovers(routing: ProductionRouting, asOf: Date): boolean {
    const from = toMillis(routing.effectiveFrom);
    const to = toMillis(routing.effectiveTo);
    const startMs = Number.isFinite(from) ? from : -Infinity;
    const endMs = Number.isFinite(to) ? to : Infinity;
    return startMs <= asOf.getTime() && asOf.getTime() <= endMs;
  }

  /**
   * Deterministically choose the routing an order runs under when the user did
   * not pick one.
   *
   * `activateRouting` refuses overlapping windows for the same product/plant,
   * but it has no contention document (a documented race), and a product can
   * legitimately have several active routings whose windows do not overlap.
   * `getRoutingsByProduct` carries no `orderBy`, so `find(...)` returned
   * whichever document Firestore happened to deliver first — two orders raised
   * on the same day could snapshot different standard costs and build stages
   * against different work centers. Sorting makes the choice a property of the
   * data: newest effective window first, then the highest version, then id.
   */
  private static pickEffectiveRouting(routings: ProductionRouting[], asOf: Date): ProductionRouting | null {
    const candidates = routings.filter(
      (r) => r.status === 'active' && ProductionService.routingWindowCovers(r, asOf),
    );
    if (candidates.length === 0) return null;
    const fromMs = (r: ProductionRouting) => {
      const ms = toMillis(r.effectiveFrom);
      return Number.isFinite(ms) ? ms : -Infinity;
    };
    const versionRank = (r: ProductionRouting) => String(r.version ?? '');
    candidates.sort((a, b) => {
      const byFrom = fromMs(b) - fromMs(a);
      if (byFrom !== 0 && Number.isFinite(byFrom)) return byFrom;
      const byVersion = versionRank(b).localeCompare(versionRank(a), undefined, { numeric: true });
      if (byVersion !== 0) return byVersion;
      return a.id.localeCompare(b.id);
    });
    return candidates[0]!;
  }

  /** `${productId}__${plantId ?? 'global'}` — the single contention doc per product+plant. */
  static claimDocId(productId: string, plantId?: string | null): string {
    return `${productId}__${plantId ?? 'global'}`;
  }

  /**
   * Creation stamps to carry over when a document is rewritten wholesale.
   *
   * `ctx.set` is an UPSERT and `stampMeta` fills in a missing `createdAt` /
   * `createdBy`, so re-setting an existing document (the activation claims are
   * replaced as a whole array) would otherwise rewrite its creation history with
   * the current time and user.
   */
  private static carriedCreationMeta(existing?: { createdAt?: unknown; createdBy?: unknown } | null): Record<string, unknown> {
    return {
      ...(existing?.createdAt ? { createdAt: existing.createdAt } : {}),
      ...(existing?.createdBy ? { createdBy: existing.createdBy } : {}),
    };
  }

  async createProductionOrder(
    data: ProductionOrderCreate,
    options: { plannedOrderId?: string } = {},
  ): Promise<ProductionOrder> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    // MRP release. The planned-order flip is written in the SAME transaction
    // as the order (below), so a double click can never release twice: the
    // loser re-reads the converted document and aborts. Validated here too so a
    // refusal happens before a PO number is consumed.
    if (options.plannedOrderId) {
      const plannedOrder = await new BaseService<MrpPlannedOrder>(COLLECTIONS.MRP_PLANNED_ORDERS)
        .getById(options.plannedOrderId);
      if (!plannedOrder) throw new Error(`Planned order not found: ${options.plannedOrderId}`);
      if ((plannedOrder.orderType ?? 'purchase') !== 'manufacturing') {
        throw new Error('Only a manufacturing planned order can be released as a production order');
      }
      if (plannedOrder.status !== 'pending' && plannedOrder.status !== 'approved') {
        throw new Error(`Only pending or approved planned orders can be released (this one is ${plannedOrder.status})`);
      }
      if (plannedOrder.productId !== data.productId) {
        throw new Error('The planned order is for a different product than this production order');
      }
      // The release must carry the planned quantity: the planned order is
      // marked converted, so a different quantity would make the plan lie.
      if (!(plannedOrder.quantity > 0) || Math.abs(plannedOrder.quantity - data.quantity) > 1e-9) {
        throw new Error(
          `The released order must use the planned quantity (${plannedOrder.quantity}) — got ${data.quantity}`,
        );
      }
    }

    // M15: every downstream guard divides by this number (unit cost, expected
    // costs, stage quantity), so a zero/negative order quantity produced an
    // order that could never be completed and mis-stated every cost figure.
    if (typeof data.quantity !== 'number' || !Number.isFinite(data.quantity) || data.quantity <= 0) {
      throw new Error('Production order quantity must be a positive finite number');
    }

    const bom = await this.boms.getById(data.bomId);
    if (!bom) {
      throw new ActionRequiredError(
        `BOM not found: ${data.bomId}. Create and activate a BOM before raising a production order.`,
        NEXT_STEP.boms,
      );
    }
    if (bom.status !== 'active') {
      throw new ActionRequiredError(
        `BOM "${bom.name}" (version ${bom.version}) is ${bom.status}, not active. Only an active BOM may drive a production order.`,
        NEXT_STEP.boms,
      );
    }
    if (bom.productId !== data.productId) {
      throw new ActionRequiredError(
        `BOM "${bom.name}" (version ${bom.version}) belongs to a different product than the production order. Select the product the BOM was built for.`,
        NEXT_STEP.boms,
      );
    }
    // The window check the ROUTING gets on the very next block (M16), applied to
    // the BOM for the same reason.
    //
    // `status === 'active'` only says the formula was activated at some point; it
    // says nothing about whether it was the formula in force on the order's start
    // date. Without this, an operator could raise an order against a formula whose
    // window closed last month, or one that only opens next quarter — while
    // `getEffectiveBom` (which MRP uses) filters by exactly this window. Two
    // notions of "the effective BOM" coexisted, and only one of them was enforced
    // where orders are actually created.
    // A window "covers" a point when the point sits inside it. Expressed directly
    // rather than by overlapping two ranges, because the question here is
    // containment, not intersection.
    const bomWindow = ProductionService.bomWindowRange(bom);
    // Read off `data`, not the `startDate` binding: that one is destructured
    // further down, below the routing checks.
    const orderAsOf = data.startDate ?? new Date();
    if (!(bomWindow.from <= orderAsOf.getTime() && orderAsOf.getTime() <= bomWindow.to)) {
      throw new ActionRequiredError(
        `BOM "${bom.name}" (version ${bom.version}) is not effective on ${orderAsOf.toISOString().slice(0, 10)}. Use a BOM whose effective window covers the order start date.`,
        NEXT_STEP.boms,
      );
    }

    // تشغيلة membership. Resolved BEFORE the batch so the lot read, the
    // open-lot guard and the member allocation are all settled before any
    // write; inside the batch the allocation is attached to the lot document
    // and the order carries its own frozen share.
    let lot: ProductionLot | null = null;
    if (data.lotId) {
      lot = await productionLotService.getLotById(data.lotId);
      if (!lot) throw new Error(`التشغيلة غير موجودة: ${data.lotId}`);
      if (lot.status === 'completed') throw new Error('لا يمكن إضافة أوامر إلى تشغيلة مكتملة');
      if (lot.status === 'cancelled') throw new Error('لا يمكن إضافة أوامر إلى تشغيلة ملغاة');
    }

    const { startDate, ...rest } = data;

    let routing: ProductionRouting | null = null;
    if (data.routingId) {
      routing = await routingService.getById(data.routingId);
      if (!routing) throw new ActionRequiredError('Routing not found', NEXT_STEP.routings);
      // M16: an explicitly selected routing is a promise that its steps, work
      // centers and standard costs apply to THIS order. An inactive routing
      // carries superseded standard costs; a routing for another product would
      // build stages against the wrong work centers and expected costs.
      if (routing.status !== 'active') {
        throw new ActionRequiredError(
          `Routing "${routing.name}" (version ${routing.version}) is ${routing.status}, not active. Only an active routing may drive a production order.`,
          NEXT_STEP.routings,
        );
      }
      if (routing.productId !== data.productId) {
        throw new ActionRequiredError(
          `Routing "${routing.name}" (version ${routing.version}) belongs to a different product than the production order. Select the routing for ${data.productId}.`,
          NEXT_STEP.routings,
        );
      }
      const windowCheck = ProductionService.routingWindowCovers(routing, startDate ?? new Date());
      if (!windowCheck) {
        throw new ActionRequiredError(
          `Routing "${routing.name}" (version ${routing.version}) is not effective on ${(startDate ?? new Date()).toISOString().slice(0, 10)}. Use a routing whose effective window covers the order start date.`,
          NEXT_STEP.routings,
        );
      }
    } else {
      const routings = await routingService.getRoutingsByProduct(data.productId);
      const asOf = startDate ?? new Date();
      routing = ProductionService.pickEffectiveRouting(routings, asOf);
    }

    // A transaction (not a batch) because تشغيلة membership must READ the lot
    // document in the same atomic unit as the order write — and Firestore
    // transactions require every read to happen BEFORE the first write, so the
    // lot re-read is hoisted to the top of the operation below.
    //
    // The order number is requested HERE, after every validation above. It is
    // still consumed before the transaction (the counter is its own transaction
    // and cannot join this one), so a transaction that ultimately fails leaves a
    // gap in the sequence. Gapless numbering would require generating it inside
    // the order transaction, which the counter design does not allow; a gap is
    // preferable to a duplicate. Moving it below the last refusal keeps the
    // window as small as it can be.
    const orderNumber = await documentNumberService.next('PO', COLLECTIONS.PRODUCTION_ORDERS);

    return runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase. The MRP planned order (when releasing) is re-read FIRST:
        // its status is the release's precondition, and the write below must
        // follow every read in the transaction.
        const plannedRef = options.plannedOrderId
          ? ctx.docRef(COLLECTIONS.MRP_PLANNED_ORDERS, options.plannedOrderId)
          : null;
        if (plannedRef) {
          const freshPlanned = (await ctx.get(plannedRef)).data() as MrpPlannedOrder | undefined;
          if (!freshPlanned) throw new Error(`Planned order not found: ${options.plannedOrderId}`);
          if (freshPlanned.status !== 'pending' && freshPlanned.status !== 'approved') {
            throw new Error(`This planned order was already released or cancelled (status: ${freshPlanned.status})`);
          }
        }

        // READ phase — re-read the lot INSIDE the transaction so a concurrent
        // close/cancel or a simultaneous member attach is seen before we
        // build the aggregates. The optimistic-concurrency retry then
        // recomputes against the other writer's committed state instead of
        // clobbering it (last-write-wins on `plannedQuantities` would lose a
        // member's allocation entirely).
        let freshLot: ProductionLot | null = null;
        if (lot) {
          const lotSnap = await ctx.get(ctx.docRef(COLLECTIONS.PRODUCTION_LOTS, lot.id));
          freshLot = (lotSnap.data() as ProductionLot | undefined) ?? null;
          if (!freshLot) throw new Error(`التشغيلة غير موجودة: ${lot.id}`);
          if (freshLot.status === 'completed') throw new Error('لا يمكن إضافة أوامر إلى تشغيلة مكتملة');
          if (freshLot.status === 'cancelled') throw new Error('لا يمكن إضافة أوامر إلى تشغيلة ملغاة');
        }

        const ref = doc(ctx.collectionRef(COLLECTIONS.PRODUCTION_ORDERS));

        // Snapshot expected costs from routing standard costs × quantity.
        //
        // ALL-THREE-OR-NONE. The three standards are compared against three
        // actuals by F5, so a partially configured routing would silently
        // compare one real actual against a ZERO standard — a routing that sets
        // only `standardMaterialCostPerUnit` made the entire actual labour cost
        // read as "unfavourable variance", which the UI then displayed next to
        // an expected-labour figure of 0. Recording no anchor at all is the
        // honest outcome: the existing `expectedProductionCost == null` gate
        // skips F5 rather than posting a variance invented by missing config.
        const hasMaterialStd = routing?.standardMaterialCostPerUnit != null;
        const hasLaborStd = routing?.standardLaborCostPerUnit != null;
        const hasOverheadStd = routing?.standardOverheadCostPerUnit != null;
        const hasFullStandard = hasMaterialStd && hasLaborStd && hasOverheadStd;
        const expectedMaterialCost = hasFullStandard ? routing!.standardMaterialCostPerUnit! * data.quantity : undefined;
        const expectedLaborCost = hasFullStandard ? routing!.standardLaborCostPerUnit! * data.quantity : undefined;
        const expectedOverheadCost = hasFullStandard ? routing!.standardOverheadCostPerUnit! * data.quantity : undefined;
        const expectedProductionCost = hasFullStandard
          ? roundCost((expectedMaterialCost ?? 0) + (expectedLaborCost ?? 0) + (expectedOverheadCost ?? 0))
          : undefined;

        // تشغيلة membership: freeze the member's share of the load from the
        // SAME validated BOM that drives completion (waste included, exact —
        // the lot total is the sum of what members will actually consume).
        const lotAllocation = lot ? lotAllocatedQuantities(bom.items, data.quantity) : undefined;

        const docData = {
          ...rest,
          ...(lot && lotAllocation ? { lotId: lot.id, lotNumber: lot.lotNumber, lotPlannedQuantities: lotAllocation } : {}),
          routingId: routing?.id,
          orderNumber,
          status: 'pending' as const,
          producedQuantity: 0,
          startDate: startDate ? Timestamp.fromDate(startDate) : undefined,
          createdBy: ctx.userId,
          // G09: freeze the BOM cost basis AT CREATION, alongside the routing
          // snapshot above. The BOM document is mutable in place — a revision
          // approval overwrites `items`/`totalCost` on it — and the previous
          // costing policy additionally re-read `Product.costPrice` on every
          // completion. So an order carrying only `bomId` was re-priced by any
          // later edit to the formula or to a component's master record, with
          // nothing recorded anywhere the user could see. The snapshot makes the
          // order's cost a property of the order.
          //
          // Taken here rather than at approval, matching the routing precedent
          // directly above: one write site, and `pending` orders are already
          // protected by the active-BOM check above and by `archiveBom`'s
          // open-order guard.
          //
          // Re-validated through the same boundary `createBom` uses rather than
          // copied verbatim. `firestore.rules` cannot iterate a list (no `all()`
          // builtin), so it checks only the snapshot's STRUCTURE; the per-line
          // contract — no unpriced line, no negative cost, finite total — is
          // enforceable here and nowhere else. A BOM that reached this point
          // unvalidated (a direct write, a legacy document) is refused at order
          // creation rather than freezing a basis that could never complete.
          ...ProductionService.bomSnapshotOf(bom),
          expectedMaterialCost,
          expectedLaborCost,
          expectedOverheadCost,
          expectedProductionCost,
        };
        ctx.set(ref, docData);

        // WRITE phase: the planned order is marked converted in the SAME
        // commit as the order it produced. Either both documents exist or
        // neither does, so a crash or a retry cannot release twice or lose the
        // release.
        if (plannedRef) {
          ctx.update(plannedRef, {
            status: 'converted_to_production',
            productionOrderId: ref.id,
            updatedAt: serverTimestamp(),
          });
        }

        // Attach the member INSIDE the same transaction as the order itself,
        // so a crash cannot leave an order orphaned from its lot (or a lot
        // entry counting an order that never landed).
        if (freshLot && lotAllocation && lot) {
          productionLotService.attachOrder(lot.id, freshLot, {
            id: ref.id,
            orderNumber,
            productId: data.productId,
            bomId: data.bomId,
            quantity: data.quantity,
          }, lotAllocation, ctx);
        }

        if (routing) {
          for (const step of routing.steps) {
            const stageRef = doc(ctx.collectionRef(COLLECTIONS.PRODUCTION_STAGES));
            ctx.set(stageRef, {
              productionOrderId: ref.id,
              orderNumber,
              routingId: routing.id,
              stepNumber: step.stepNumber,
              name: step.name,
              workCenterId: step.workCenterId,
              workCenterName: step.workCenterName ?? '',
              // G08: snapshot planned minutes — later routing edits copy nothing back.
              plannedSetupTimeMinutes: step.setupTimeMinutes,
              plannedRunTimeMinutes: step.runTimeMinutes,
              status: 'pending',
              quantityStarted: 0,
              quantityCompleted: 0,
              quantityScrapped: 0,
            });
          }
        }

        return { id: ref.id, ...docData } as ProductionOrder;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.PRODUCTION_ORDERS,
        resourceId: (r) => r.id,
        metadata: { data, routingId: routing?.id, stagesCreated: routing?.steps.length ?? 0, plannedOrderId: options.plannedOrderId ?? null },
      },
    });
  }

  async approveProductionOrder(id: string): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');

    const authCtx = await AuthorizationService.requirePermission(Permissions.PRODUCTION_APPROVE);
    if (order.createdBy === authCtx.userId) {
      throw new Error('Cannot approve your own production order');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Production order not found');
        if (data.status !== 'pending') throw new Error('Only pending orders can be approved');

        ctx.update(ref, {
          status: 'approved',
          approvedBy: ctx.userId,
          approvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'APPROVED',
        resource: COLLECTIONS.PRODUCTION_ORDERS,
        resourceId: id,
        metadata: { previousStatus: order.status, newStatus: 'approved' },
      },
    });
  }

  async startProduction(id: string): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');

    // `inventory:write` is required in addition to `production:write`: taking a
    // material hold writes `stock_levels.reservedQuantity`, and
    // `firestore.rules` admits a reservation-only counter update only to
    // `inventory:write` (or the sales permissions). Without it the hold is
    // refused by the rules with a bare permission error, long after the operator
    // believed the material was secured.
    await AuthorizationService.requireAllPermissions([
      Permissions.PRODUCTION_WRITE,
      Permissions.INVENTORY_WRITE,
    ]);

    const stages = await productionStageService.getStagesByOrder(id);
    const firstPending = stages.find((s) => s.status === 'pending');

    // ── Material hold, prepared OUTSIDE the transaction ────────────────
    //
    // Same basis `completeProduction` will consume against, so the hold can
    // never be for a different recipe than the draw. Stock level ids cannot be
    // resolved inside a transaction (the client SDK has no transactional
    // query), so this is prepared here and re-verified below.
    //
    // The order's `warehouseId` IS the production warehouse: components are
    // drawn from it and finished goods are received into it. Completion is held
    // to the same warehouse, so the hold and the draw cannot diverge.
    const reservation = await ProductionService.prepareReservation(order, true);

    // ── Forward flush pre-computation (outside transaction) ────────────────
    // JE numbers and accounting entry resolution must happen outside the
    // Firebase transaction: documentNumberService starts its own transaction,
    // and accountingEventHandler.resolveEntry reads config/accounts via
    // non-transactional service calls. Follow the completeProduction pattern:
    // resolve everything read-only here, write inside the transaction below.
    let f1JeNumber: string | undefined;
    let f1ResolvedEntry:
      | { name: string; eventType: string; lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string; dimensions?: Record<string, string> }>; currency: string }
      | undefined;
    let f1PeriodId: string | undefined;
    let f1EntryDate: Date | undefined;
    let f1TotalMaterialCost: number | undefined;
    if (order.flushingMethod === 'forward' && reservation) {
      f1TotalMaterialCost = await materialCostingService.computeMaterialCost(order.id, order.quantity ?? 0);
      if (f1TotalMaterialCost <= 0) {
        throw new Error(`Forward flush material cost is zero for order ${order.orderNumber} — cannot post F1`);
      }
      const costCenterId = (order as unknown as { costCenterId?: string })?.costCenterId;
      const f1Description = order.orderNumber;
      const resolved = await accountingEventHandler.resolveEntry({
        eventType: 'MATERIAL_ISSUE',
        sourceDocumentId: order.id,
        sourceModule: 'production',
        description: `إنتاج Material Issue (F1) لأمر ${order.orderNumber}`,
        entryDate: new Date(),
        data: { orderNumber: f1Description, amount: f1TotalMaterialCost, costCenterId, items: [], producedQuantity: 0 },
      } as import('../types/firebase/accounting_events').AccountingEvent);
      if (!resolved) {
        throw new Error(`Accounting resolution failed for F1 on order ${order.orderNumber}. Check auto-posting and account configuration.`);
      }
      f1ResolvedEntry = resolved;
      f1JeNumber = await documentNumberService.next('JE');
      const period = await fiscalPeriodService.requireOpenPeriod(new Date());
      f1PeriodId = period.id;
      f1EntryDate = new Date();
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Production order not found');
        if (data.status !== 'approved') {
          throw new Error('Only approved orders can be started');
        }

        // READ phase: the stage we are about to start is re-read inside the
        // transaction BEFORE any write. The pre-transaction `firstPending`
        // snapshot could be stale (another operator completing/skipping it),
        // and the update below is unconditional in status terms.
        const firstStageRef = firstPending
          ? ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, firstPending.id)
          : null;
        const firstStageSnap = firstStageRef ? await ctx.get(firstStageRef) : null;

        // READ phase (before the first write): re-verify the recipe and read the
        // stock levels + any existing hold.
        if (reservation) {
          const freshBasis = await resolveOrderCostBasis(data as ProductionOrder, () => this.boms.getById(data.bomId!));
          ProductionReservationService.assertPrepared(
            reservation.prepared,
            reservation.currentLines(freshBasis, data.quantity ?? 0),
            `production order ${data.orderNumber ?? id}`,
          );
          const states = await productionReservationService.readStates(ctx, reservation.prepared);
          productionReservationService.reserve(
            ctx,
            { id, orderNumber: data.orderNumber ?? id },
            reservation.prepared,
            states,
            reservation.warehouseId,
          );
        }

        ctx.update(ref, {
          status: 'processing',
          startedBy: ctx.userId,
          startedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
          // FlushingMethod: forward means material is consumed NOW at order start,
          // not deferred to completion. The reservation is converted to an actual
          // draw in the same commit so stock never shows material both held and
          // available. Backward and manual leave the hold untouched.
          ...(order.flushingMethod === 'forward'
            ? { flushingMethod: 'forward', materialIssued: true }
            : {}),
        });

        const freshFirstStage = firstStageSnap?.data() as { status?: string } | undefined;
        if (firstStageRef && freshFirstStage?.status === 'pending') {
          ctx.update(firstStageRef, {
            status: 'in_progress',
            startedAt: serverTimestamp(),
          });
        }

        // ── Forward flush: consume material at start ────────────────────────
        // Converts the material hold into an actual stock draw and posts the
        // F1 journal entry immediately. The reservation is released because the
        // material is now consumed, not merely held.
        if (order.flushingMethod === 'forward' && reservation) {
          await ProductionService.postForwardMaterialIssue(
            ctx, order, reservation, data.quantity ?? 0, reservation.warehouseId,
            f1JeNumber!, f1ResolvedEntry!, f1PeriodId!, f1EntryDate!, f1TotalMaterialCost!,
          );
        }
      },
      audit: {
        action: 'STARTED',
        resource: COLLECTIONS.PRODUCTION_ORDERS,
        resourceId: id,
        metadata: {
          previousStatus: order.status,
          newStatus: 'processing',
          currentStage: firstPending?.id,
          materialHeldIn: reservation?.warehouseId ?? null,
          materialHoldLines: reservation?.prepared.length ?? 0,
        },
      },
    });
  }

  /**
   * Build the material hold for an order: one line per BOM component, in the
   * order's own warehouse.
   *
   * `quantity` is the FULL ordered quantity, not the quantity yet to produce —
   * starting the order commits the whole batch, which is the promise the hold
   * represents. Completion releases slices against it.
   *
   * Returns null when the order has no warehouse: there is no level to hold
   * against, and silently picking one would hold stock the completion never
   * draws. The UI says so rather than pretending the order is secured.
   */
  private static async prepareReservation(
    order: ProductionOrder,
    required: boolean,
  ): Promise<{
    warehouseId: string;
    prepared: ReturnType<typeof ProductionReservationService.preparedLine>[];
    /** The BOM items the hold was derived from — needed to re-apply waste on release. */
    basisItems: BomItem[];
    currentLines: (basis: Awaited<ReturnType<typeof resolveOrderCostBasis>>, qty: number) => Array<{ productId: string; requiredQty: number }>;
  } | null> {
    const warehouseId = order.warehouseId;
    if (!warehouseId) {
      if (required) {
        throw new ActionRequiredError(
          `Production order ${order.orderNumber} has no warehouse, so its material cannot be held. Set the warehouse on the order before starting it — otherwise the shortage will only surface at completion, after the batch has run.`,
          NEXT_STEP.productionOrders,
        );
      }
      return null;
    }

    const basis = await resolveOrderCostBasis(order, () => new ProductionService().boms.getById(order.bomId));
    // Same unit resolution completion applies, so a hold is never taken in the
    // wrong scale for a recipe whose quantities could not later be drawn.
    const unitFactorByProduct = await materialCostingService.assertBomUnitsResolvable(basis, basis.items);

    const quantity = order.quantity;
    const lines = ProductionService.reservationLines(basis, quantity, unitFactorByProduct);

    const prepared = [];
    for (const line of lines) {
      const { id } = await InventoryTransactionService.resolveStockLevelId(line.productId, warehouseId);
      prepared.push(ProductionReservationService.preparedLine(order.id, id, line.productId, line.productName, line.requiredQty));
    }
    return {
      warehouseId,
      prepared,
      basisItems: basis.items,
      currentLines: (freshBasis, qty) =>
        ProductionService.reservationLines(freshBasis, qty, unitFactorByProduct),
    };
  }

  /**
   * Aggregated BOM requirement for `quantity`, expressed in each component's
   * STOCK unit.
   *
   * Arithmetically identical to the consumption map in `completeProduction`
   * (`item.quantity × quantity × (1 + waste%) × stockUnitFactor`, aggregated
   * per product), because a hold computed any other way would be a promise the
   * draw cannot keep. Rounded nowhere: the consumption side is exact, so this
   * must be too.
   *
   * `stockUnitFactor` comes from `assertBomUnitsResolvable` and converts the
   * recipe unit to the unit the component's product master stocks: a line
   * authored in grams against a kg-stocked component carries factor 0.001, so
   * the hold (and later the draw) drains the warehouse in the units it counts.
   */
  private static reservationLines(
    basis: { items: BomItem[] },
    quantity: number,
    stockUnitFactorByProduct: ReadonlyMap<string, number> = new Map(),
  ): Array<{ productId: string; productName: string; requiredQty: number }> {
    const byProduct = new Map<string, { productId: string; productName: string; requiredQty: number }>();
    for (const item of basis.items) {
      const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
      const stockUnitFactor = stockUnitFactorByProduct.get(productUnitKey(item.productId, item.unit ?? ''))!;
      const requiredQty = item.quantity * quantity * wasteMultiplier * stockUnitFactor;
      const current = byProduct.get(item.productId);
      if (current) current.requiredQty += requiredQty;
      else byProduct.set(item.productId, { productId: item.productId, productName: item.productName, requiredQty });
    }
    return [...byProduct.values()];
  }

async completeProduction(
    id: string,
    producedQuantity: number,
    warehouseId: string,
    opts: {
      scrapQuantity?: number;
      scrapReason?: string;
      scrapReasonCode?: ScrapReasonCode;
      scrapDisposition?: ScrapDisposition;
      reworkQuantity?: number;
      reworkNotes?: string;
      reworkLinkedOrderId?: string;
      reworkLinkedOutputId?: string;
      /**
       * Explicit, reasoned permission to let good output + scrap exceed the
       * order quantity. Requires `production:approve`; the reason is audited.
       * Never set this automatically from a typed quantity.
       */
      overproductionOverride?: { reason: string };
      /**
       * Idempotency key for this submission. The UI mints one when the
       * completion dialog opens, so a retry after a network error cannot post a
       * second receipt (and a second quality inspection) for the same click.
       */
      completionKey?: string;
    } = {},
  ): Promise<void> {
    const authCtx = await AuthorizationService.requireAllPermissions([
      Permissions.PRODUCTION_WRITE,
      Permissions.INVENTORY_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    // Idempotent replay. Checked BEFORE the status guards because after a
    // successful first attempt the order is `completed`, and a retry of the
    // SAME submission must be a no-op rather than an "only processing" error.
    if (opts.completionKey && order.lastCompletionKey === opts.completionKey) return;
    if (order.status !== 'processing' && order.status !== 'partially_completed') {
      throw new Error('Only processing or partially completed orders can be completed');
    }
    if (order.shortClosed) throw new Error('Production order was short-closed and cannot be completed');

    const scrapQty = opts.scrapQuantity ?? 0;
    const reworkQty = opts.reworkQuantity ?? 0;
    if (scrapQty < 0 || reworkQty < 0) throw new Error('Scrap and rework quantities cannot be negative');
    if (scrapQty > 0 && !opts.scrapReason?.trim()) {
      throw new Error('A scrap reason is required when recording scrap');
    }
    if (scrapQty > 0 && !opts.scrapReasonCode) {
      throw new Error('A scrap reason code is required when recording scrap');
    }
    const validReasonCodes = ['material_defect', 'operator_error', 'machine_failure', 'tooling_wear', 'process_deviation', 'contamination', 'dimensional_out_of_spec', 'other'];
    if (opts.scrapReasonCode && !validReasonCodes.includes(opts.scrapReasonCode)) {
      throw new Error(`Invalid scrap reason code: ${opts.scrapReasonCode}`);
    }
    if (scrapQty > 0 && !opts.scrapDisposition) {
      throw new Error('A scrap disposition is required when recording scrap');
    }
    const validDispositions = ['scrap', 'rework', 'use_as_is', 'return_to_supplier'];
    if (opts.scrapDisposition && !validDispositions.includes(opts.scrapDisposition)) {
      throw new Error(`Invalid scrap disposition: ${opts.scrapDisposition}`);
    }
    if (reworkQty > 0 && !opts.reworkLinkedOrderId && !opts.reworkLinkedOutputId) {
      throw new Error('Rework must reference an original work order or output lot for traceability');
    }
    // A completion must record SOMETHING: good output or scrap. Refusing an
    // all-scrap batch used to leave the operator no path at all: the material
    // was consumed but could not be expensed, and the order could neither be
    // completed (no good output) nor short-closed (WIP appears stranded).
    if (!(producedQuantity > 0) && scrapQty === 0) {
      throw new Error('Record good output or scrap: produced quantity and scrap quantity cannot both be zero');
    }
    const priorProduced = order.producedQuantity ?? 0;
    const priorScrapped = order.scrappedQuantity ?? 0;
    const unaccounted = order.quantity - priorProduced - priorScrapped;
    const combinedThisCall = producedQuantity + scrapQty;

    /*
      Good output + scrap is bounded by the order quantity (decision C).
 
      Scrap consumes materials exactly like good output (`consumeBasis =
      produced + scrap` below), so bounding only the good quantity let one
      completion account for more units than the order ever planned, with the
      excess recorded nowhere. That is why scrap had its own budget check.
 
      A batch can legitimately account for more than its nominal unit count
      (a 10 kg batch yielding 8 kg good + 3 kg scrap consumes 11 kg), so the
      limit is not absolute: it can be overridden by an authorized user
      (`production:approve`) with a non-empty reason, which is written to the
      audit entry of this completion. Without both, the completion is refused.
    */
    const overrideReason = opts.overproductionOverride?.reason?.trim();
    const exceedsPlan = combinedThisCall > unaccounted + 1e-9;
    if (exceedsPlan) {
      if (!opts.overproductionOverride) {
        throw new Error(
          `Quantity limit exceeded on order ${order.orderNumber}: good output ${producedQuantity} + scrap ${scrapQty} = ${combinedThisCall}, but only ${Math.max(0, unaccounted)} of ${order.quantity} remains (already produced ${priorProduced}, already scrapped ${priorScrapped}). An authorized user can override with a reason.`,
        );
      }
      if (!overrideReason) {
        throw new Error('A reason is required to override the order quantity limit');
      }
      // Resolved OUTSIDE the transaction: this reads the user/role documents.
      await AuthorizationService.requirePermission(Permissions.PRODUCTION_APPROVE);
    }
    // The in-transaction re-check may only let the write through when the
    // override was requested AND authorized against the pre-transaction state.
    const overrideAuthorized = exceedsPlan && !!overrideReason;

    // ── Finished-goods quality gate ────────────────────────────────────────
    //
    // An ACTIVE final-inspection plan for the finished product turns the
    // receipt into a quarantine: the produced units enter stock as on-hand and
    // `quarantinedQuantity`, never as available, and one inspection is created
    // for this batch in the same transaction. No plan keeps the old behaviour
    // exactly, which is what every existing product does.
    //
    // The stock-level quarantine is the SAME hold the rest of the system
    // already understands: available = quantity − reserved − quarantined −
    // blocked (enforced by the rules), and every allocation, reservation,
    // pick and shipment checks available. No parallel stock mechanism.
    const finalInspectionPlan = producedQuantity > 0
      ? await inspectionPlanService.getPlanForProduct(order.productId, 'final')
      : null;
    let finalInspectionNumber: string | undefined;
    let finalInspectorName: string | undefined;
    if (finalInspectionPlan) {
      // firestore.rules requires `quality:write` to create the inspection in
      // the same commit as the receipt, so it is checked up front (the failure
      // then names the cause instead of surfacing as permission-denied).
      await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
      finalInspectionNumber = await documentNumberService.next('QI');
      finalInspectorName = await resolveActorLabel(authCtx.userId);
    }

    // G09: resolve the BOM ONCE and use the same basis for both the quantities
    // consumed here and the cost booked by `MaterialCostingService` below.
    //
    // They MUST agree. An order that consumed stock per the live BOM while
    // `MaterialCostingService` charged the frozen snapshot (or vice versa) would
    // relieve inventory and book WIP from two different recipes — a variance that
    // looks like a real production loss and is invisible without a line-by-line
    // diff. `resolveOrderCostBasis` prefers the order's own frozen
    // `bomSnapshot`, so a formula revised after the order was raised no longer
    // changes what this completion consumes.
    const basis = await resolveOrderCostBasis(order, () => this.boms.getById(order.bomId));

    const stages = await productionStageService.getStagesByOrder(id);
    const openStages = stages.filter((s) => s.status === 'pending' || s.status === 'in_progress');

    // Materials are consumed for good output AND scrap. Rework is a recorded
    // memo only — top-up materials flow through manual adjustments.
    //
    // Forward flush already consumed material at order start (materialIssued =
    // true). In that case skip re-consumption here — completion only posts the
    // FG receipt and labor/overhead absorption.
    const consumeBasis = producedQuantity + scrapQty;
    const materialAlreadyIssued = order.materialIssued === true;

  // A2-iii′ unit resolution (rationale in MaterialCostingService.assertBomUnitsResolvable):
  // resolve every BOM line's recipe unit into the component's STOCK unit, or
  // refuse a line with no declared conversion. Placed BEFORE the consumption map
  // so a mis-scaled BOM quantity is never turned into a stock decrement. The
  // factors also feed the hold (`prepareReservation`), so the reservation and
  // the draw are always in the same scale. Everything below this point is still
  // outside the transaction, so a throw here means no order, stock, journal or
  // audit write has happened.
  const lotDoc: ProductionLot | null = order.lotId
    ? await productionLotService.getLotById(order.lotId)
    : null;
  const unitFactorByProduct = await materialCostingService.assertBomUnitsResolvable(basis, [
    ...basis.items,
    ...(lotDoc?.issuedQuantities ?? lotDoc?.plannedQuantities ?? []),
  ]);

  const consumptionLines = basis.items.map((item) => {
      const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
      const stockUnitFactor = unitFactorByProduct.get(productUnitKey(item.productId, item.unit ?? ''))!;

      // A1 (with A.7b): consumption uses the EXACT required quantity — no
        // rounding. This MUST stay arithmetically identical to
        // `MaterialCostingService`'s requiredQuantity (which is in RECIPE units
        // — costing money is unit-scale-free), scaled to the STOCK unit by
        // `stockUnitFactor`. Rounding here (or only here) would
        // reintroduce the divergence that the old pre-rounding design hid.
        return { productId: item.productId, item, requiredQty: item.quantity * consumeBasis * wasteMultiplier * stockUnitFactor };
    });
    const consumptionItems = InventoryTransactionService.aggregateByProduct(
      consumptionLines,
      (line) => line.requiredQty,
      (line, requiredQty) => ({ ...line, requiredQty }),
    );

    const preFetchedLevels = await Promise.all(
      consumptionItems.map(async (ci) => {
        const { id } = await InventoryTransactionService.resolveStockLevelId(ci.item.productId, warehouseId);
        return { ...ci, stockLevelId: id };
      }),
    );

    const { id: finishedStockLevelId } = await InventoryTransactionService.resolveStockLevelId(order.productId, warehouseId);

    // Identity for the finished-goods level when this completion creates it for
    // the first time. A level written with blank name/code degrades every
    // product label that lists it, and the receipt is the only creation site.
    const finishedProduct = await new BaseService<{ id: string; name?: string; code?: string }>(COLLECTIONS.PRODUCTS)
      .getById(order.productId);

    // ── Material hold to draw against ─────────────────────────────────
    //
    // `startProduction` holds the order's whole recipe in the order's own
    // warehouse. Two cases matter here:
    //
    //   1. The operator completed into the SAME warehouse — the hold is drawn
    //      against, slice by slice, as the order completes in parts.
    //   2. The operator completed into a DIFFERENT warehouse. The hold is not
    //      there, so it is voided (`warehouse_changed`) and the draw proceeds
    //      against whatever that warehouse actually has. Voiding rather than
    //      refusing keeps the reservation self-healing: a redirect mid-batch
    //      does not strand the original hold, and the new warehouse's stock is
    //      still gated by the availability check below.
    //
    // An order with no hold at all (never started through this path, or started
    // before the feature existed) simply has nothing to draw against; the
    // availability check below remains the gate, which is why that check is kept
    // rather than replaced by the hold.
    const hold = order.warehouseId
      ? await ProductionService.prepareReservation(order, false)
      : null;
    const holdIsHere = !!hold && hold.warehouseId === warehouseId;
    const holdIsElsewhere = !!hold && hold.warehouseId !== warehouseId;
    const preparedForHold = holdIsHere || holdIsElsewhere ? hold!.prepared : [];
    const drawQtyByProduct = new Map(preFetchedLevels.map((ci) => [ci.productId, ci.requiredQty]));
    const drawQuantityFor = (line: ReturnType<typeof ProductionReservationService.preparedLine>) =>
      drawQtyByProduct.get(line.productId) ?? 0;

    // ─────────────────────────────────────────────────────────────────────
    // PRE-COMPUTATION PHASE (outside transaction)
    // ─────────────────────────────────────────────────────────────────────

    // 1. Compute all production costs
    let totalMaterialCost = 0;
    let totalLaborCost = 0;
    let totalOverheadCost = 0;
    // The order's RUNNING variance (cumulative actual vs progress-rated expected)
    // — this is what the order document carries.
    let productionVariance = 0;
    // The MOVEMENT since the last completion — this is what the F5 journal entry
    // posts. The two differ whenever an order completes in more than one go, and
    // conflating them is what previously made an order's variance postings fail
    // to sum to its recorded variance.
    let varianceMovement = 0;

    const priorMaterialCost = order.totalMaterialCost ?? 0;
    const priorLaborCost = order.totalLaborCost ?? 0;
    const priorOverheadCost = order.totalOverheadCost ?? 0;
    // Read for two distinct purposes: the A2 stale-costing drift assertion inside
    // the transaction (which compares it against the fresh in-transaction value),
    // and the F5 movement below — the ledger may only post what changed since the
    // previous completion, never the running total a second time.
    const priorVariance = order.productionVariance ?? 0;
    const priorScrapMaterialCost = order.scrapMaterialCost ?? 0;

    // Cumulative ratio of the order that has been WORKED, after this completion.
    //
    // The denominator basis counts SCRAP as worked, not just good output: a
    // scrapped unit consumed exactly as much machine time and labour as a good
    // one, so its share of the conversion cost was genuinely incurred. Rating
    // conversion cost on good output alone would under-absorb it and quietly
    // leave part of the batch's cost stranded in WIP.
    //
    // This is also what keeps conversion cost off the first partial completion:
    // an order completed in two genuine halves has processed half its quantity
    // after the first half, so it books half the conversion cost and converges
    // on the whole-order figure — instead of receiving the first half of the
    // finished goods at the entire order's conversion cost.
    //
    // Material (F1) is not rated this way: it is already quantity-proportional,
    // computed from `consumeBasis`.
    const workedRatio = order.quantity > 0
      ? Math.min(1, (priorProduced + priorScrapped + producedQuantity + scrapQty) / order.quantity)
      : 1;

    // Costing failures used to be swallowed to console.error and the completion
    // proceeded with cost 0 — silently misstating inventory value and COGS
    // while materials were consumed for real. Policy now:
    //   - Material costing failure: always abort. Cost of goods consumed is
    //     a hard requirement for a valid FG receipt.
    //   - Labor/overhead failure: abort when the order carries an expected
    //     production cost (an explicit variance anchor — the ledger cares
    //     about this order's cost). Otherwise degrade to 0 with a warning,
    //     since no accounting figure depends on it.
    let costResult: Awaited<ReturnType<typeof materialCostingService.computeMaterialCost>> | undefined;
    try {
      costResult = await materialCostingService.computeMaterialCost(id, consumeBasis);
      totalMaterialCost = costResult.totalMaterialCost;
    } catch (matErr) {
      throw new Error(
        `Material costing failed for order ${order.orderNumber} — completion aborted so FG is not received at cost 0. Fix the BOM/costing configuration and retry. Cause: ${matErr instanceof Error ? matErr.message : String(matErr)}`,
        { cause: matErr },
      );
    }

    // Split the material cost between GOOD OUTPUT and SCRAP.
    //
    // `computeMaterialCost` is called with `consumeBasis = produced + scrap`, so
    // its total covers the material that went into both. Only the good share may
    // be capitalised into finished goods: capitalising the scrap share too
    // inflated FG inventory value, released the loss to COGS whenever the goods
    // happened to sell (possibly a quarter later), and left the units that were
    // physically destroyed carrying value that nothing ever wrote off.
    //
    // The scrap share is posted as a scrap expense against the same WIP the
    // material issue debited, so it leaves the ledger in the period the material
    // was destroyed. Ratio-based rather than per-line so it stays arithmetically
    // consistent with the single `totalMaterialCost` that F1, F4, F5 and the
    // order document all consume — a second line-by-line derivation could drift
    // from the total it is a share of.
    const scrapShareRatio = consumeBasis > 0 ? scrapQty / consumeBasis : 0;
    const scrapMaterialCost = roundCost(totalMaterialCost * scrapShareRatio);
    const goodMaterialCost = roundCost(totalMaterialCost - scrapMaterialCost);

    if (order.routingId) {
      try {
        const laborResult = await laborCostingService.computeLaborCost(id);
        totalLaborCost = proratedUnbookedCost(laborResult.totalLaborCost, priorLaborCost, workedRatio);
      } catch (laborErr) {
        if (order.expectedProductionCost != null) {
          throw new Error(
            `Labor costing failed for order ${order.orderNumber} — completion aborted (order has an expected cost to differ from). Fix the routing configuration and retry. Cause: ${laborErr instanceof Error ? laborErr.message : String(laborErr)}`,
            { cause: laborErr },
          );
        }
        console.error(`Labor costing failed for order ${order.orderNumber}:`, laborErr);
      }
    }

    if (order.routingId) {
      try {
        const overheadResult = await overheadAllocationService.computeOverheadCost(id);
        totalOverheadCost = proratedUnbookedCost(overheadResult.totalOverheadCost, priorOverheadCost, workedRatio);
      } catch (ohErr) {
        if (order.expectedProductionCost != null) {
          throw new Error(
            `Overhead allocation failed for order ${order.orderNumber} — completion aborted (order has an expected cost to differ from). Fix the work-center configuration and retry. Cause: ${ohErr instanceof Error ? ohErr.message : String(ohErr)}`,
            { cause: ohErr },
          );
        }
        console.error(`Overhead allocation failed for order ${order.orderNumber}:`, ohErr);
      }
    }

    // The value capitalised into finished goods: the GOOD share of material plus
    // the whole order's conversion share. The scrap material share is deliberately
    // excluded — it is expensed separately below, not carried into inventory.
    const totalProductionCost = goodMaterialCost + totalLaborCost + totalOverheadCost;

    // Value actually capitalised into finished goods. An all-scrap completion
    // receives no FG at all, so its conversion cost is expensed with the scrap
    // below rather than left in WIP with nothing to absorb it (and no FG to
    // carry a variance against).
    const capitalizedProductionCost = producedQuantity > 0 ? totalProductionCost : 0;
    const scrapExpenseAmount = roundCost(
      scrapMaterialCost + (producedQuantity > 0 ? 0 : totalLaborCost + totalOverheadCost),
    );

    const cumulativeMaterialCost = priorMaterialCost + totalMaterialCost;
    const cumulativeLaborCost = priorLaborCost + totalLaborCost;
    const cumulativeOverheadCost = priorOverheadCost + totalOverheadCost;
    const cumulativeActualCost = cumulativeMaterialCost + cumulativeLaborCost + cumulativeOverheadCost;

    // An all-scrap completion books no FG and posts no FG variance (the whole
    // cost is expensed as scrap), so the order's running variance is left
    // untouched rather than advanced to a figure the ledger never received.
    if (producedQuantity > 0 && order.expectedProductionCost != null) {
      try {
        const varianceResult = await productionVarianceService.computeProductionVariance(id, {
          materialCost: cumulativeMaterialCost,
          laborCost: cumulativeLaborCost,
          overheadCost: cumulativeOverheadCost,
          progressRatio: workedRatio,
        });
        if (varianceResult) {
          // `progressRatio` makes the expected side cumulative, so the service's
          // result is ALREADY the order's running variance and is stored as such.
          productionVariance = roundCost(varianceResult.variance);
          // The journal may only book the movement since the previous completion.
          // Without this the second completion of an order re-posted the whole
          // running variance, so the sum of an order's variance entries diverged
          // from the variance recorded on the order.
          varianceMovement = roundCost(productionVariance - priorVariance);
        }
      } catch (varErr) {
        throw new Error(
          `Production variance computation failed for order ${order.orderNumber} — completion aborted so the variance is not silently skipped. Cause: ${varErr instanceof Error ? varErr.message : String(varErr)}`,
          { cause: varErr },
        );
      }
    }

    // 2. Resolve accounting lines for F1-F5 via AccountingEventHandler (read-only, outside transaction)
    // M1: ONE date drives the period, the journal entryDate and the in-transaction
    // re-validation. A second `new Date()` taken at commit time could cross a
    // midnight/month boundary, so the entry was stamped with a date the
    // validated period did not cover (or vice versa) and landed in the wrong
    // accounting period.
    const completionDate = new Date();
    const costCenterId = (order as unknown as { costCenterId?: string })?.costCenterId;

    // M11: only events that actually move money are resolved. A zero-amount
    // production event resolves to null in the accounting handler (a 0/0 journal
    // entry is a meaningless document in the ledger), so gating here keeps
    // "nothing to post" out of the resolution loop while a null resolution for a
    // non-zero event stays a hard, fail-loud configuration error below.
    //
    // F1 description carries the تشغيلة when the order belongs to one — the
    // machine load is the economically meaningful grouping for the shop floor,
    // so the ledger line names the load as well as the packing order. The lot
    // context is fetched right below, with the other pre-computation reads.
    // تشغيلة context (outside txn, display/audit only — never gates completion).
    const f1Description = lotDoc ? `${order.orderNumber} - تشغيلة ${lotDoc.lotNumber}` : order.orderNumber;

    const eventsToResolve = [
      ...(totalMaterialCost > 0 ? [{ name: 'Material Issue (F1)', eventType: 'MATERIAL_ISSUE' as const, data: { orderNumber: f1Description, amount: totalMaterialCost, costCenterId, items: costResult?.items ?? [], producedQuantity } }] : []),
      // The material consumed on units that did not survive production. Expensed
      // out of WIP in the period it was destroyed, so it can no longer ride
      // into FG inventory and out to COGS whenever those goods happen to sell.
      ...(scrapExpenseAmount > 0 ? [{ name: 'Production Scrap (F5s)', eventType: 'PRODUCTION_SCRAP' as const, data: { orderNumber: order.orderNumber, amount: scrapExpenseAmount, costCenterId, scrapQuantity: scrapQty, producedQuantity } }] : []),
      ...(order.routingId && totalLaborCost > 0 ? [{ name: 'Labor Absorption (F2)', eventType: 'LABOR_ABSORPTION' as const, data: { orderNumber: order.orderNumber, amount: totalLaborCost, costCenterId, stages: [] } }] : []),
      ...(order.routingId && totalOverheadCost > 0 ? [{ name: 'Overhead Absorption (F3)', eventType: 'OVERHEAD_ABSORPTION' as const, data: { orderNumber: order.orderNumber, amount: totalOverheadCost, costCenterId, stages: [] } }] : []),
      ...(capitalizedProductionCost > 0 ? [{ name: 'Finished Goods Receipt (F4)', eventType: 'FINISHED_GOODS_RECEIPT' as const, data: { orderNumber: order.orderNumber, amount: capitalizedProductionCost, producedQuantity, costCenterId } }] : []),
      // No FG, no FG variance: an all-scrap completion has nothing to carry it.
      ...(producedQuantity > 0 && order.expectedProductionCost != null && varianceMovement !== 0 ? [{ name: 'Production Variance (F5)', eventType: 'PRODUCTION_VARIANCE' as const, data: { orderNumber: order.orderNumber, amount: varianceMovement, costCenterId, actualTotalCost: cumulativeActualCost, expectedTotalCost: order.expectedProductionCost ?? 0, direction: varianceMovement >= 0 ? 'unfavorable' as const : 'favorable' as const } }] : []),
    ];

    // Resolve all accounting lines outside the transaction
    const resolvedEntries: Array<{
      name: string;
      eventType: string;
      lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string; dimensions?: Record<string, string> }>;
      currency: string;
    }> = [];

    for (const { name, eventType, data } of eventsToResolve) {
      const resolved = await accountingEventHandler.resolveEntry({
        eventType,
        sourceDocumentId: id,
        sourceModule: 'production',
        description: `إنتاج ${name} لأمر ${order.orderNumber}`,
        entryDate: completionDate,
        data,
      } as AccountingEvent);
      if (!resolved) {
        throw new AccountingPostingError(
          `Accounting resolution failed for ${name}. Check that auto-posting is enabled and required accounts are configured.`,
          'autoPostDisabledOrAccountMissing',
        );
      }
      resolvedEntries.push({ name, eventType, lines: resolved.lines, currency: resolved.currency });
    }

    // 3. Pre-fetch JE numbers for all entries (documentNumberService runs its own transaction)
    const entryNumbers = await Promise.all(
      resolvedEntries.map(() => documentNumberService.next('JE'))
    );

    // 4. Resolve fiscal period for the completion date
    const period = await fiscalPeriodService.requireOpenPeriod(completionDate);

    // 5. Resolve all unique account IDs for balance upsert
    const allAccountIds = [...new Set(resolvedEntries.flatMap((e) => e.lines.map((l) => l.accountId)))];
    const accounts = await Promise.all(allAccountIds.map((aid) => accountingService.getById(aid)));
    const allowNegativeStock = await InventoryTransactionService.resolveNegativeStockAllowed(warehouseId);

    // ─────────────────────────────────────────────────────────────────────
    // ATOMIC TRANSACTION (stock + all F1-F5 JEs)
    // ─────────────────────────────────────────────────────────────────────

    await runBusinessTransaction({
      operation: async (ctx) => {
        const orderRef = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
        // READ phase — every transactional read happens before the first
        // write (the real client SDK rejects read-after-write inside a
        // transaction). ensureAndUpdateStock reads the finished-goods level
        // internally, so its snapshot is pre-read here instead of letting it
        // read after the consumption updates below.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, completionDate);
        const orderSnap = await ctx.get(orderRef);
        const orderData = orderSnap.data() as {
          status?: string; shortClosed?: boolean; producedQuantity?: number;
          quantity?: number; scrappedQuantity?: number; reworkQuantity?: number;
          reworkNotes?: string; orderNumber?: string;
          totalMaterialCost?: number; totalLaborCost?: number; totalOverheadCost?: number;
          totalProductionCost?: number; productionVariance?: number;
          scrapMaterialCost?: number;
          materialIssueEntryId?: string; laborEntryId?: string; overheadEntryId?: string;
          completionEntryId?: string; varianceEntryId?: string;
          scrapEntryId?: string;
          materialIssueEntryIds?: string[]; laborEntryIds?: string[]; overheadEntryIds?: string[];
          completionEntryIds?: string[]; varianceEntryIds?: string[]; scrapEntryIds?: string[];
          lastCompletionKey?: string;
        } | undefined;
        if (!orderData) throw new Error('Production order not found');
        // Same idempotency check against FRESH state: a concurrent retry of the
        // same submission that committed between the read above and this
        // transaction must not post again.
        if (opts.completionKey && orderData.lastCompletionKey === opts.completionKey) return;
        if (orderData.status !== 'processing' && orderData.status !== 'partially_completed') {
          throw new Error('Only processing or partially completed orders can be completed');
        }
        if (orderData.shortClosed) {
          throw new Error('Production order was short-closed and cannot be completed');
        }
        const freshProduced = orderData.producedQuantity ?? 0;
        const freshScrapped = orderData.scrappedQuantity ?? 0;
        const newProducedTotal = freshProduced + producedQuantity;
        // The combined bound re-checked against the FRESH in-transaction
        // quantities. The check above the transaction is a fail-fast
        // convenience; only this one holds under concurrency, because a
        // concurrent completion that consumed part of the budget lands between
        // the two reads. The override only passes here when it was requested
        // and authorized against the pre-transaction state.
        const freshUnaccounted = (orderData.quantity ?? 0) - freshProduced - freshScrapped;
        if (producedQuantity + scrapQty > freshUnaccounted + 1e-9 && !overrideAuthorized) {
          throw new Error(
            `Quantity limit exceeded on this order: good output ${producedQuantity} + scrap ${scrapQty} exceed what is left (${Math.max(0, freshUnaccounted)} of ${orderData.quantity}, already produced ${freshProduced}, already scrapped ${freshScrapped}). Re-run with an authorized override and a reason.`,
          );
        }
        const isFinal = newProducedTotal - (orderData.quantity ?? 0) >= -1e-9;

        // A2 — STALE COSTING ON RETRY. Refuse rather than book a superseded figure.
        //
        // The F1-F5 costs were computed OUTSIDE this transaction, from the order
        // read at the top of this method. On an optimistic-concurrency RETRY the
        // operation body re-runs with the same closure-captured totals, so if a
        // concurrent completion advanced the order's cumulative costs in between,
        // those totals describe a state that no longer exists. The cumulative
        // fields below (`(orderData.totalMaterialCost ?? 0) + totalMaterialCost`,
        // the variance, and every figure derived from them) would then rest on a
        // prior value that is stale — and the order's reported cost would not be
        // the sum of what actually happened.
        //
        // The quantities are NOT at risk: stock sufficiency is re-checked below
        // against a fresh read (`:835`), and the over-production guard above uses
        // this fresh `orderData`. Only the money was carried across the retry, so
        // only the money is asserted.
        //
        // Refusing is the honest outcome. Recomputing here would mean calling the
        // costing services inside the transaction, which would turn them into
        // writers and widen the boundary — explicitly out of scope. A completion
        // that refuses can simply be re-run, which recomputes from fresh state.
        //
        // The basis fields are exactly those the pre-computation phase read:
        // `priorMaterialCost`, `priorLaborCost`, `priorOverheadCost` and
        // `priorVariance` all come from that single outside `order` read.
        const costBasisDrift: string[] = [];
        const sameNumber = (field: string, current: number | undefined, captured: number): void => {
          // A tolerance, not `!==`. These totals are floats accumulated over
          // partial completions; a sub-cent rounding difference is not divergence
          // and must not abort a completion that is otherwise valid.
          if (Math.abs((current ?? 0) - captured) > 1e-6) {
            costBasisDrift.push(`${field} ${captured} -> ${current ?? 0}`);
          }
        };
        sameNumber('totalMaterialCost', orderData.totalMaterialCost, priorMaterialCost ?? 0);
        sameNumber('totalLaborCost', orderData.totalLaborCost, priorLaborCost ?? 0);
        sameNumber('totalOverheadCost', orderData.totalOverheadCost, priorOverheadCost ?? 0);
        sameNumber('productionVariance', orderData.productionVariance, priorVariance);
        // `scrapMaterialCost` is a new cumulative field derived from the same
        // outside read, so it drifts under the same retry conditions and must be
        // asserted for the same reason — otherwise a stale scrap split could be
        // written on top of a concurrent completion's.
        sameNumber('scrapMaterialCost', orderData.scrapMaterialCost, priorScrapMaterialCost);
        // Quantities too: `workedRatio` (the conversion-cost proration) and the
        // cumulative scrap split were computed from the outside read. A
        // concurrent completion that moved them makes those figures describe a
        // state that no longer exists, exactly like a stale cost.
        sameNumber('producedQuantity', orderData.producedQuantity, priorProduced);
        sameNumber('scrappedQuantity', orderData.scrappedQuantity, priorScrapped);
        if (costBasisDrift.length > 0) {
          throw new Error(
            `Cost basis changed while this completion was being prepared (${costBasisDrift.join('; ')}) — `
            + 'the F1-F5 amounts were computed from superseded order state, so the completion was abandoned rather '
            + `than book a cost that does not match the order. Nothing was written. Re-run the completion for order `
            + `${orderData.orderNumber ?? id} to recompute from current state.`,
          );
        }

        const reads = await Promise.all(
          preFetchedLevels.map(async (item) => ({
            item,
            data: (await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId))).data(),
          }))
        );
        const finishedSnap = await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, finishedStockLevelId));

        // READ phase: stage docs are re-read here (not from the pre-transaction
        // snapshot) so a concurrent stage update cannot be clobbered by an
        // absolute write built on a stale quantityCompleted.
        const stageReads = await Promise.all(
          openStages.map(async (stage) => ({
            stage,
            data: (await ctx.get(ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, stage.id))).data() as
              { status?: string; quantityCompleted?: number; quantityScrapped?: number } | undefined,
          })),
        );

        // READ phase: pre-read all balance docs that will be updated by F1-F5
        const balanceKeys = [...new Set(
          resolvedEntries.flatMap((e) =>
            e.lines.map((l) => `${l.accountId}_${period.id}`)
          )
        )];
        const balanceSnapshots = new Map(await Promise.all(
          balanceKeys.map(async (key) => {
            const snapshot = await ctx.get(
              ctx.docRef(COLLECTIONS.ACCOUNT_BALANCES, key)
            );
            return [key, snapshot] as const;
          })
        ));

        // READ phase (تشغيلة): the member lot is re-read in-transaction so the
        // cumulative issued weights below advance against current state — two
        // member orders completing concurrently both retry against each
        // other's committed totals instead of last-write-wins.
        const lotRef = lotDoc ? ctx.docRef(COLLECTIONS.PRODUCTION_LOTS, lotDoc.id) : null;
        const lotSnap = lotRef ? await ctx.get(lotRef) : null;
        const freshLot = (lotSnap?.data() as ProductionLot | undefined) ?? null;
        if (lotDoc && !freshLot) {
          throw new Error(`التشغيلة المرتبطة بالأمر غير موجودة: ${lotDoc.id}`);
        }

        // READ phase (still ahead of the write below): the material hold this
        // completion draws against, plus the stock level it lives on. Read here
        // rather than lazily inside the release/consume helpers because the real
        // client SDK rejects a `get()` after any write in a transaction.
        const holdStates = preparedForHold.length > 0
          ? await productionReservationService.readStates(ctx, preparedForHold)
          : new Map();

        // READ phase: validate all posting accounts before any write
        // 1) Accounts used by upsertBalancesBatch (balanceLines = all resolvedEntry lines)
        const balanceLineAccountIds = accountIdsOfLines(
          resolvedEntries.flatMap((e) => e.lines)
        );
        await resolvePostingAccounts(
          balanceLineAccountIds,
          (id) => accountingService.getById(id),
          'production completion upsertBalances'
        );

        // 2) Accounts used by each journal entry (F1-F5)
        for (const entry of resolvedEntries) {
          const entryAccountIds = accountIdsOfLines(entry.lines);
          await resolvePostingAccounts(
            entryAccountIds,
            (id) => accountingService.getById(id),
            `production completion ${entry.eventType} journal entry`
          );
        }

        // WRITE phase — no ctx.get beyond this point.

        // 0. Settle the material hold BEFORE the consumption decrement below, so
        //    the reserved counter this decrements is the one just validated.
        //
        //    - same warehouse: draw the slice against the hold. The returned map
        //      is how much of each component came out of OUR hold; only that much
        //      is removed from `reservedQuantity` further down. Anything else
        //      would be stealing another order's hold.
        //    - different warehouse: the hold was made somewhere this completion is
        //      not drawing from, so void it and hand the stock back.
        const holdCovered = holdIsHere
          ? productionReservationService.consume(ctx, preparedForHold, holdStates, drawQuantityFor)
          : new Map<string, number>();
        if (holdIsElsewhere) {
          productionReservationService.release(
            ctx, preparedForHold, holdStates, () => Number.POSITIVE_INFINITY, 'warehouse_changed',
          );
        }

        // 1. Material consumption
        for (const { item, data } of reads) {
          if (!data) throw new Error(`Stock level not found for product ${item.item.productId}`);

          const quantityNow = data.quantity as number;
          // Availability is measured BEFORE the hold slice is released, so a
          // completion drawing its own reserved units is not refused for lack of
          // "available" stock it already holds. Everything it draws beyond its
          // own hold is still measured against genuinely unreserved stock.
          const reservedNow = InventoryTransactionService.num(data.reservedQuantity);
          // The hold can only cover what the stock level actually carries as
          // reserved. Ownership comes from the reservation document (the shared
          // counter cannot say whose hold is whose), but the counter is what the
          // availability identity is built on: if it is stale or short, the
          // uncovered remainder must pass the availability check below rather
          // than be credited to this order and drive quantity negative.
          const coveredByHold = Math.min(holdCovered.get(item.item.productId) ?? 0, item.requiredQty, Math.max(0, reservedNow));
          const heldNow = InventoryTransactionService.num(data.quarantinedQuantity) + InventoryTransactionService.num(data.blockedQuantity);
          const availableNow = typeof data.availableQuantity === 'number'
            ? data.availableQuantity
            : quantityNow - reservedNow - heldNow;
          const needFromAvailable = item.requiredQty - coveredByHold;
          if (availableNow < needFromAvailable) {
            throw new Error(
              `Insufficient available stock for ${item.item.productName}: have ${availableNow} available, need ${needFromAvailable}`,
            );
          }

          // Only THIS order's hold is released. Blindly subtracting
          // `item.requiredQty` from `reservedQuantity` would consume stock other
          // orders are counting on — the exact failure
          // `InventoryTransactionService.ensureAndUpdateStock` warns about. And
          // writing `reservedQuantity: reservedNow` unchanged (as this once did)
          // leaks: the units are physically gone yet stay spoken for, depressing
          // availability for everyone else forever.
          const reservedAfter = Math.max(0, reservedNow - coveredByHold);
          const levelRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId);
          ctx.update(levelRef, {
            quantity: quantityNow - item.requiredQty,
            reservedQuantity: reservedAfter,
            availableQuantity: InventoryTransactionService.availableOf({
              quantity: quantityNow - item.requiredQty,
              reservedQuantity: reservedAfter,
              quarantinedQuantity: data.quarantinedQuantity,
              blockedQuantity: data.blockedQuantity,
            }),
          });
        }

        // Forward flush already drew material at order start — do not draw again.
        if (!materialAlreadyIssued) {
          for (const item of consumptionLines) {
            InventoryTransactionService.createMovement(ctx, {
              productId: item.item.productId,
              warehouseId,
              movementType: 'out',
              quantity: item.requiredQty,
              referenceType: 'production_order',
              referenceId: id,
              notes: `استهلاك لأمر الإنتاج ${order.orderNumber}`,
            });
          }
        }

        // 2. Finished goods receipt
        //
        // Skipped entirely for an all-scrap completion (produced 0): receiving 0
        // units would write a meaningless zero movement, and F4 is not posted
        // either. The conversion cost of those units is expensed with the scrap.
        if (producedQuantity > 0) {
          const finishedRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, finishedStockLevelId);
          const finishedData = finishedSnap.data();
          // Quality gate: the receipt lands as on-hand + quarantine, never as
          // available, when a final inspection is required. Downstream
          // allocation/reservation/picking/shipping all gate on available, so
          // nothing more is needed to keep it unshippable.
          const holdReason = finalInspectionPlan ? `فحص نهائي — ${order.orderNumber}` : undefined;
          if (!finishedData) {
            ctx.set(finishedRef, {
              productId: order.productId,
              warehouseId,
              productName: finishedProduct?.name ?? '',
              productCode: finishedProduct?.code ?? '',
              quantity: producedQuantity,
              reservedQuantity: 0,
              availableQuantity: finalInspectionPlan ? 0 : producedQuantity,
              quarantinedQuantity: finalInspectionPlan ? producedQuantity : 0,
              blockedQuantity: 0,
              ...(holdReason ? { holdReason } : {}),
              minimumStockLevel: 0,
            });
          } else {
            const fgQuantity = finishedData.quantity as number;
            const fgReserved = InventoryTransactionService.num(finishedData.reservedQuantity);
            const fgQuarantined = InventoryTransactionService.num(finishedData.quarantinedQuantity);
            const fgBlocked = InventoryTransactionService.num(finishedData.blockedQuantity);
            const fgNew = fgQuantity + producedQuantity;
            const fgQuarantinedNew = finalInspectionPlan ? fgQuarantined + producedQuantity : fgQuarantined;
            if (!allowNegativeStock && fgNew < 0) {
              throw new Error(
                `Stock quantity cannot be negative for product ${order.productId}. Current: ${finishedData.quantity}, delta: ${producedQuantity}`
              );
            }
            ctx.update(finishedRef, {
              quantity: fgNew,
              ...(finalInspectionPlan ? { quarantinedQuantity: fgQuarantinedNew, ...(holdReason ? { holdReason } : {}) } : {}),
              availableQuantity: InventoryTransactionService.availableOf({
                quantity: fgNew,
                reservedQuantity: fgReserved,
                quarantinedQuantity: fgQuarantinedNew,
                blockedQuantity: fgBlocked,
              }),
            });
          }

          InventoryTransactionService.createMovement(ctx, {
            productId: order.productId,
            warehouseId,
            movementType: 'in',
            quantity: producedQuantity,
            referenceType: 'production_order',
            referenceId: id,
            notes: `إنتاج من الأمر ${order.orderNumber}`,
          });

          // One inspection per receipt, in the SAME transaction as the stock
          // and the journal entries: a receipt can never exist without its
          // inspection, nor an inspection without its quarantine.
          if (finalInspectionPlan && finalInspectionNumber) {
            qualityService.createInspectionInTxn(ctx, {
              inspectionType: 'final',
              referenceType: 'production_order',
              referenceId: id,
              productId: order.productId,
              productCode: finishedProduct?.code?.trim() || order.productId,
              productName: finishedProduct?.name?.trim() || order.orderNumber,
              warehouseId,
              inspectorId: ctx.userId,
              inspectorName: finalInspectorName?.trim() || ctx.userEmail || ctx.userId,
              scheduledDate: completionDate,
              checks: finalInspectionPlan.checks.map((check) => ({
                parameter: check.parameter,
                expectedValue: check.expectedValue ?? '',
                unit: check.unit,
                toleranceLower: check.toleranceLower,
                toleranceUpper: check.toleranceUpper,
              })),
              inspectedQuantity: producedQuantity,
              qualityHoldQuantity: producedQuantity,
              notes: `فحص نهائي تلقائي لإتمام أمر الإنتاج ${order.orderNumber}`,
            }, finalInspectionNumber);
          }
        }

        // 2. Upsert all account balances for F1-F5 (single read-then-write phase)
        // Add dummy IDs for balance upsert (JournalLine requires id field)
        const balanceLines = resolvedEntries.flatMap((e) =>
          e.lines.map((l, idx) => ({ ...l, id: `bal-${idx}` }))
        );
        await accountBalanceService.upsertBalancesBatch(
          [
            {
              periodId: period.id,
              lines: balanceLines,
            },
          ],
          accounts,
          ctx,
          balanceSnapshots,
        );

        // 3. Create all F1-F5 journal entries inline
        const entryIds: string[] = [];
        for (let i = 0; i < resolvedEntries.length; i++) {
          const entry = resolvedEntries[i]!;
          const entryNumber = entryNumbers[i]!;
          const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
          const linesWithId = entry.lines.map((l, idx) => ({ ...l, id: `line-${idx + 1}` }));
          const totalDebit = linesWithId.reduce((sum, l) => sum + l.debit, 0);
          const totalCredit = linesWithId.reduce((sum, l) => sum + l.credit, 0);
          const postedAt = Timestamp.now();

          const jeData = {
            entryNumber,
            entryDate: Timestamp.fromDate(completionDate),
            status: 'posted' as JournalEntryStatus,
            sourceModule: 'production',
            sourceDocumentId: id,
            sourceDocumentType: entry.eventType.toLowerCase(),
            description: entry.lines[0]?.description ?? `Production ${entry.name} for ${order.orderNumber}`,
            currency: entry.currency,
            lines: linesWithId,
            totalDebit,
            totalCredit,
            periodId: period.id,
            postedBy: ctx.userId,
            postedAt,
            createdAt: postedAt,
            updatedAt: postedAt,
            deletedAt: undefined,
          };
          ctx.set(jeRef, jeData);
          entryIds.push(jeRef.id);
        }

        // 4. Update production order status and cost tracking
        // M3: an order is completed in one shot or in several partial
        // completions, and each completion posts its own F1-F5 entries. The
        // singular fields used to be overwritten, so after a second completion
        // the first completion's journal entries were unreachable from the order
        // (document chain, reversal, audit trail). The full history is kept in
        // the plural fields; the singular fields keep pointing at the latest.
        const entryIdMap: Record<string, string | undefined> = {};
        resolvedEntries.forEach((e, i) => {
          if (e.name === 'Material Issue (F1)') entryIdMap.materialIssueEntryId = entryIds[i];
          else if (e.name === 'Labor Absorption (F2)') entryIdMap.laborEntryId = entryIds[i];
          else if (e.name === 'Overhead Absorption (F3)') entryIdMap.overheadEntryId = entryIds[i];
          else if (e.name === 'Finished Goods Receipt (F4)') entryIdMap.completionEntryId = entryIds[i];
          else if (e.name === 'Production Variance (F5)') entryIdMap.varianceEntryId = entryIds[i];
          else if (e.name === 'Production Scrap (F5s)') entryIdMap.scrapEntryId = entryIds[i];
        });

        const materialize = new Set(resolvedEntries.map((e) => e.name));
        const appendEntryIds = (priorList: string[] | undefined, priorSingle: string | undefined, newId: string | undefined) => {
          const merged = [...(Array.isArray(priorList) ? priorList : []), ...(priorSingle ? [priorSingle] : [])];
          if (newId) merged.push(newId);
          return [...new Set(merged)];
        };

        ctx.update(orderRef, {
          status: isFinal ? 'completed' : 'partially_completed',
          producedQuantity: newProducedTotal,
          scrappedQuantity: (orderData.scrappedQuantity ?? 0) + scrapQty,
          reworkQuantity: (orderData.reworkQuantity ?? 0) + reworkQty,
          reworkNotes: opts.reworkNotes ?? orderData.reworkNotes,
          scrapReasonCode: opts.scrapReasonCode ?? orderData.scrapReasonCode,
          scrapDisposition: opts.scrapDisposition ?? orderData.scrapDisposition,
          reworkLinkedOrderId: opts.reworkLinkedOrderId ?? orderData.reworkLinkedOrderId,
          reworkLinkedOutputId: opts.reworkLinkedOutputId ?? orderData.reworkLinkedOutputId,
          totalMaterialCost: (orderData.totalMaterialCost ?? 0) + totalMaterialCost,
          totalLaborCost: (orderData.totalLaborCost ?? 0) + totalLaborCost,
          totalOverheadCost: (orderData.totalOverheadCost ?? 0) + totalOverheadCost,
          totalProductionCost: (orderData.totalProductionCost ?? 0) + capitalizedProductionCost,
          unitCost: newProducedTotal > 0 ? roundCost(((orderData.totalProductionCost ?? 0) + capitalizedProductionCost) / newProducedTotal) : 0,
          // Assigned, NOT accumulated: `productionVariance` already carries the
          // order's running variance (cumulative actual vs the progress-rated
          // expected cost), so adding the prior figure would double-count every
          // completion after the first.
          productionVariance: producedQuantity > 0 ? productionVariance : priorVariance,
          materialIssueEntryId: entryIdMap.materialIssueEntryId ?? orderData.materialIssueEntryId,
          laborEntryId: entryIdMap.laborEntryId ?? orderData.laborEntryId,
          overheadEntryId: entryIdMap.overheadEntryId ?? orderData.overheadEntryId,
          completionEntryId: entryIdMap.completionEntryId ?? orderData.completionEntryId,
          varianceEntryId: entryIdMap.varianceEntryId ?? orderData.varianceEntryId,
          scrapMaterialCost: (orderData.scrapMaterialCost ?? 0) + scrapMaterialCost,
          scrapEntryId: entryIdMap.scrapEntryId ?? orderData.scrapEntryId,
          ...(materialize.has('Material Issue (F1)') || orderData.materialIssueEntryIds
            ? { materialIssueEntryIds: appendEntryIds(orderData.materialIssueEntryIds, orderData.materialIssueEntryId, entryIdMap.materialIssueEntryId) }
            : {}),
          ...(materialize.has('Labor Absorption (F2)') || orderData.laborEntryIds
            ? { laborEntryIds: appendEntryIds(orderData.laborEntryIds, orderData.laborEntryId, entryIdMap.laborEntryId) }
            : {}),
          ...(materialize.has('Overhead Absorption (F3)') || orderData.overheadEntryIds
            ? { overheadEntryIds: appendEntryIds(orderData.overheadEntryIds, orderData.overheadEntryId, entryIdMap.overheadEntryId) }
            : {}),
          ...(materialize.has('Finished Goods Receipt (F4)') || orderData.completionEntryIds
            ? { completionEntryIds: appendEntryIds(orderData.completionEntryIds, orderData.completionEntryId, entryIdMap.completionEntryId) }
            : {}),
          ...(materialize.has('Production Variance (F5)') || orderData.varianceEntryIds
            ? { varianceEntryIds: appendEntryIds(orderData.varianceEntryIds, orderData.varianceEntryId, entryIdMap.varianceEntryId) }
            : {}),
          ...(materialize.has('Production Scrap (F5s)') || orderData.scrapEntryIds
            ? { scrapEntryIds: appendEntryIds(orderData.scrapEntryIds, orderData.scrapEntryId, entryIdMap.scrapEntryId) }
            : {}),
          ...(isFinal ? {
            completedBy: ctx.userId,
            completedAt: serverTimestamp(),
            endDate: serverTimestamp(),
          } : {}),
          // Stored so a retry of the SAME submission is a no-op (see the guard
          // at the top of this method). Absent when the caller passes no key,
          // which keeps every existing caller unchanged.
          ...(opts.completionKey ? { lastCompletionKey: opts.completionKey } : {}),
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });
        ctx.addAuditEntry(isFinal ? 'PRODUCTION_COMPLETED' : 'PRODUCTION_PARTIALLY_COMPLETED', COLLECTIONS.PRODUCTION_ORDERS, id, {
          orderNumber: orderData.orderNumber,
          producedQuantity,
          scrapQuantity: scrapQty,
          scrapReason: opts.scrapReason,
          scrapReasonCode: opts.scrapReasonCode,
          scrapDisposition: opts.scrapDisposition,
          reworkQuantity: reworkQty,
          reworkLinkedOrderId: opts.reworkLinkedOrderId,
          reworkLinkedOutputId: opts.reworkLinkedOutputId,
          cumulativeProduced: newProducedTotal,
        });

        // تشغيلة bookkeeping (WRITE phase): this completion's exact component
        // consumption (waste included) is deducted from the lot's cumulative
        // issued weights. Written additively and never substituted into the
        // stock path: stock, WIP and the F1 entry above remain the single source
        // of consumption truth, while the lot tracks what remains of the machine
        // load. A member without an allocation row (legacy attach) advances
        // the lot without a component deduction.
        //
        // The lot's lines are in the BOM line's RECIPE unit (a member's
        // allocation comes from `lotAllocatedQuantities`, and operators enter
        // the machine charge in that same unit), while `consumptionItems` are
        // aggregated in the component's STOCK unit. Dividing by the resolved
        // stock-unit factor converts the draw back to the recipe unit before it
        // is subtracted — without it a gram-authored line against kg-held stock
        // deducted 1000× too little from the lot.
        if (freshLot && lotRef) {
          const issuedNow = (freshLot.issuedQuantities ?? freshLot.plannedQuantities ?? [])
            .map((line) => ({ ...line }));
          const byUnit = new Map(issuedNow.map((line) => [productUnitKey(line.productId, line.unit ?? ''), line]));
          for (const ci of consumptionLines) {
            const line = byUnit.get(productUnitKey(ci.productId, ci.item.unit ?? ''))
              ?? issuedNow.find((candidate) => candidate.productId === ci.productId);
            if (!line) continue;
            const stockUnitFactor = unitFactorByProduct.get(productUnitKey(line.productId, line.unit ?? ''));
            if (stockUnitFactor === undefined) throw new Error('تغيرت وحدات التشغيلة؛ أعد تحميل أمر الإنتاج');
            line.quantity -= ci.requiredQty / stockUnitFactor;
          }
          ctx.update(lotRef, {
            issuedQuantities: issuedNow,
            updatedAt: serverTimestamp(),
            updatedBy: ctx.userId,
          });
          ctx.addAuditEntry(isFinal ? 'PRODUCTION_LOT_CONSUMED_FINAL' : 'PRODUCTION_LOT_CONSUMED', COLLECTIONS.PRODUCTION_LOTS, freshLot.id, {
            lotNumber: freshLot.lotNumber,
            orderNumber: orderData.orderNumber,
            consumed: consumptionItems.map((ci) => ({
              productId: ci.item.productId,
              quantity: ci.requiredQty,
            })),
          });
        }

        // M4: a partial completion used to only bump quantityCompleted, leaving
        // every open stage at `pending`/`in_progress` forever until the FINAL
        // completion. The order then reported 0% progress for its whole working
        // life and the work-center load view showed a stage that had already
        // absorbed most of the order as still the one to start. A partial
        // completion now advances the stages.
        //
        // Each open stage is routed onto a transition firestore.rules actually
        // permits, and only the RUNNING stage is credited with output:
        //   - in_progress + absorbed the order (or this is the final
        //     completion) -> `completed` with the produced quantity. This is
        //     the only stage that did the work.
        //   - in_progress + still running -> same-status `quantityCompleted`
        //     bump (allowed by the in-progress bookkeeping branch in the
        //     rules, which now includes that field).
        //   - pending + the order is finishing -> `skipped`. It was never
        //     started, and the rules deliberately refuse `pending` ->
        //     `completed`: a stage must be started before it can be reported
        //     done, which is the shop-floor control that stops a completion
        //     being filed for work that never ran. Marking it skipped records
        //     the truth without weakening that invariant.
        //
        // The previous code wrote `status: 'completed'` onto every open stage
        // regardless of its own status, which the server denied outright for
        // any routing with two or more steps -- so no such order could ever be
        // completed -- and it also credited the full produced quantity to each
        // open stage, reporting progress on steps that had not been reached.
        // The RUNNING stage is the one that absorbs this completion's output.
        // `startProduction` starts the first routing step and
        // `completeProduction` refuses an order that is not `processing`, so in
        // the normal flow exactly one stage is in_progress. The fallback covers
        // a `processing` order whose first stage was never started (legacy or
        // partially written state): without it the produced output would be
        // recorded on no stage at all and the order would report 0% progress
        // after goods had been received.
        const openStagesInOrder = stageReads.map(({ stage, data }) => ({
          stage,
          data,
          status: (data?.status ?? stage.status) as string,
        }));
        const running = openStagesInOrder.find((s) => s.status === 'in_progress')
          ?? openStagesInOrder.find((s) => s.status === 'pending');

        const orderQuantity = orderData.quantity ?? 0;
        for (const { stage, data, status } of openStagesInOrder) {
          const stageRef = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, stage.id);
          const isRunner = stage.id === running?.stage.id;
          const stageCompleted = (data?.quantityCompleted ?? 0) + (isRunner ? producedQuantity : 0);
          const stageScrapped = (data?.quantityScrapped ?? 0) + (isRunner ? scrapQty : 0);
          const stageAbsorbedOrder = orderQuantity > 0 && stageCompleted >= orderQuantity - 1e-9;

          if (!isRunner) {
            // A later routing step that was never reached. Record the truth on a
            // final completion: `skipped`, not `completed`. firestore.rules
            // refuses `pending` -> `completed` precisely because a stage must
            // be started before it can be reported done, and completing an
            // unreached step is exactly the shop-floor falsification that
            // invariant exists to prevent.
            if (status === 'pending' && isFinal) {
              ctx.update(stageRef, {
                status: 'skipped',
                completedAt: new Date(),
                supervisorNotes:
                  'Not started; the order completed at an earlier routing step.',
                updatedAt: serverTimestamp(),
                updatedBy: ctx.userId,
              });
            }
            continue;
          }

          if (isFinal || stageAbsorbedOrder) {
            ctx.update(stageRef, {
              status: 'completed',
              completedAt: new Date(),
              quantityCompleted: stageCompleted,
              quantityScrapped: stageScrapped,
              updatedAt: serverTimestamp(),
              updatedBy: ctx.userId,
            });
          } else {
            // Still running: same-status progress write. The rules allow the
            // quantity fields on a running stage precisely so this exists.
            ctx.update(stageRef, {
              ...(status === 'pending' ? { status: 'in_progress', startedAt: new Date() } : {}),
              quantityCompleted: stageCompleted,
              quantityScrapped: stageScrapped,
              updatedAt: serverTimestamp(),
              updatedBy: ctx.userId,
            });
          }
        }
      },
      audit: {
        action: 'PRODUCTION_COMPLETED',
        resource: COLLECTIONS.PRODUCTION_ORDERS,
        resourceId: id,
        metadata: {
          orderNumber: order.orderNumber,
          producedQuantity,
          scrapQuantity: scrapQty,
          reworkQuantity: reworkQty,
          warehouseId,
          bomId: order.bomId,
          ...(overrideAuthorized
            ? {
                overproductionOverride: {
                  reason: overrideReason,
                  orderQuantity: order.quantity,
                  remainingBefore: Math.max(0, unaccounted),
                  combinedQuantity: combinedThisCall,
                },
              }
            : {}),
          materialConsumed: consumptionItems.map((ci) => ({
            productId: ci.item.productId,
            productName: ci.item.productName,
            quantity: ci.requiredQty,
          })),
        },
      },
    });

    // Fan out: production completion moves stock into the finished-goods
    // warehouse — inventory keepers track the receipt, the creator tracks progress.
    // (isFinal recomputed from the pre-transaction read: notification only.)
    //
    // TWO audiences, so TWO calls. The fanout contract is explicitly either/or
    // (`docs/FIRESTORE-RULES.md:381`: "explicit `userIds` win when non-empty;
    // otherwise every usable role granting any of the requested permissions"), and
    // that is test-locked in apiNotificationsFanout.test.ts. Passing both in one
    // request therefore delivered the notification to the creator ONLY and
    // silently dropped the permission audience — inventory keepers were never told.
    const isFinalCompletion = priorProduced + producedQuantity - (order.quantity ?? 0) >= -1e-9;
    const completionTitle = isFinalCompletion ? 'اكتمل أمر إنتاج' : 'إتمام جزئي لأمر إنتاج';
    const completionMessage = isFinalCompletion
      ? `اكتمل أمر الإنتاج ${order.orderNumber} بكمية ${producedQuantity} وتمت إضافتها للمخزون.`
      : `تم إنجاز ${producedQuantity} من أمر الإنتاج ${order.orderNumber}.`;

    // Audience 1: the creator, explicitly.
    if (order.createdBy) {
      await notifyUsers({
        userIds: [order.createdBy],
        title: completionTitle,
        message: completionMessage,
        type: 'info',
        link: '/production/orders',
      });
    }
    // Audience 2: inventory keepers, by capability.
    await notifyUsers({
      permissions: [Permissions.INVENTORY_WRITE],
      title: completionTitle,
      message: completionMessage,
      type: 'info',
      link: '/production/orders',
    });
  }

  /**
   * Edit a BOM's content in place — the material list and its descriptive fields.
   *
   * A BOM was previously create-only: `BomUpdate` was declared but never wired to
   * anything, and the only content path was a revision, which copied the items
   * verbatim and so could never actually change them. That left no way to correct
   * a recipe.
   *
   * Two properties make this safe rather than a rewrite of production cost:
   *
   *  - **In-flight orders are unaffected.** `createProductionOrder` freezes a
   *    `ProductionOrderBomSnapshot` (version + every line incl. `unitCost` +
   *    total) into the order itself, and `firestore.rules` blocks any later change
   *    to it. That snapshot exists BECAUSE the BOM document is mutable in place —
   *    see the comment on `ProductionOrderBomSnapshot`. So editing here changes
   *    what FUTURE orders cost, never what an existing one costs.
   *  - **`totalCost` is derived here, never taken from the client**, through the
   *    same `validateAndTotalBomItems` boundary `createBom` and revision approval
   *    use. An unpriced line is refused rather than stored as 0.
   *
   * `status` is deliberately NOT part of this method: lifecycle moves go through
   * `activateBom` / `archiveBom`, which own their own guards. `archived` is
   * terminal and refused, matching the deployed rules.
   *
   * The written key set is exactly what `firestore.rules` permits for a
   * same-status content edit — `updatedBy` is deliberately omitted because the
   * rules' `hasOnly([...])` list would reject the whole update.
   */
  async updateBom(
    id: string,
    data: {
      items: BomItem[];
      name?: string;
      version?: string;
      notes?: string;
      plantId?: string;
      effectiveFrom?: Date | null;
      effectiveTo?: Date | null;
    },
  ): Promise<Bom> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const existing = await this.boms.getById(id);
    if (!existing) throw new Error('BOM not found');
    if (existing.status === 'archived') {
      throw new Error('An archived BOM cannot be edited — its recipe is frozen for the record.');
    }
    if (data.effectiveFrom && data.effectiveTo && data.effectiveTo.getTime() <= data.effectiveFrom.getTime()) {
      throw new Error('BOM effectiveTo must be after effectiveFrom');
    }

    // An ACTIVE BOM holds an activation claim keyed by its product+PLANT, and the
    // "one active BOM per product/plant/window" invariant is enforced entirely
    // through that claim document (the client SDK cannot query transactionally, so
    // the claim exists to serialise concurrent activations).
    //
    // Moving the plant or the window of an active BOM without moving the claim
    // silently breaks the invariant in both directions: the new position is
    // unclaimed (so a second, overlapping BOM can be activated alongside it),
    // and the OLD claim is orphaned — `archiveBom` releases the claim by looking
    // up the CURRENT plant, so it would find nothing, write nothing, and leave
    // the stale entry behind. Every future activation for that product+plant
    // would then fail with "already has an active BOM" and be unrecoverable,
    // because the only document that could clear it belongs to an already-archived
    // BOM. So the claim is moved with the BOM, in the same commit.
    const governanceChange =
      data.plantId !== undefined || data.effectiveFrom !== undefined || data.effectiveTo !== undefined;
    const legacyActives = governanceChange && existing.status === 'active'
      ? ((await this.boms.query({
          constraints: [where('productId', '==', existing.productId), where('status', '==', 'active')],
          // A structural bound, not a guess: the activation claim keeps at most
          // one active BOM per (product, plant, window), so a product's active
          // BOMs number in the low tens even with many plants. The point of the
          // query is to spot an OVERLAP with the window being moved into — a
          // conflict always appears inside this bound, and the committed claim
          // (read transactionally, unbounded) is the authority anyway.
          limitCount: 100,
        })) as Bom[])
      : [];

    // Validated before the transaction opens so a refusal costs nothing, exactly
    // as `createBom` does. Re-derived inside as well, since the lines are the
    // only source of the total.
    const { items, totalCost } = ProductionService.validateAndTotalBomItems(data.items);

    return runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase — every read happens before the first write.
        const ref = ctx.docRef(COLLECTIONS.BOMS, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as Bom | undefined;
        if (!fresh) throw new Error('BOM not found');
        // Re-checked inside: the BOM could have been archived between the read
        // above and this write, and the rules would reject the update anyway —
        // failing here gives the operator a reason instead of a permission error.
        if (fresh.status === 'archived') throw new Error('An archived BOM cannot be edited');

        const nextPlantId = data.plantId !== undefined ? (data.plantId || undefined) : fresh.plantId;
        const nextFrom = data.effectiveFrom !== undefined
          ? (data.effectiveFrom ? Timestamp.fromDate(data.effectiveFrom) : null)
          : fresh.effectiveFrom;
        const nextTo = data.effectiveTo !== undefined
          ? (data.effectiveTo ? Timestamp.fromDate(data.effectiveTo) : null)
          : fresh.effectiveTo;

        // The claim documents this edit touches. Resolved BEFORE the first write
        // so the whole read phase stays ahead of it — a claim read after the BOM
        // update would be a read-after-write, which the client SDK rejects inside
        // a transaction.
        const oldClaimId = ProductionService.claimDocId(fresh.productId, (fresh.plantId ?? null) as string | null);
        const newClaimId = ProductionService.claimDocId(fresh.productId, (nextPlantId ?? null) as string | null);
        const claimMoved = fresh.status === 'active' && oldClaimId !== newClaimId;
        const windowMoved = fresh.status === 'active' && governanceChange
          && (toMillis(nextFrom) !== toMillis(fresh.effectiveFrom) || toMillis(nextTo) !== toMillis(fresh.effectiveTo));

        const oldClaimRef = ctx.docRef(COLLECTIONS.BOM_ACTIVATION_CLAIMS, oldClaimId);
        const oldClaimDoc = claimMoved || windowMoved
          ? ((await ctx.get(oldClaimRef)).data() as BomActivationClaim | undefined)
          : undefined;
        const oldClaims: BomActivationClaimEntry[] = Array.isArray(oldClaimDoc?.claims) ? oldClaimDoc!.claims! : [];

        const newClaimRef = claimMoved ? ctx.docRef(COLLECTIONS.BOM_ACTIVATION_CLAIMS, newClaimId) : oldClaimRef;
        const newClaimDoc = claimMoved
          ? ((await ctx.get(newClaimRef)).data() as BomActivationClaim | undefined)
          : oldClaimDoc;
        const newClaims: BomActivationClaimEntry[] = claimMoved
          ? (Array.isArray(newClaimDoc?.claims) ? newClaimDoc!.claims! : [])
          : oldClaims;

        if (fresh.status === 'active' && (claimMoved || windowMoved)) {
          // Re-run the identical overlap test `activateBom` performs, against the
          // window this edit is moving the BOM INTO.
          const candidateRange = ProductionService.bomWindowRange({
            ...fresh,
            plantId: nextPlantId,
            effectiveFrom: nextFrom,
            effectiveTo: nextTo,
          } as Bom);
          const conflictingName = (entry: { name: string; version: string; fromMs: number; toMs: number } | undefined) => {
            if (!entry) return null;
            if (!(entry.fromMs <= candidateRange.to && candidateRange.from <= entry.toMs)) return null;
            return `${entry.name} v${entry.version}`;
          };
          const committedConflict = newClaims.filter((c) => c.bomId !== id).map(conflictingName).find(Boolean);
          const legacyConflict = legacyActives
            .filter((eb) => eb.id !== id)
            .filter((eb) => (eb.plantId ?? null) === (nextPlantId ?? null)
              && this.bomWindowsOverlap({ ...fresh, plantId: nextPlantId, effectiveFrom: nextFrom, effectiveTo: nextTo } as Bom, eb))
            .map((eb) => `${eb.name} v${eb.version}`)
            .find(Boolean);
          const conflict = committedConflict ?? legacyConflict;
          if (conflict) {
            throw new Error(
              `Cannot move this active BOM there: the product already has an active BOM covering that plant/window (${conflict}). Archive that one first, or pick a plant/window that does not overlap.`,
            );
          }
        }

        const next = {
          items,
          totalCost,
          version: data.version?.trim() || fresh.version,
          ...(data.name !== undefined ? { name: data.name.trim() } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...(data.plantId !== undefined ? { plantId: nextPlantId ?? deleteField() } : {}),
          effectiveFrom: nextFrom,
          effectiveTo: nextTo,
          updatedAt: serverTimestamp(),
        };

        ctx.update(ref, next as unknown as Partial<unknown>);

        // Release the claim under the OLD key and re-take it under the NEW one in
        // the same commit, so the invariant holds at every point an observer can
        // see it and neither key is ever orphaned.
        if (claimMoved || windowMoved) {
          const movedEntry: BomActivationClaimEntry = {
            bomId: id,
            name: data.name?.trim() || fresh.name,
            version: data.version?.trim() || fresh.version,
            fromMs: toMillis(nextFrom) === 0 || !nextFrom ? -Number.MAX_SAFE_INTEGER : toMillis(nextFrom),
            toMs: !nextTo ? Number.MAX_SAFE_INTEGER : toMillis(nextTo),
          };
          const survivingOld = oldClaims.filter((c) => c.bomId !== id);
          if (oldClaimDoc) {
            ctx.set(oldClaimRef, {
              ...ProductionService.carriedCreationMeta(oldClaimDoc),
              productId: fresh.productId,
              plantId: (fresh.plantId ?? null) as string | null,
              claims: survivingOld,
            });
          }
          ctx.set(newClaimRef, {
            ...ProductionService.carriedCreationMeta(claimMoved ? newClaimDoc : oldClaimDoc),
            productId: fresh.productId,
            plantId: (nextPlantId ?? null) as string | null,
            claims: [...survivingOld.filter((c) => c.bomId !== id), movedEntry],
          });
        }

        ctx.addAuditEntry(
          'BOM_UPDATED',
          COLLECTIONS.BOMS,
          id,
          {
            before: { version: fresh.version, totalCost: fresh.totalCost, itemCount: fresh.items.length },
            after: { version: next.version, totalCost, itemCount: items.length },
          },
        );

        return { ...fresh, ...next, items, totalCost } as Bom;
      },
      audit: {
        action: 'BOM_UPDATED',
        resource: COLLECTIONS.BOMS,
        resourceId: id,
        metadata: { version: data.version, itemCount: data.items.length },
      },
    });
  }

  async activateBom(id: string): Promise<void> {
    const bom = await this.boms.getById(id);
    if (!bom) throw new Error('BOM not found');

    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const claimId = ProductionService.claimDocId(bom.productId, bom.plantId);
    const candidateRange = ProductionService.bomWindowRange(bom);

    // Actives promoted before the claim document existed are recorded in no
    // claim, so the collection query still has to run — but it runs BEFORE the
    // transaction opens, never inside it: the client SDK cannot read a query
    // transactionally, and a query executed inside the callback would read
    // outside the transaction snapshot.
    const existingActives = (await this.boms.query({
      constraints: [
        where('productId', '==', bom.productId),
        where('status', '==', 'active'),
      ],
    })) as Bom[];

    await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase — every read happens before the first write.
        const ref = ctx.docRef(COLLECTIONS.BOMS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('BOM not found');
        if (data.status !== 'draft') throw new Error('Only draft BOMs can be activated');

        const claimRef = ctx.docRef(COLLECTIONS.BOM_ACTIVATION_CLAIMS, claimId);
        const claimSnap = await ctx.get(claimRef);
        const claimDoc = claimSnap.data() as BomActivationClaim | undefined;
        const claims: BomActivationClaimEntry[] = Array.isArray(claimDoc?.claims) ? claimDoc!.claims! : [];

        const conflictingName = (entry: { name: string; version: string; fromMs: number; toMs: number } | undefined) => {
          if (!entry) return null;
          if (!(entry.fromMs <= candidateRange.to && candidateRange.from <= entry.toMs)) return null;
          return `${entry.name} v${entry.version}`;
        };

        // Committed claims win: this is the part a concurrent activation of an
        // overlapping BOM collides on, so the loser is retried and re-reads it.
        const committedConflict = claims.filter((c) => c.bomId !== id).map(conflictingName).find(Boolean);
        const legacyConflict = existingActives
          .filter((eb) => (eb.plantId ?? null) === (bom.plantId ?? null) && this.bomWindowsOverlap(bom, eb))
          .map((eb) => `${eb.name} v${eb.version}`)
          .find(Boolean);
        const conflict = committedConflict ?? legacyConflict;
        if (conflict) {
          throw new Error(
            `Product already has an active BOM for this plant/window (${conflict}). Archive it first or use a non-overlapping window/plant.`,
          );
        }

        // WRITE phase — claim doc and BOM flip in one commit.
        ctx.set(claimRef, {
          ...ProductionService.carriedCreationMeta(claimDoc),
          productId: bom.productId,
          plantId: bom.plantId ?? null,
          claims: [
            ...claims.filter((c) => c.bomId !== id),
            {
              bomId: id,
              name: bom.name,
              version: bom.version,
              fromMs: candidateRange.from === -Infinity ? -Number.MAX_SAFE_INTEGER : candidateRange.from,
              toMs: candidateRange.to === Infinity ? Number.MAX_SAFE_INTEGER : candidateRange.to,
            },
          ],
        });
        ctx.update(ref, { status: 'active', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'ACTIVATED',
        resource: COLLECTIONS.BOMS,
        resourceId: id,
        metadata: { previousStatus: bom.status, newStatus: 'active' },
      },
    });
  }


  /** Resolve the single effective BOM for a product+plant at a given date. Null if none or ambiguous. */
  async getEffectiveBom(productId: string, plantId?: string | null, asOf: Date = new Date()): Promise<Bom | null> {
    const actives = await this.boms.query({
      constraints: [where('productId', '==', productId), where('status', '==', 'active')],
    });
    const asOfTime = asOf.getTime();
    const candidates = (actives as Bom[]).filter((b) => {
      if ((b.plantId ?? null) !== (plantId ?? null)) return false;
      const from = b.effectiveFrom ? (b.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (b.effectiveFrom as unknown as Date)?.getTime?.() ?? -Infinity : -Infinity;
      const to = b.effectiveTo ? (b.effectiveTo as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (b.effectiveTo as unknown as Date)?.getTime?.() ?? Infinity : Infinity;
      return from <= asOfTime && asOfTime <= to;
    });
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0]!;
    // Prefer the most recent effectiveFrom when multiple overlap (should not happen due to activation guard)
    candidates.sort((a, b) => {
      const aFrom = a.effectiveFrom ? (a.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? 0 : 0;
      const bFrom = b.effectiveFrom ? (b.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? 0 : 0;
      return bFrom - aFrom;
    });
    return candidates[0]!;
  }

  async archiveBom(id: string): Promise<void> {
    const bom = await this.boms.getById(id);
    if (!bom) throw new Error('BOM not found');

    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    // G07: block archiving a BOM still referenced by open production orders.
    // Thrown before the transaction, so nothing is committed on block.
    const openOrders = await this.getOpenOrdersByBom(id);
    if (openOrders.length > 0) {
      const orderNumbers = openOrders.map((o) => o.orderNumber).join(', ');
      throw new Error(
        `Cannot archive BOM "${bom.name}" (version ${bom.version}): ${openOrders.length} open production order(s) still reference it (${orderNumbers}). Complete or cancel them first.`,
      );
    }

    // Every claim doc for this product — one per plant — resolved BEFORE the
    // transaction, because the client SDK cannot read a query inside one.
    //
    // Releasing by the CURRENT plant alone is not enough: a claim written before
    // `updateBom` learned to move claims with the BOM can still sit under the
    // plant the BOM used to have, and releasing only the current key would leave
    // that orphan in place — permanently blocking every future activation for that
    // plant, since the only BOM that could clear it is the one being archived.
    // Scanning by productId releases the entry wherever it actually lives.
    //
    // The limit is a structural bound, not a guess: there is at most ONE claim
    // document per (product, plant), and a product is scoped to the plants the
    // business actually runs. The current plant's key is ALWAYS included
    // explicitly below regardless of what this scan returns, so truncating here
    // can only ever skip a HISTORICAL orphan — never the live claim.
    const claimDocs = (await this.bomActivationClaims.query({
      constraints: [where('productId', '==', bom.productId)],
      limitCount: 50,
    })) as BomActivationClaim[];

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.BOMS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('BOM not found');
        if (data.status === 'archived') throw new Error('BOM is already archived');

        // Release the activation claim in the same commit, otherwise a later
        // BOM for this product+plant+window would be blocked forever by a
        // claim for a BOM that is no longer active.
        const currentClaimId = ProductionService.claimDocId(data.productId, (data.plantId ?? null) as string | null);
        const targetIds = claimDocs.length > 0
          ? claimDocs.map((c) => c.id).filter(Boolean)
          : [currentClaimId];
        const idsToRelease = [...new Set([currentClaimId, ...targetIds])];

        const releases: Array<{ ref: ReturnType<typeof ctx.docRef>; doc: BomActivationClaim; remaining: BomActivationClaimEntry[] }> = [];
        for (const claimId of idsToRelease) {
          const claimRef = ctx.docRef(COLLECTIONS.BOM_ACTIVATION_CLAIMS, claimId);
          const claimSnap = await ctx.get(claimRef);
          const claimDoc = claimSnap.data() as BomActivationClaim | undefined;
          if (!claimDoc) continue;
          const claims: BomActivationClaimEntry[] = Array.isArray(claimDoc.claims) ? claimDoc.claims : [];
          const remainingClaims = claims.filter((c) => c.bomId !== id);
          if (claims.length === remainingClaims.length) continue;
          releases.push({ ref: claimRef, doc: claimDoc, remaining: remainingClaims });
        }

        ctx.update(ref, { status: 'archived', updatedAt: serverTimestamp() });
        for (const release of releases) {
          ctx.set(release.ref, {
            ...ProductionService.carriedCreationMeta(release.doc),
            productId: release.doc.productId,
            plantId: release.doc.plantId ?? null,
            claims: release.remaining,
          });
        }
      },
      audit: {
        action: 'ARCHIVED',
        resource: COLLECTIONS.BOMS,
        resourceId: id,
        metadata: { previousStatus: bom.status, newStatus: 'archived' },
      },
    });
  }

  /**
   * True once the order has moved real value: material consumed, finished goods
   * received, or WIP/production cost booked. Every consumption in this service
   * happens inside `completeProduction`, which books material issue (Dr WIP) and
   * the matching finished-goods receipt (Cr WIP) in the same transaction — so an
   * order with consumption has no stranded WIP left to unwind, but it does have
   * stock already issued and goods already received that a cancel must not
   * silently orphan.
   */
  private static hasConsumedOutput(order: ConsumptionFootprint): boolean {
    return (order.producedQuantity ?? 0) > 0
      || (order.scrappedQuantity ?? 0) > 0
      || (order.totalProductionCost ?? 0) > 0
      || (order.totalMaterialCost ?? 0) > 0
      || !!order.materialIssueEntryId;
  }

  /** Explicitly close an order with quantity left unproduced (short-close). */
  async shortCloseProductionOrder(id: string, reason: string): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (!reason?.trim()) throw new Error('A short-close reason is required');
    if (order.status !== 'processing' && order.status !== 'partially_completed') {
      throw new Error('Only processing or partially completed orders can be short-closed');
    }
    if (order.shortClosed) throw new Error('Production order is already short-closed');
    // `inventory:write` for the material hold this releases — see the note on
    // `startProduction`.
    await AuthorizationService.requireAllPermissions([
      Permissions.PRODUCTION_WRITE,
      Permissions.INVENTORY_WRITE,
    ]);

    // Short-close is the sanctioned closure for a consuming order: the material
    // it issued stays issued, the finished goods it received stay received, and
    // only the UNPRODUCED remainder is abandoned. What it must never do is close
    // an order whose cost is booked with no output at all — that is WIP stranded
    // with nothing to offset it, and it needs a manual reversal instead.
    //
    // No F5 variance entry is posted here, deliberately: the variance is rated
    // on PROGRESS (worked quantity / ordered quantity) and short-close advances
    // no quantity, so the last completion already posted every movement that
    // exists. The expected cost of the abandoned remainder is simply never
    // incurred, which is why it needs no offsetting entry either.
    if (ProductionService.hasStrandedWip(order)) {
      throw ProductionService.strandedWipError(order);
    }

    // A running stage carries a status the order no longer has. Read here so the
    // decision is made against fresh state, and re-checked inside the transaction.
    const stagesBefore = await productionStageService.getStagesByOrder(id);
    const openStages = stagesBefore.filter((s) => s.status === 'pending' || s.status === 'in_progress');

    // Material hold to release. Short-close abandons only the UNPRODUCED
    // remainder, so the consumed portion of the hold stays consumed and the
    // remainder goes back to the pool — releasing the whole hold would hand back
    // stock that has physically left the warehouse.
    const hold = order.warehouseId
      ? await ProductionService.prepareReservation(order, false)
      : null;

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
        const snap = await ctx.get(ref);
        // `quantity` and `scrappedQuantity` are read below to size the abandoned
        // remainder whose material hold goes back — only the UNPRODUCED part is
        // released, because the consumed part physically left the warehouse.
        const data = snap.data() as {
          status?: string; shortClosed?: boolean;
          quantity?: number; producedQuantity?: number; scrappedQuantity?: number;
          totalProductionCost?: number; totalMaterialCost?: number; scrapMaterialCost?: number; materialIssueEntryId?: string;
        } | undefined;
        if (!data) throw new Error('Production order not found');
        if (data.status !== 'processing' && data.status !== 'partially_completed') {
          throw new Error('Only processing or partially completed orders can be short-closed');
        }
        if (data.shortClosed) throw new Error('Production order is already short-closed');
        if (ProductionService.hasStrandedWip(data)) {
          throw ProductionService.strandedWipError(data);
        }

        // READ phase (still ahead of the first write): re-read every open stage.
        //
        // Leaving them open was a real defect, not a cosmetic one. The order
        // reaches terminal `completed` here, yet its stages stayed `pending` /
        // `in_progress` forever, so:
        //   - the work centre's queue kept reporting phantom open work on a
        //     finished order,
        //   - `getOrderProgress` reported the closed order as permanently
        //     incomplete,
        //   - and because the stages were non-terminal, actual time and quantities
        //     could still be recorded AFTER the order closed and its cost was
        //     finalised — restating history the short-close had just sealed.
        //
        // The ref is rebuilt from the stage id: a Firestore snapshot carries no
        // document id (and no `.ref`), so addressing the write from it would send
        // the update to `undefined`.
        const stageIds = openStages.map((s) => s.id);
        const stageSnaps = await Promise.all(
          stageIds.map((stageId) => ctx.get(ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, stageId))),
        );

        // READ phase (still ahead of the write): the material hold this closure
        // gives back. Read here for the same reason as the stages.
        const holdStates = hold && hold.prepared.length > 0
          ? await productionReservationService.readStates(ctx, hold.prepared)
          : new Map();

        // WRITE phase.
        // Release the abandoned remainder only: the consumed portion already left
        // the warehouse and its hold was settled by the completion that drew it.
        if (hold && holdStates.size > 0) {
          const abandoned = (data.quantity ?? 0) - (data.producedQuantity ?? 0) - (data.scrappedQuantity ?? 0);
          const wasteFactor = (line: ReturnType<typeof ProductionReservationService.preparedLine>) => {
            const item = hold.basisItems.find((i: BomItem) => i.productId === line.productId);
            return 1 + ((item?.wastePercentage ?? 0) / 100);
          };
          const share = abandoned / Math.max(1e-9, data.quantity ?? 0);
          productionReservationService.release(
            ctx, hold.prepared, holdStates,
            (line) => Math.min(
              InventoryTransactionService.num(holdStates.get(line.productId)?.reservation?.reservedQuantity),
              line.quantity * share * wasteFactor(line),
            ),
            'short_closed',
          );
        }

        ctx.update(ref, {
          status: 'completed',
          shortClosed: true,
          shortCloseReason: reason.trim(),
          shortClosedBy: ctx.userId,
          endDate: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        // Marking them `skipped` (not `completed`) is the honest record: the work
        // was abandoned, not done. `pending → completed` is refused by the rules
        // on purpose for exactly this reason.
        stageSnaps.forEach((stageSnap, i) => {
          const stageId = stageIds[i];
          if (!stageId) return;
          const fresh = stageSnap.data() as { status?: string } | undefined;
          if (!fresh) return;
          if (fresh.status !== 'pending' && fresh.status !== 'in_progress') return;
          ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, stageId), {
            status: 'skipped',
            updatedAt: serverTimestamp(),
            updatedBy: ctx.userId,
          });
        });
      },
      audit: {
        action: 'PRODUCTION_SHORT_CLOSED',
        resource: COLLECTIONS.PRODUCTION_ORDERS,
        resourceId: id,
        metadata: { orderNumber: order.orderNumber, reason: reason.trim() },
      },
    });
  }

  private static hasStrandedWip(order: ConsumptionFootprint): boolean {
    // Material already expensed as scrap does not sit in WIP: the scrap entry
    // credits WIP for it. Without subtracting it, an all-scrap completion (which
    // books material and expenses all of it, producing nothing) still looked
    // like stranded WIP and permanently blocked short-close.
    const unexpensedMaterial = Math.max(
      0,
      (order.totalMaterialCost ?? 0) - (order.scrapMaterialCost ?? 0),
    );
    const booked = (order.totalProductionCost ?? 0) > 0
      || unexpensedMaterial > 0
      // Legacy order with a posted issue but no cost fields recorded.
      || (!!order.materialIssueEntryId && (order.totalMaterialCost ?? 0) === 0);
    return booked && (order.producedQuantity ?? 0) <= 0;
  }

  private static strandedWipError(order: ConsumptionFootprint & { orderNumber?: string }): Error {
    return new Error(
      `Production order ${order.orderNumber ?? ''} has production cost booked with no finished output — its WIP would be stranded with nothing to offset it. Reverse the posted material-issue/absorption entries before closing the order.`,
    );
  }

  /**
   * Forward flush material consumption at order start.
   *
   * Converts the material hold created by `prepareReservation` into an actual
   * stock draw: posts the F1 journal entry (Dr WIP / Cr Inventory), decrements
   * stock `availableQuantity`, and releases the hold. Called from `startProduction`
   * when `order.flushingMethod === 'forward'`; material is consumed now, not at
   * completion.
   *
   * Runs inside the same transaction as the order start so the hold and the draw
   * are atomic: either both land or neither does.
   */
  private static async postForwardMaterialIssue(
    ctx: TransactionContext,
    order: ProductionOrder,
    _reservation: Awaited<ReturnType<typeof ProductionService.prepareReservation>>,
    quantity: number,
    warehouseId: string,
    f1JeNumber: string,
    f1ResolvedEntry: { name: string; eventType: string; lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string; dimensions?: Record<string, string> }>; currency: string },
    f1PeriodId: string,
    f1EntryDate: Date,
    _f1TotalMaterialCost: number,
  ): Promise<void> {
    const basis = await resolveOrderCostBasis(order, () => new ProductionService().boms.getById(order.bomId!));
    const unitFactorByProduct = await materialCostingService.assertBomUnitsResolvable(basis, basis.items);

    const lines = ProductionService.reservationLines(basis, quantity, unitFactorByProduct);

    // Decrement stock for each component.
    for (const line of lines) {
      await InventoryTransactionService.resolveStockLevelId(line.productId, warehouseId);
      await InventoryTransactionService.createMovement(
        ctx,
        {
          productId: line.productId,
          quantity: line.requiredQty,
          warehouseId,
          movementType: 'out',
          referenceType: `production_order:${order.id}`,
          referenceId: order.id,
          notes: `Production order ${order.orderNumber} forward flush`,
        },
      );
    }

    // Post F1 journal: Dr WIP / Cr Inventory.
    const jeRef = ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES);
    const linesWithId = f1ResolvedEntry.lines.map((l, idx) => ({ ...l, id: `line-${idx + 1}` }));
    const totalDebit = linesWithId.reduce((sum, l) => sum + l.debit, 0);
    const totalCredit = linesWithId.reduce((sum, l) => sum + l.credit, 0);
    const postedAt = Timestamp.now();

    ctx.set(jeRef, {
      entryNumber: f1JeNumber,
      entryDate: Timestamp.fromDate(f1EntryDate),
      status: 'posted' as JournalEntryStatus,
      sourceModule: 'production',
      sourceDocumentId: order.id,
      sourceDocumentType: f1ResolvedEntry.eventType.toLowerCase(),
      description: f1ResolvedEntry.lines[0]?.description ?? `Production Material Issue (F1) for ${order.orderNumber}`,
      currency: f1ResolvedEntry.currency,
      lines: linesWithId,
      totalDebit,
      totalCredit,
      periodId: f1PeriodId,
      postedBy: ctx.userId,
      postedAt,
      createdAt: postedAt,
      updatedAt: postedAt,
      deletedAt: undefined,
    });

    // Record the F1 entry id on the order for audit/reversal traceability.
    ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, order.id), {
      materialIssueEntryId: jeRef.id,
    });
  }

  /**
   * Report finished goods: receive completed units into inventory without
   * settling costs. WIP stays open until `endProduction` is called.
   *
   * Separates the physical receipt (Dr FG / Cr WIP) from cost settlement so an
   * order can be physically complete in one period and cost-settled in another.
   * Callable multiple times for partial receipts; each posts its own completion
   * entry.
   *
   * Status transition: processing / partially_completed → reported_finished.
   */
  async reportFinished(
    id: string,
    producedQuantity: number,
    warehouseId: string,
    opts: {
      scrapQuantity?: number;
      scrapReason?: string;
      scrapReasonCode?: ScrapReasonCode;
      scrapDisposition?: ScrapDisposition;
      completionKey?: string;
    } = {},
  ): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (opts.completionKey && order.lastCompletionKey === opts.completionKey) return;
    if (order.status !== 'processing' && order.status !== 'partially_completed' && order.status !== 'reported_finished') {
      throw new Error('Only processing, partially completed, or reported_finished orders can report finished');
    }
    if (order.shortClosed) throw new Error('Production order was short-closed and cannot report finished');

    const scrapQty = opts.scrapQuantity ?? 0;
    if (scrapQty < 0) throw new Error('Scrap quantity cannot be negative');
    if (scrapQty > 0 && !opts.scrapReason?.trim()) {
      throw new Error('A scrap reason is required when recording scrap');
    }
    if (scrapQty > 0 && !opts.scrapReasonCode) {
      throw new Error('A scrap reason code is required when recording scrap');
    }
    const validReasonCodes = ['material_defect', 'operator_error', 'machine_failure', 'tooling_wear', 'process_deviation', 'contamination', 'dimensional_out_of_spec', 'other'];
    if (opts.scrapReasonCode && !validReasonCodes.includes(opts.scrapReasonCode)) {
      throw new Error(`Invalid scrap reason code: ${opts.scrapReasonCode}`);
    }
    if (scrapQty > 0 && !opts.scrapDisposition) {
      throw new Error('A scrap disposition is required when recording scrap');
    }
    const validDispositions = ['scrap', 'rework', 'use_as_is', 'return_to_supplier'];
    if (opts.scrapDisposition && !validDispositions.includes(opts.scrapDisposition)) {
      throw new Error(`Invalid scrap disposition: ${opts.scrapDisposition}`);
    }
    if (!(producedQuantity > 0) && scrapQty === 0) {
      throw new Error('Record good output or scrap');
    }

    await AuthorizationService.requireAllPermissions([
      Permissions.PRODUCTION_WRITE,
      Permissions.INVENTORY_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Production order not found');
        if (data.status === 'completed' || data.status === 'cancelled') {
          throw new Error('Cannot report finished on a completed or cancelled order');
        }

        const priorProduced = data.producedQuantity ?? 0;
        const priorScrapped = data.scrappedQuantity ?? 0;
        const newProduced = priorProduced + producedQuantity;
        const newScrapped = priorScrapped + scrapQty;

        // Receive finished goods into inventory.
        await InventoryTransactionService.createMovement(
          ctx,
          {
            productId: order.productId,
            quantity: producedQuantity,
            warehouseId,
            movementType: 'in',
            referenceType: `production_order:${id}`,
            referenceId: id,
            notes: `Production order ${data.orderNumber} reported finished`,
          },
        );

        // Post completion entry (Dr FG / Cr WIP) — cost booked at expected cost
        // until endProduction settles actuals. Material already consumed via
        // forward flush if applicable; otherwise material consumption happens
        // here too (backward flush) or was issued manually (manual flush).
        // For now: book material issue if not already done via forward flush.
        if (!data.materialIssued) {
          // Backward flush or manual: consume material now.
          // (Delegates to the same consumption path as completeProduction's
          // material part — see MaterialCostingService.)
          const basis = await resolveOrderCostBasis(data as ProductionOrder, () => new ProductionService().boms.getById(data.bomId!));
          const consumeBasis = producedQuantity + scrapQty;
          const unitFactorByProduct = await materialCostingService.assertBomUnitsResolvable(basis, basis.items);

          const lines = basis.items.map((item) => {
            const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
            const stockUnitFactor = unitFactorByProduct.get(productUnitKey(item.productId, item.unit ?? ''))!;
            return {
              productId: item.productId,
              item,
              requiredQty: item.quantity * consumeBasis * wasteMultiplier * stockUnitFactor,
            };
          });
          const consumptionItems = InventoryTransactionService.aggregateByProduct(
            lines,
            (line) => line.requiredQty,
            (line, requiredQty) => ({ ...line, requiredQty }),
          );

          for (const ci of consumptionItems) {
      await InventoryTransactionService.resolveStockLevelId(ci.item.productId, warehouseId);
            await InventoryTransactionService.createMovement(
              ctx,
              {
                productId: ci.item.productId,
                quantity: ci.requiredQty,
                warehouseId,
                movementType: 'out',
                referenceType: `production_order:${id}`,
                referenceId: id,
                notes: `Production order ${data.orderNumber} material issue`,
              },
            );
          }

          // Validate material costing (posts nothing — cost is booked when
          // endProduction settles actuals). Abort if costing fails.
          try {
            await materialCostingService.computeMaterialCost(id, consumeBasis);
          } catch {
            throw new Error(`Material costing failed for order ${data.orderNumber}`);
          }

          ctx.update(ref, {
            materialIssued: true,
          });
        }

        const newStatus =
          newProduced + newScrapped >= order.quantity ? 'reported_finished' : 'partially_completed';

        ctx.update(ref, {
          producedQuantity: newProduced,
          scrappedQuantity: newScrapped,
          scrapReasonCode: opts.scrapReasonCode ?? order.scrapReasonCode,
          scrapDisposition: opts.scrapDisposition ?? order.scrapDisposition,
          status: newStatus,
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
          lastCompletionKey: opts.completionKey ?? null,
        });
      },
      audit: {
        action: 'REPORTED_FINISHED',
        resource: COLLECTIONS.PRODUCTION_ORDERS,
        resourceId: id,
        metadata: { producedQuantity, scrapQuantity: opts.scrapQuantity, previousStatus: order.status },
      },
    });
  }

  /**
   * End production: settle costs and close WIP.
   *
   * Computes actual labor/overhead cost, posts F5 production variance, and
   * transitions the order from `reported_finished` to `completed`. After this,
   * no further costs can be posted to the order.
   *
   * Status transition: reported_finished → completed.
   */
  async endProduction(id: string): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (order.status !== 'reported_finished') {
      throw new Error('Only reported_finished orders can be ended');
    }

    await AuthorizationService.requireAllPermissions([
      Permissions.PRODUCTION_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    // ── Pre-computation outside transaction ──────────────────────────────
    // Labor/overhead costing and accounting entry resolution must happen
    // outside the Firebase transaction (they use service reads that may issue
    // queries). Follow the completeProduction pattern: resolve read-only here,
    // write inside the transaction below.
    let totalLaborCost = 0;
    let totalOverheadCost = 0;
    try {
      const laborCost = await laborCostingService.computeLaborCost(id);
      totalLaborCost = laborCost.totalLaborCost;
    } catch {
      // Degrade to 0 when no labor costing config.
    }
    try {
      const overheadCost = await overheadAllocationService.computeOverheadCost(id);
      totalOverheadCost = overheadCost.totalOverheadCost;
    } catch {
      // Same for overhead.
    }

    const totalMaterialCost = order.totalMaterialCost ?? 0;
    const totalProductionCost = roundCost(totalMaterialCost + totalLaborCost + totalOverheadCost);
    const unitCost = order.quantity > 0 ? roundCost(totalProductionCost / order.quantity) : 0;

    // Expected vs actual variance.
    const expected = order.expectedProductionCost ?? 0;
    const productionVariance = roundCost(totalProductionCost - expected);

    let f5JeNumber: string | undefined;
    let f5ResolvedEntry:
      | { name: string; eventType: string; lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string; dimensions?: Record<string, string> }>; currency: string }
      | undefined;
    let f5PeriodId: string | undefined;
    let f5EntryDate: Date | undefined;

    // Only post F5 when there is a meaningful variance to book. A zero variance
    // produces a null resolution from the accounting handler (0/0 journal is
    // meaningless), so skip both the resolution and the JE creation.
    if (productionVariance !== 0 && order.expectedProductionCost != null) {
      const costCenterId = (order as unknown as { costCenterId?: string })?.costCenterId;
      const resolved = await accountingEventHandler.resolveEntry({
        eventType: 'PRODUCTION_VARIANCE',
        sourceDocumentId: order.id,
        sourceModule: 'production',
        description: `إنتاج Production Variance (F5) لأمر ${order.orderNumber}`,
        entryDate: new Date(),
        data: {
          orderNumber: order.orderNumber,
          amount: productionVariance,
          costCenterId,
          actualTotalCost: totalProductionCost,
          expectedTotalCost: order.expectedProductionCost ?? 0,
          direction: productionVariance >= 0 ? 'unfavorable' : 'favorable',
        },
      } as import('../types/firebase/accounting_events').AccountingEvent);
      if (!resolved) {
        throw new Error(`Accounting resolution failed for F5 on order ${order.orderNumber}. Check auto-posting and account configuration.`);
      }
      f5ResolvedEntry = resolved;
      f5JeNumber = await documentNumberService.next('JE');
      const period = await fiscalPeriodService.requireOpenPeriod(new Date());
      f5PeriodId = period.id;
      f5EntryDate = new Date();
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Production order not found');
        if (data.status !== 'reported_finished') {
          throw new Error('Only reported_finished orders can be ended');
        }

        // Post F5 production variance journal entry inside the transaction.
        if (f5ResolvedEntry && f5JeNumber && f5PeriodId && f5EntryDate) {
          const jeRef = ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES);
          const linesWithId = f5ResolvedEntry.lines.map((l, idx) => ({ ...l, id: `line-${idx + 1}` }));
          const totalDebit = linesWithId.reduce((sum, l) => sum + l.debit, 0);
          const totalCredit = linesWithId.reduce((sum, l) => sum + l.credit, 0);
          const postedAt = Timestamp.now();

          ctx.set(jeRef, {
            entryNumber: f5JeNumber,
            entryDate: Timestamp.fromDate(f5EntryDate),
            status: 'posted' as JournalEntryStatus,
            sourceModule: 'production',
            sourceDocumentId: order.id,
            sourceDocumentType: f5ResolvedEntry.eventType.toLowerCase(),
            description: f5ResolvedEntry.lines[0]?.description ?? `Production Variance (F5) for ${order.orderNumber}`,
            currency: f5ResolvedEntry.currency,
            lines: linesWithId,
            totalDebit,
            totalCredit,
            periodId: f5PeriodId,
            postedBy: ctx.userId,
            postedAt,
            createdAt: postedAt,
            updatedAt: postedAt,
            deletedAt: undefined,
          });

          ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, order.id), {
            varianceEntryId: jeRef.id,
          });
        }

        ctx.update(ref, {
          totalLaborCost,
          totalOverheadCost,
          totalProductionCost,
          unitCost,
          productionVariance,
          status: 'completed',
          endDate: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });
      },
      audit: {
        action: 'ENDED',
        resource: COLLECTIONS.PRODUCTION_ORDERS,
        resourceId: id,
        metadata: { previousStatus: order.status, newStatus: 'completed' },
      },
    });
  }

  async cancelProductionOrder(id: string, reason?: string): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (order.status === 'completed' || order.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already cancelled order');
    }

    await AuthorizationService.requireAllPermissions([
      Permissions.PRODUCTION_WRITE,
      Permissions.INVENTORY_WRITE,
    ]);

    // Cancelling an order that already issued material and received finished
    // goods would orphan both: the stock is gone, the goods are on the books,
    // and 'cancelled' claims nothing was produced. There is no automatic unwind
    // for that here, so the operation is blocked with the accounting-correct
    // alternative named. Short-close keeps the issued material and the received
    // goods and closes only the unproduced remainder.
    if (ProductionService.hasConsumedOutput(order)) {
      throw new Error(
        `Cannot cancel production order ${order.orderNumber}: it has already consumed materials and received output (produced ${order.producedQuantity ?? 0}, scrapped ${order.scrappedQuantity ?? 0}, booked cost ${order.totalProductionCost ?? 0}). Cancelling would strand the issued material and the received goods. Use short-close to abandon the unproduced remainder.`,
      );
    }

    const stages = await productionStageService.getStagesByOrder(id);
    const openStages = stages.filter((s) => s.status === 'pending' || s.status === 'in_progress');

    // The whole material hold comes back. Cancel is only reachable while the
    // order has consumed NOTHING, so nothing was drawn against the hold and
    // releasing all of it is correct — leaving it would keep the stock spoken
    // for by an order that no longer exists, permanently depressing
    // availability for every other order.
    const hold = order.warehouseId
      ? await ProductionService.prepareReservation(order, false)
      : null;

    // Cancelling also skips every open stage, and `computeLaborCost` /
    // `computeOverheadCost` both exclude skipped stages from their totals. So an
    // order whose stage recorded real setup/run time or downtime would have that
    // time vanish from costing — no journal entry, no reversal, and the shop floor
    // reading "skipped" for a stage that ran for hours.
    //
    // `hasConsumedOutput` cannot see this: it looks at posted VALUE, and a stage
    // can hold four hours of labour while the order has produced nothing and
    // booked nothing. So the footprint check is extended to recorded time.
    const workedStages = stages.filter((s) =>
      (s.actualSetupTimeMinutes ?? 0) > 0
      || (s.actualRunTimeMinutes ?? 0) > 0
      || (s.downtimeMinutes ?? 0) > 0,
    );
    if (workedStages.length > 0) {
      const detail = workedStages
        .map((s) => `${s.name}: ${(s.actualSetupTimeMinutes ?? 0) + (s.actualRunTimeMinutes ?? 0)} min${(s.downtimeMinutes ?? 0) > 0 ? ` + ${s.downtimeMinutes} min downtime` : ''}`)
        .join('; ');
      throw new Error(
        `Cannot cancel production order ${order.orderNumber}: work has been recorded against it (${detail}). Cancelling would discard that labour and machine time from costing with no journal entry and no reversal. Complete the order, or reverse the recorded stage time first.`,
      );
    }

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
         const snap = await ctx.get(ref);
         const data = snap.data() as { status?: string; producedQuantity?: number; scrappedQuantity?: number; totalProductionCost?: number; totalMaterialCost?: number; materialIssueEntryId?: string; orderNumber?: string; lotId?: string; lotPlannedQuantities?: LotComponentLine[]; quantity?: number } | undefined;
         if (!data) throw new Error('Production order not found');
          if (data.status === 'completed' || data.status === 'cancelled') {
            throw new Error('Cannot cancel a completed or already cancelled order');
          }
           if (ProductionService.hasConsumedOutput(data)) {
             throw new Error(
               `Cannot cancel production order ${data.orderNumber ?? ''}: it has already consumed materials and received output. Cancelling would strand the issued material and the received goods. Use short-close to abandon the unproduced remainder.`,
             );
           }
           // Re-check the recorded-time footprint against fresh state: a stage
           // could have been given actual time between the read above and this
           // write, and the skip below would silently drop it from costing.
           const stageSnapsForCancel = await Promise.all(
             openStages.map((s) => ctx.get(ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, s.id))),
           );
           const freshlyWorked = stageSnapsForCancel
             .map((snap) => snap.data() as {
               name?: string;
               actualSetupTimeMinutes?: number;
               actualRunTimeMinutes?: number;
               downtimeMinutes?: number;
             } | undefined)
             .filter((s): s is NonNullable<typeof s> =>
               !!s && ((s.actualSetupTimeMinutes ?? 0) > 0 || (s.actualRunTimeMinutes ?? 0) > 0 || (s.downtimeMinutes ?? 0) > 0));
           if (freshlyWorked.length > 0) {
             throw new Error(
               `Cannot cancel production order ${data.orderNumber ?? ''}: work has been recorded against it (${freshlyWorked.map((s) => s.name).join(', ')}). Cancelling would discard that recorded time from costing.`,
             );
           }

          // تشغيلة (READ phase — must precede the first write): the member's
          // allocation leaves the load with it, so the lot's remaining weights
          // stay true. Inside the same transaction so a concurrent member
          // attach retries against the updated aggregates.
          let lotRef: ReturnType<typeof ctx.docRef> | null = null;
          let lot: ProductionLot | undefined;
          if (data.lotId) {
            lotRef = ctx.docRef(COLLECTIONS.PRODUCTION_LOTS, data.lotId);
            lot = (await ctx.get(lotRef)).data() as ProductionLot | undefined;
          }

          // READ phase (must precede the first write below): the material hold
          // this cancellation gives back.
          const holdStatesForCancel = hold && hold.prepared.length > 0
            ? await productionReservationService.readStates(ctx, hold.prepared)
            : new Map();

          ctx.update(ref, {
            status: 'cancelled',
            ...(reason !== undefined ? { cancelReason: reason } : {}),
            cancelledBy: ctx.userId,
            cancelledAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          // Give the whole hold back, BEFORE the order is marked cancelled so the
          // release is part of the same atomic unit. `+Infinity` asks for "all of
          // what this order owns", which `release` clamps to the owned amount —
          // so a repeated cancel releases nothing rather than double-crediting.
          if (hold && holdStatesForCancel.size > 0) {
            productionReservationService.release(
              ctx, hold.prepared, holdStatesForCancel, () => Number.POSITIVE_INFINITY, 'cancelled',
            );
          }

         for (const stage of openStages) {
           ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, stage.id), {
             status: 'skipped',
             completedAt: new Date(),
             supervisorNotes: 'Order cancelled',
           });
         }

         if (lotRef && lot) {
             const withoutMember = (lot.productionOrderIds ?? []).filter((oid) => oid !== id);
             const memberShare = (data.lotPlannedQuantities ?? []) as LotComponentLine[];
             const remainingParts = (lot.plannedQuantities ?? []).map((line) => {
               const shares = memberShare.filter((m) => productUnitKey(m.productId, m.unit ?? '') === productUnitKey(line.productId, line.unit ?? ''));
               const share = shares.length ? shares.reduce((total, m) => total + m.quantity, 0) : undefined;
               return share !== undefined
                 ? { ...line, quantity: line.quantity - share }
                 : line;
             }).filter((line) => Math.abs(line.quantity) > 1e-9);
             ctx.update(lotRef, {
               plannedQuantities: remainingParts,
               productionOrderIds: withoutMember,
               orderCount: withoutMember.length,
               totalOrderQuantity: Math.max(0, (lot.totalOrderQuantity ?? 0) - (data.quantity ?? 0)),
               updatedAt: serverTimestamp(),
               updatedBy: ctx.userId,
             });
             ctx.addAuditEntry('PRODUCTION_LOT_ORDER_DETACHED', COLLECTIONS.PRODUCTION_LOTS, lot.id, {
               lotNumber: lot.lotNumber,
               orderNumber: data.orderNumber,
             });
         }
       },
      audit: {
        action: 'CANCELLED',
        resource: COLLECTIONS.PRODUCTION_ORDERS,
        resourceId: id,
        metadata: { previousStatus: order.status, newStatus: 'cancelled', skippedStages: openStages.map((s) => s.id) },
      },
    });
  }

  async listBoms(params: ListParams & { search?: string } = {}): Promise<PaginatedResult<Bom>> {
    if (params.search?.trim()) {
      // WI-4 (Spark): prefix search on the server — no full-collection read.
      // Case-sensitive by Firestore semantics; matches from the name start.
      const term = params.search.trim();
      const constraints: QueryConstraint[] = [
        where('name', '>=', term),
        where('name', '<=', term + '\uf8ff'),
      ];
      if (params.status) {
        constraints.push(where('status', '==', params.status));
      }
      return this.boms.queryPaginated({
        constraints,
        orderByField: 'name',
        orderDirection: 'asc',
        limitCount: params.pageSize ?? 20,
        cursor: params.cursor,
      });
    }
    const constraints: QueryConstraint[] = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    return this.boms.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  async listProductionOrders(params: ListParams & { search?: string } = {}): Promise<PaginatedResult<ProductionOrder>> {
    if (params.search?.trim()) {
      // WI-4 (Spark): prefix search on the server — no full-collection read.
      const term = params.search.trim();
      const constraints: QueryConstraint[] = [
        where('orderNumber', '>=', term),
        where('orderNumber', '<=', term + '\uf8ff'),
      ];
      if (params.status) {
        constraints.push(where('status', '==', params.status));
      }
      return this.productionOrders.queryPaginated({
        constraints,
        orderByField: 'orderNumber',
        orderDirection: 'asc',
        limitCount: params.pageSize ?? 20,
        cursor: params.cursor,
      });
    }
    const constraints: QueryConstraint[] = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    return this.productionOrders.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  async getDashboardSummary(): Promise<ProductionDashboardSummary> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [activeBoms, pendingOrders, processingOrders, completedToday] = await Promise.all([
      this.boms.count([where('status', '==', 'active')]),
      this.productionOrders.count([where('status', '==', 'pending')]),
      this.productionOrders.count([where('status', '==', 'processing')]),
      this.productionOrders.count([
        where('status', '==', 'completed'),
        where('endDate', '>=', today),
      ]),
    ]);

    return { activeBoms, pendingOrders, processingOrders, completedToday };
  }
}

export const productionService = new ProductionService();
