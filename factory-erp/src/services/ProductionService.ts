import { where, doc, serverTimestamp, Timestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingService } from './AccountingService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { accountBalanceService } from './AccountBalanceService';
import { materialCostingService } from './MaterialCostingService';
import { resolveOrderCostBasis } from './productionCostBasis';
import { laborCostingService } from './LaborCostingService';
import { overheadAllocationService } from './OverheadAllocationService';
import { productionVarianceService } from './ProductionVarianceService';
import { notifyUsers } from './NotificationFanout';
import { productionStageService } from './ProductionStageService';
import { routingService } from './RoutingService';
import { COLLECTIONS } from '../constants/collections';
import type { Bom, BomCreate, BomItem, BomActivationClaim, BomActivationClaimEntry } from '../types/firebase/boms';
import type { ProductionOrder, ProductionOrderCreate } from '../types/firebase/production_orders';
import type { ProductionLot } from '../types/firebase/production_lots';
import { lotAllocatedQuantities } from '../types/firebase/production_lots';
import type { LotComponentLine } from '../types/firebase/production_lots';
import { productionLotService } from './ProductionLotService';
import type { ProductionRouting } from '../types/firebase/production_routings';
import { Permissions } from '../constants/permissions';
import { AccountingPostingError } from '../types/errors';
import type { JournalEntryStatus } from '../types/firebase/journal_entries';
import type { AccountingEvent } from '../types/firebase/accounting_events';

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

function unbookedCost(orderTotal: number, alreadyBooked: number): number {
  return roundCost(Math.max(0, orderTotal - alreadyBooked));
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
  materialIssueEntryId?: string;
}

export class ProductionService {
  readonly boms: BaseService<Bom>;
  readonly productionOrders: BaseService<ProductionOrder>;

  constructor() {
    this.boms = new BaseService<Bom>(COLLECTIONS.BOMS);
    this.productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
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
    // Duplicate component lines are collapsed into one weighted-quantity line so
    // cost roll-ups, MRP explosion and issue aggregation all see a single figure
    // per component instead of several that must be re-aggregated everywhere.
    return InventoryTransactionService.aggregateByProduct(
      items,
      (line) => line.quantity,
      (line, quantity) => ({ ...line, quantity: roundCost(quantity) }),
    );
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

  /** `${productId}__${plantId ?? 'global'}` — the single contention doc per product+plant. */
  private static claimDocId(productId: string, plantId?: string | null): string {
    return `${productId}__${plantId ?? 'global'}`;
  }

  async createProductionOrder(data: ProductionOrderCreate): Promise<ProductionOrder> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    // M15: every downstream guard divides by this number (unit cost, expected
    // costs, stage quantity), so a zero/negative order quantity produced an
    // order that could never be completed and mis-stated every cost figure.
    if (typeof data.quantity !== 'number' || !Number.isFinite(data.quantity) || data.quantity <= 0) {
      throw new Error('Production order quantity must be a positive finite number');
    }

    const bom = await this.boms.getById(data.bomId);
    if (!bom) {
      throw new Error(`BOM not found: ${data.bomId}. Create and activate a BOM before raising a production order.`);
    }
    if (bom.status !== 'active') {
      throw new Error(
        `BOM "${bom.name}" (version ${bom.version}) is ${bom.status}, not active. Only an active BOM may drive a production order.`,
      );
    }
    if (bom.productId !== data.productId) {
      throw new Error(
        `BOM "${bom.name}" (version ${bom.version}) belongs to a different product than the production order. Select the product the BOM was built for.`,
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

    const orderNumber = await documentNumberService.next('PO', COLLECTIONS.PRODUCTION_ORDERS);
    const { startDate, ...rest } = data;

    let routing: ProductionRouting | null = null;
    if (data.routingId) {
      routing = await routingService.getById(data.routingId);
      if (!routing) throw new Error('Routing not found');
      // M16: an explicitly selected routing is a promise that its steps, work
      // centers and standard costs apply to THIS order. An inactive routing
      // carries superseded standard costs; a routing for another product would
      // build stages against the wrong work centers and expected costs.
      if (routing.status !== 'active') {
        throw new Error(
          `Routing "${routing.name}" (version ${routing.version}) is ${routing.status}, not active. Only an active routing may drive a production order.`,
        );
      }
      if (routing.productId !== data.productId) {
        throw new Error(
          `Routing "${routing.name}" (version ${routing.version}) belongs to a different product than the production order. Select the routing for ${data.productId}.`,
        );
      }
      const windowCheck = ProductionService.routingWindowCovers(routing, startDate ?? new Date());
      if (!windowCheck) {
        throw new Error(
          `Routing "${routing.name}" (version ${routing.version}) is not effective on ${(startDate ?? new Date()).toISOString().slice(0, 10)}. Use a routing whose effective window covers the order start date.`,
        );
      }
    } else {
      const routings = await routingService.getRoutingsByProduct(data.productId);
      const asOf = startDate ?? new Date();
      routing = routings.find((r) => r.status === 'active' && ProductionService.routingWindowCovers(r, asOf)) ?? null;
    }

    // A transaction (not a batch) because تشغيلة membership must READ the lot
    // document in the same atomic unit as the order write — and Firestore
    // transactions require every read to happen BEFORE the first write, so the
    // lot re-read is hoisted to the top of the operation below.
    return runBusinessTransaction({
      operation: async (ctx) => {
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

        // Snapshot expected costs from routing standard costs × quantity
        const expectedMaterialCost = routing?.standardMaterialCostPerUnit != null ? routing.standardMaterialCostPerUnit * data.quantity : undefined;
        const expectedLaborCost = routing?.standardLaborCostPerUnit != null ? routing.standardLaborCostPerUnit * data.quantity : undefined;
        const expectedOverheadCost = routing?.standardOverheadCostPerUnit != null ? routing.standardOverheadCostPerUnit * data.quantity : undefined;
        const expectedProductionCost =
          expectedMaterialCost != null || expectedLaborCost != null || expectedOverheadCost != null
            ? (expectedMaterialCost ?? 0) + (expectedLaborCost ?? 0) + (expectedOverheadCost ?? 0)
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
        metadata: { data, routingId: routing?.id, stagesCreated: routing?.steps.length ?? 0 },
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

    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const stages = await productionStageService.getStagesByOrder(id);
    const firstPending = stages.find((s) => s.status === 'pending');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Production order not found');
        if (data.status !== 'approved') {
          throw new Error('Only approved orders can be started');
        }

        ctx.update(ref, {
          status: 'processing',
          startedBy: ctx.userId,
          startedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });

        if (firstPending) {
          ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, firstPending.id), {
            status: 'in_progress',
            startedAt: serverTimestamp(),
          });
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
        },
      },
    });
  }

async completeProduction(
    id: string,
    producedQuantity: number,
    warehouseId: string,
    opts: { scrapQuantity?: number; scrapReason?: string; reworkQuantity?: number; reworkNotes?: string } = {},
  ): Promise<void> {
    await AuthorizationService.requireAllPermissions([
      Permissions.PRODUCTION_WRITE,
      Permissions.INVENTORY_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (order.status !== 'processing' && order.status !== 'partially_completed') {
      throw new Error('Only processing or partially completed orders can be completed');
    }
    if (order.shortClosed) throw new Error('Production order was short-closed and cannot be completed');
    if (!(producedQuantity > 0)) throw new Error('Produced quantity must be positive');

    const scrapQty = opts.scrapQuantity ?? 0;
    const reworkQty = opts.reworkQuantity ?? 0;
    if (scrapQty < 0 || reworkQty < 0) throw new Error('Scrap and rework quantities cannot be negative');
    if (scrapQty > 0 && !opts.scrapReason?.trim()) {
      throw new Error('A scrap reason is required when recording scrap');
    }
    const priorProduced = order.producedQuantity ?? 0;
    if (priorProduced + producedQuantity - order.quantity > 1e-9) {
      throw new Error(
        `Over-production blocked: order ${order.orderNumber} calls for ${order.quantity}, already produced ${priorProduced}, incoming ${producedQuantity}`,
      );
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
const consumeBasis = producedQuantity + scrapQty;

  // A2-iii′ guard (rationale in MaterialCostingService.assertBomUnitsResolvable):
  // refuse a BOM line whose unit cannot be shown to match the component's stock
  // unit. Placed BEFORE the consumption map so an unscaled BOM quantity is never
  // turned into a stock decrement. It runs here as well as inside
  // computeMaterialCost because consumption is computed independently of
  // costing — a mismatched unit must not reach either path. Everything below
  // this point is still outside the transaction, so a throw here means no
  // order, stock, journal or audit write has happened.
  await materialCostingService.assertBomUnitsResolvable(basis, basis.items);

  const consumptionLines = basis.items.map((item) => {
      const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
      // A1 (with A.7b): consumption uses the EXACT required quantity — no
        // rounding. This MUST stay arithmetically identical to
        // `MaterialCostingService`'s requiredQuantity, because the invariant that
        // stock consumption and material cost resolve the same recipe is what
        // keeps the two sides reconciled. Rounding here (or only here) would
        // reintroduce the divergence that the old pre-rounding design hid.
        return { productId: item.productId, item, requiredQty: item.quantity * consumeBasis * wasteMultiplier };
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

    // ─────────────────────────────────────────────────────────────────────
    // PRE-COMPUTATION PHASE (outside transaction)
    // ─────────────────────────────────────────────────────────────────────

    // 1. Compute all production costs
    let totalMaterialCost = 0;
    let totalLaborCost = 0;
    let totalOverheadCost = 0;
    let productionVariance = 0;

    const priorMaterialCost = order.totalMaterialCost ?? 0;
    const priorLaborCost = order.totalLaborCost ?? 0;
    const priorOverheadCost = order.totalOverheadCost ?? 0;
    const priorVariance = order.productionVariance ?? 0;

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

    if (order.routingId) {
      try {
        const laborResult = await laborCostingService.computeLaborCost(id);
        totalLaborCost = unbookedCost(laborResult.totalLaborCost, priorLaborCost);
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
        totalOverheadCost = unbookedCost(overheadResult.totalOverheadCost, priorOverheadCost);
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

    const totalProductionCost = totalMaterialCost + totalLaborCost + totalOverheadCost;

    const cumulativeMaterialCost = priorMaterialCost + totalMaterialCost;
    const cumulativeLaborCost = priorLaborCost + totalLaborCost;
    const cumulativeOverheadCost = priorOverheadCost + totalOverheadCost;
    const cumulativeActualCost = cumulativeMaterialCost + cumulativeLaborCost + cumulativeOverheadCost;

    if (order.expectedProductionCost != null) {
      try {
        const varianceResult = await productionVarianceService.computeProductionVariance(id, {
          materialCost: cumulativeMaterialCost,
          laborCost: cumulativeLaborCost,
          overheadCost: cumulativeOverheadCost,
        });
        if (varianceResult) {
          productionVariance = roundCost(varianceResult.variance - priorVariance);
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
    const lotDoc: ProductionLot | null = order.lotId
      ? await productionLotService.getLotById(order.lotId)
      : null;
    const f1Description = lotDoc ? `${order.orderNumber} - تشغيلة ${lotDoc.lotNumber}` : order.orderNumber;

    const eventsToResolve = [
      ...(totalMaterialCost > 0 ? [{ name: 'Material Issue (F1)', eventType: 'MATERIAL_ISSUE' as const, data: { orderNumber: f1Description, amount: totalMaterialCost, costCenterId, items: costResult?.items ?? [], producedQuantity } }] : []),
      ...(order.routingId && totalLaborCost > 0 ? [{ name: 'Labor Absorption (F2)', eventType: 'LABOR_ABSORPTION' as const, data: { orderNumber: order.orderNumber, amount: totalLaborCost, costCenterId, stages: [] } }] : []),
      ...(order.routingId && totalOverheadCost > 0 ? [{ name: 'Overhead Absorption (F3)', eventType: 'OVERHEAD_ABSORPTION' as const, data: { orderNumber: order.orderNumber, amount: totalOverheadCost, costCenterId, stages: [] } }] : []),
      ...(totalProductionCost > 0 ? [{ name: 'Finished Goods Receipt (F4)', eventType: 'FINISHED_GOODS_RECEIPT' as const, data: { orderNumber: order.orderNumber, amount: totalProductionCost, producedQuantity, costCenterId } }] : []),
      ...(order.expectedProductionCost != null && productionVariance !== 0 ? [{ name: 'Production Variance (F5)', eventType: 'PRODUCTION_VARIANCE' as const, data: { orderNumber: order.orderNumber, amount: productionVariance, costCenterId, actualTotalCost: cumulativeActualCost, expectedTotalCost: order.expectedProductionCost ?? 0, direction: productionVariance >= 0 ? 'unfavorable' as const : 'favorable' as const } }] : []),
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
          materialIssueEntryId?: string; laborEntryId?: string; overheadEntryId?: string;
          completionEntryId?: string; varianceEntryId?: string;
          materialIssueEntryIds?: string[]; laborEntryIds?: string[]; overheadEntryIds?: string[];
          completionEntryIds?: string[]; varianceEntryIds?: string[];
        } | undefined;
        if (!orderData) throw new Error('Production order not found');
        if (orderData.status !== 'processing' && orderData.status !== 'partially_completed') {
          throw new Error('Only processing or partially completed orders can be completed');
        }
        if (orderData.shortClosed) {
          throw new Error('Production order was short-closed and cannot be completed');
        }
        const freshProduced = orderData.producedQuantity ?? 0;
        const newProducedTotal = freshProduced + producedQuantity;
        if (newProducedTotal - (orderData.quantity ?? 0) > 1e-9) {
          throw new Error(
            `Over-production blocked: order calls for ${orderData.quantity}, already produced ${freshProduced}, incoming ${producedQuantity}`,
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

        // WRITE phase — no ctx.get beyond this point.

        // 1. Material consumption
        for (const { item, data } of reads) {
          if (!data) throw new Error(`Stock level not found for product ${item.item.productId}`);

          const quantityNow = data.quantity as number;
          const reservedNow = InventoryTransactionService.num(data.reservedQuantity);
          const heldNow = InventoryTransactionService.num(data.quarantinedQuantity) + InventoryTransactionService.num(data.blockedQuantity);
          const availableNow = typeof data.availableQuantity === 'number'
            ? data.availableQuantity
            : quantityNow - reservedNow - heldNow;
          if (availableNow < item.requiredQty) {
            throw new Error(
              `Insufficient available stock for ${item.item.productName}: have ${availableNow} available, need ${item.requiredQty}`,
            );
          }

          const levelRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId);
          ctx.update(levelRef, {
            quantity: quantityNow - item.requiredQty,
            reservedQuantity: reservedNow,
            availableQuantity: (quantityNow - item.requiredQty) - reservedNow - heldNow,
          });
        }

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

        // 2. Finished goods receipt
        const finishedRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, finishedStockLevelId);
        const finishedData = finishedSnap.data();
        if (!finishedData) {
          ctx.set(finishedRef, {
            productId: order.productId,
            warehouseId,
            productName: '',
            productCode: '',
            quantity: producedQuantity,
            reservedQuantity: 0,
            availableQuantity: producedQuantity,
            quarantinedQuantity: 0,
            blockedQuantity: 0,
            minimumStockLevel: 0,
          });
        } else {
          const fgQuantity = finishedData.quantity as number;
          const fgReserved = InventoryTransactionService.num(finishedData.reservedQuantity);
          const fgHeld = InventoryTransactionService.num(finishedData.quarantinedQuantity) + InventoryTransactionService.num(finishedData.blockedQuantity);
          const fgNew = fgQuantity + producedQuantity;
          if (!allowNegativeStock && fgNew < 0) {
            throw new Error(
              `Stock quantity cannot be negative for product ${order.productId}. Current: ${finishedData.quantity}, delta: ${producedQuantity}`
            );
          }
          ctx.update(finishedRef, { quantity: fgNew, availableQuantity: fgNew - fgReserved - fgHeld });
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
          totalMaterialCost: (orderData.totalMaterialCost ?? 0) + totalMaterialCost,
          totalLaborCost: (orderData.totalLaborCost ?? 0) + totalLaborCost,
          totalOverheadCost: (orderData.totalOverheadCost ?? 0) + totalOverheadCost,
          totalProductionCost: (orderData.totalProductionCost ?? 0) + (totalMaterialCost + totalLaborCost + totalOverheadCost),
          unitCost: newProducedTotal > 0 ? ((orderData.totalProductionCost ?? 0) + (totalMaterialCost + totalLaborCost + totalOverheadCost)) / newProducedTotal : 0,
          productionVariance: (orderData.productionVariance ?? 0) + productionVariance,
          materialIssueEntryId: entryIdMap.materialIssueEntryId ?? orderData.materialIssueEntryId,
          laborEntryId: entryIdMap.laborEntryId ?? orderData.laborEntryId,
          overheadEntryId: entryIdMap.overheadEntryId ?? orderData.overheadEntryId,
          completionEntryId: entryIdMap.completionEntryId ?? orderData.completionEntryId,
          varianceEntryId: entryIdMap.varianceEntryId ?? orderData.varianceEntryId,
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
          ...(isFinal ? {
            completedBy: ctx.userId,
            completedAt: serverTimestamp(),
            endDate: serverTimestamp(),
          } : {}),
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });
        ctx.addAuditEntry(isFinal ? 'PRODUCTION_COMPLETED' : 'PRODUCTION_PARTIALLY_COMPLETED', COLLECTIONS.PRODUCTION_ORDERS, id, {
          orderNumber: orderData.orderNumber,
          producedQuantity,
          scrapQuantity: scrapQty,
          scrapReason: opts.scrapReason,
          reworkQuantity: reworkQty,
          cumulativeProduced: newProducedTotal,
        });

        // تشغيلة bookkeeping (WRITE phase): this completion's exact component
        // consumption (waste included — the same arithmetic as the stock
        // decrements above) is deducted from the lot's cumulative issued
        // weights. Written additively and never substituted into the stock
        // path: stock, WIP and the F1 entry above remain the single source of
        // consumption truth, while the lot tracks what remains of the machine
        // load. A member without an allocation row (legacy attach) advances
        // the lot without a component deduction.
        if (freshLot && lotRef) {
          const issuedNow = (freshLot.issuedQuantities ?? freshLot.plannedQuantities ?? [])
            .map((line) => ({ ...line }));
          const byProduct = new Map(issuedNow.map((line) => [line.productId, line]));
          for (const ci of consumptionItems) {
            const line = byProduct.get(ci.item.productId);
            if (line) line.quantity = Math.round((line.quantity - ci.requiredQty) * 1e6) / 1e6;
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

        const next = {
          items,
          totalCost,
          version: data.version?.trim() || fresh.version,
          ...(data.name !== undefined ? { name: data.name.trim() } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...(data.plantId !== undefined ? { plantId: data.plantId || undefined } : {}),
          effectiveFrom: data.effectiveFrom !== undefined
            ? (data.effectiveFrom ? Timestamp.fromDate(data.effectiveFrom) : null)
            : fresh.effectiveFrom,
          effectiveTo: data.effectiveTo !== undefined
            ? (data.effectiveTo ? Timestamp.fromDate(data.effectiveTo) : null)
            : fresh.effectiveTo,
          updatedAt: serverTimestamp(),
        };

        ctx.update(ref, next as unknown as Partial<unknown>);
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
        const claimRef = ctx.docRef(
          COLLECTIONS.BOM_ACTIVATION_CLAIMS,
          ProductionService.claimDocId(data.productId, (data.plantId ?? null) as string | null),
        );
        const claimSnap = await ctx.get(claimRef);
        const claimDoc = claimSnap.data() as BomActivationClaim | undefined;
        const claims: BomActivationClaimEntry[] = Array.isArray(claimDoc?.claims) ? claimDoc!.claims! : [];
        const remainingClaims = claims.filter((c) => c.bomId !== id);

        ctx.update(ref, { status: 'archived', updatedAt: serverTimestamp() });
        if (claims.length !== remainingClaims.length) {
          ctx.set(claimRef, {
            productId: data.productId,
            plantId: data.plantId ?? null,
            claims: remainingClaims,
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
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    // Short-close is the sanctioned closure for a consuming order: the material
    // it issued stays issued, the finished goods it received stay received, and
    // only the UNPRODUCED remainder is abandoned. What it must never do is close
    // an order whose cost is booked with no output at all — that is WIP stranded
    // with nothing to offset it, and it needs a manual reversal instead.
    if (ProductionService.hasStrandedWip(order)) {
      throw ProductionService.strandedWipError(order);
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as { status?: string; shortClosed?: boolean; producedQuantity?: number; totalProductionCost?: number; totalMaterialCost?: number; materialIssueEntryId?: string } | undefined;
        if (!data) throw new Error('Production order not found');
        if (data.status !== 'processing' && data.status !== 'partially_completed') {
          throw new Error('Only processing or partially completed orders can be short-closed');
        }
        if (data.shortClosed) throw new Error('Production order is already short-closed');
        if (ProductionService.hasStrandedWip(data)) {
          throw ProductionService.strandedWipError(data);
        }
        ctx.update(ref, {
          status: 'completed',
          shortClosed: true,
          shortCloseReason: reason.trim(),
          shortClosedBy: ctx.userId,
          endDate: serverTimestamp(),
          updatedAt: serverTimestamp(),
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
    const booked = (order.totalProductionCost ?? 0) > 0
      || (order.totalMaterialCost ?? 0) > 0
      || !!order.materialIssueEntryId;
    return booked && (order.producedQuantity ?? 0) <= 0;
  }

  private static strandedWipError(order: ConsumptionFootprint & { orderNumber?: string }): Error {
    return new Error(
      `Production order ${order.orderNumber ?? ''} has production cost booked with no finished output — its WIP would be stranded with nothing to offset it. Reverse the posted material-issue/absorption entries before closing the order.`,
    );
  }

  async cancelProductionOrder(id: string, reason?: string): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (order.status === 'completed' || order.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already cancelled order');
    }

    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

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

          ctx.update(ref, {
            status: 'cancelled',
            ...(reason !== undefined ? { cancelReason: reason } : {}),
            cancelledBy: ctx.userId,
            cancelledAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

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
               const share = memberShare.find((m) => m.productId === line.productId);
               return share
                 ? { ...line, quantity: line.quantity - share.quantity }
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
