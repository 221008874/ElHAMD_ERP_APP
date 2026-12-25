import { Permissions } from '../constants/permissions';
import { where, Timestamp, doc, updateDoc, serverTimestamp, collection } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, type TransactionContext } from './TransactionContext';
import { assertNotInFuture, assertOnOrAfter } from './dateCompatibility';
import { documentNumberService } from './DocumentNumberService';
import { COLLECTIONS } from '../constants/collections';
import { db } from '../lib/firebase';
import { notifyUsers } from './NotificationFanout';
import { resolveActorLabel } from './actorIdentity';
import type { Bom } from '../types/firebase/boms';
import type { ProductionOrder } from '../types/firebase/production_orders';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { MrpRun, MrpResult, MrpPlannedOrder, DemandForecast, MrpException } from '../types/firebase/mrp';
import { salesService } from './SalesService';
import { forecastService } from './ForecastService';
import { baseUnitOf, factorToBase } from './UomService';
import { productsService } from './ProductsService';
import type { Product } from '../types/firebase/products';
import type { PurchaseOrder } from '../types/firebase/purchase_orders';
import { settingsService } from './SettingsService';

const DEFAULT_LEAD_TIME_DAYS = 14;
const PLANNED_ORDER_PREFIX = 'MPO';
const PLANNED_ORDER_SEQUENCE = 'mrp_planned_order';
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Safety stop for the multi-level explosion, NOT a design ceiling: a legitimate
 * deep BOM is tens of events, while a cyclic one (or a pathological DAG) is
 * unbounded. Cycles are detected explicitly; this caps the exponential case.
 */
const MAX_DEMAND_EVENTS = 5000;

type DemandSource = 'production_order' | 'sales_order' | 'forecast';

/** Lot-sizing rule applied to a net requirement (APICS: lot-for-lot is the default). */
export type MrpLotSizingMode = 'lot_for_lot' | 'fixed_lot';

interface StockInfo {
  availableStock: number;
  reservedStock: number;
  /** Σ minimumStockLevel of the scoped stock levels (0 when none is set). */
  safetyStock: number;
}

/** A dated supply of a product, in its stock unit. */
interface Receipt {
  date: number;
  quantity: number;
  source: 'purchase_order' | 'production_order' | 'previous_planned_order';
}

interface ComponentDemand {
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  unitCost: number;
  wastePercentage: number;
  grossRequirement: number;
  sourceOrders: Array<{
    productionOrderId: string;
    orderNumber: string;
    bomId: string;
    quantity: number;
    demandSource: DemandSource;
  }>;
}

export interface MrpRunOptions {
  /** Effective-date / plant context for BOM resolution (defaults: now, global). */
  asOfDate?: Date;
  plantId?: string;
  /**
   * Optional warehouse scope: when set, component availability is summed
   * from that warehouse's stock levels only, and the scope is stamped on
   * the run, its results, and its planned orders. Absent = global run
   * across all warehouses (previous behavior, unchanged).
   */
  warehouseId?: string;
  /** Display-name snapshot for the scope (stored as-is on run + rows). */
  warehouseName?: string;
  /** Planning lead time in days, used to offset releases (default 14). */
  leadTimeDays?: number;
  /** Lot-sizing rule (default lot-for-lot). */
  lotSizing?: MrpLotSizingMode;
  /** Lot size when `lotSizing` is `fixed_lot`. */
  fixedLotSize?: number;
  /** Floor applied to every planned quantity. */
  minimumOrderQuantity?: number;
  /** Round every planned quantity up to this multiple (pack size). */
  orderMultiple?: number;
  /**
   * Source of scheduled receipts (open purchase orders). Absent = none are
   * netted, preserving the behavior of callers that do not provide it.
   */
  purchaseOrders?: {
    getPurchaseOrdersByStatus: (status: string) => Promise<PurchaseOrder[]>;
  };
  /** Include configured forecasts (default true). */
  includeForecasts?: boolean;
  /** Consume forecasts by confirmed sales demand (default true). */
  consumeForecasts?: boolean;
}

export class MrpService {
  readonly runs: BaseService<MrpRun>;
  readonly results: BaseService<MrpResult>;
  readonly plannedOrders: BaseService<MrpPlannedOrder>;

  constructor() {
    this.runs = new BaseService<MrpRun>(COLLECTIONS.MRP_RUNS);
    this.results = new BaseService<MrpResult>(COLLECTIONS.MRP_RESULTS);
    this.plannedOrders = new BaseService<MrpPlannedOrder>(COLLECTIONS.MRP_PLANNED_ORDERS);
  }

  async runMrp(productionService: {
    getOrdersByStatus: (s: string) => Promise<ProductionOrder[]>;
    getBomsByProduct: (p: string) => Promise<Bom[]>;
    getEffectiveBom?: (productId: string, plantId?: string | null, asOf?: Date) => Promise<Bom | null>;
  }, inventoryService: {
    getStockLevelsByProduct: (p: string) => Promise<StockLevel[]>;
  }, opts: MrpRunOptions = {}): Promise<MrpRun> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const runNumber = await documentNumberService.next('MRP');
    const asOfDate = opts.asOfDate ?? new Date();
    const plantId = opts.plantId;
    const scopeWarehouseId = opts.warehouseId;
    const scopeWarehouseName = opts.warehouseName;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const leadTimeDays =
      typeof opts.leadTimeDays === 'number' && Number.isFinite(opts.leadTimeDays) && opts.leadTimeDays > 0
        ? Math.floor(opts.leadTimeDays)
        : DEFAULT_LEAD_TIME_DAYS;
    const lotSizing: MrpLotSizingMode = opts.lotSizing === 'fixed_lot' ? 'fixed_lot' : 'lot_for_lot';
    const fixedLotSize =
      typeof opts.fixedLotSize === 'number' && Number.isFinite(opts.fixedLotSize) && opts.fixedLotSize > 0
        ? opts.fixedLotSize
        : 0;
    const minimumOrderQuantity =
      typeof opts.minimumOrderQuantity === 'number' && Number.isFinite(opts.minimumOrderQuantity) && opts.minimumOrderQuantity > 0
        ? opts.minimumOrderQuantity
        : 0;
    const orderMultiple =
      typeof opts.orderMultiple === 'number' && Number.isFinite(opts.orderMultiple) && opts.orderMultiple > 0
        ? opts.orderMultiple
        : 0;
    const includeForecasts = opts.includeForecasts !== false;
    const consumeForecasts = opts.consumeForecasts !== false;

    /**
     * Lot sizing (APICS): the rule turns a net requirement into an order
     * quantity, then the item's floor and pack multiple adjust it. Lot-for-lot
     * orders exactly the net; a fixed lot covers it in whole lots.
     */
    const sizeLot = (net: number): number => {
      let quantity = lotSizing === 'fixed_lot' && fixedLotSize > 0
        ? Math.ceil(net / fixedLotSize) * fixedLotSize
        : net;
      if (minimumOrderQuantity > 0) quantity = Math.max(quantity, minimumOrderQuantity);
      if (orderMultiple > 0) quantity = Math.ceil(quantity / orderMultiple) * orderMultiple;
      return Math.round(quantity * 1000) / 1000;
    };

    // 1. Create the run record (status: running)
    const runRef = doc(collection(db, COLLECTIONS.MRP_RUNS));
    const runId = runRef.id;

    const runData: MrpRun = {
      id: runId,
      runNumber,
      startedAt: Timestamp.now(),
      status: 'running',
      productionOrdersProcessed: 0,
      salesOrdersProcessed: 0,
      forecastsProcessed: 0,
      componentsAnalyzed: 0,
      plannedOrdersGenerated: 0,
      shortagesFound: 0,
      lowStockItems: 0,
      // Scoped runs stamp the scope; unscoped runs omit the fields entirely
      // (Firestore rejects undefined, old readers treat absent as global).
      ...(scopeWarehouseId ? { warehouseId: scopeWarehouseId } : {}),
      ...(scopeWarehouseId && scopeWarehouseName ? { warehouseName: scopeWarehouseName } : {}),
      summary: {
        totalGrossRequirements: 0,
        totalNetRequirements: 0,
        totalPlannedOrderReleases: 0,
        totalShortageCost: 0,
      },
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    await this.runs.createWithId(runId, runData as Partial<MrpRun> & Record<string, unknown>);

    try {
      // 2. Collect demand from all sources: open production orders,
      // confirmed sales orders (approved/partially_delivered), and active
      // configured forecasts. Finished-good quantities explode through the
      // EFFECTIVE BOM (product + plant + date) — never the first active BOM.
      //
      // M5: an approved order is a committed build, not a maybe, and a
      // partially completed one still owes its remainder. Both were excluded
      // before, so the single most reliable demand signal in the plant was
      // invisible to MRP. Each order contributes only its OUTSTANDING quantity
      // (quantity − producedQuantity) — re-requesting what a previous
      // completion already consumed doubled the plan for partial orders.
      // These seven reads are ALL load-bearing, so NONE of them may be
      // swallowed. The three sales/forecast reads used to be
      // `.catch(() => [])`, which let a transient failure produce a plan that
      // silently omitted ALL customer and forecast demand, then reported
      // `salesOrdersProcessed: 0` / `forecastsProcessed: 0` — indistinguishable
      // from a genuine zero, and recorded as a SUCCESSFUL run. A planner
      // releasing that plan stocks out. They now fail the run exactly like the
      // four production-order reads, which lands in the `catch` below that
      // marks the run `failed` and rethrows.
      const [pendingOrders, approvedOrders, processingOrders, partialOrders, approvedSales, partialSales, forecasts] = await Promise.all([
        productionService.getOrdersByStatus('pending'),
        productionService.getOrdersByStatus('approved'),
        productionService.getOrdersByStatus('processing'),
        productionService.getOrdersByStatus('partially_completed'),
        salesService.getOrdersByStatus('approved'),
        salesService.getOrdersByStatus('partially_delivered'),
        forecastService.listActive(),
      ]);
      const openOrders = [...pendingOrders, ...approvedOrders, ...processingOrders, ...partialOrders];
      const confirmedSales = [...approvedSales, ...partialSales];

      /**
       * Effective BOM per product, resolved ONCE.
       *
       * The explosion asks the same question repeatedly (every demand event
       * checks whether its component is manufactured, and every parent/forecast
       * line resolves its own BOM), so an uncached lookup was one Firestore read
       * per event. A run with 200 events read the same BOM 200 times.
       */
      const bomCache = new Map<string, Bom | null>();
      const resolveBomUncached = async (productId: string): Promise<Bom | null> => {
        if (productionService.getEffectiveBom) {
          return productionService.getEffectiveBom(productId, plantId ?? null, asOfDate);
        }
        const boms = await productionService.getBomsByProduct(productId);
        return boms.find((b) => b.status === 'active') ?? boms[0] ?? null;
      };
      const resolveBom = async (productId: string): Promise<Bom | null> => {
        const cached = bomCache.get(productId);
        if (cached !== undefined) return cached;
        const resolved = await resolveBomUncached(productId);
        bomCache.set(productId, resolved);
        return resolved;
      };

      // 3. Explode BOMs into component demand.
      //
      // The explosion is MULTI-LEVEL: a component that is itself manufactured
      // (it has an effective BOM) is not simply purchased. Its net requirement
      // becomes a planned order AND dependent demand for its own components,
      // which are netted one level down. The previous single-level run planned
      // the sub-assembly but never its ingredients.
      //
      // Demand is a QUEUE of events, not one fixed pass, so a component demanded
      // through two parents (a diamond) is handled without double-netting stock:
      // each product's available stock is consumed as its demand arrives, which
      // makes the total netted quantity independent of the order events happen
      // to be processed in.
      //
      // A BOM CYCLE (A contains B contains A) would explode forever, so every
      // event carries its ancestry and re-entering it is a hard error.
      const componentDemandMap = new Map<string, ComponentDemand>();

      interface DemandEvent {
        productId: string;
        /** Required quantity, in the component's STOCK unit. */
        quantity: number;
        /** When the quantity is needed (epoch ms) — drives time-phased netting. */
        needDate: number;
        origin: { productionOrderId: string; orderNumber: string; demandSource: DemandSource };
        /** The product chain that produced this event, for cycle detection. */
        ancestry: string[];
      }
      const demandQueue: DemandEvent[] = [];

      /**
       * Insert keeping the queue ordered by need date (earliest first).
       *
       * MRP is a time-phased record: netting a later demand before an earlier
       * one would let a receipt cover the wrong period. Same-date events keep
       * insertion order (stable), so pegging stays deterministic.
       */
      const pushDemand = (event: DemandEvent): void => {
        const index = demandQueue.findIndex((queued) => queued.needDate > event.needDate);
        if (index === -1) demandQueue.push(event);
        else demandQueue.splice(index, 0, event);
      };

      /** Timestamp | Date | undefined → epoch ms, or null when absent. */
      const dateMs = (value: unknown): number | null => {
        if (!value) return null;
        if (value instanceof Date) return value.getTime();
        const candidate = value as { toDate?: () => Date; seconds?: number };
        if (typeof candidate.toDate === 'function') return candidate.toDate().getTime();
        if (typeof candidate.seconds === 'number') return candidate.seconds * 1000;
        return null;
      };

      /** Product masters, read once per product. */
      const productCache = new Map<string, Product | null>();
      const loadProduct = async (productId: string, productName: string): Promise<Product> => {
        if (!productCache.has(productId)) {
          productCache.set(productId, await productsService.getById(productId));
        }
        const product = productCache.get(productId) ?? null;
        if (!product) {
          throw new Error(
            `MRP run: BOM component ${productName} (${productId}) has no product master record, so its stock unit is unknown — the run was aborted rather than netting demand against stock of an unknown unit.`,
          );
        }
        return product;
      };

      /**
       * Add one BOM's lines for `finishedQty` to the aggregate and the queue.
       *
       * Every line is converted to the component's STOCK unit HERE, per line,
       * rather than once per aggregated product: two BOMs may demand the same
       * component in different recipe units (grams in one, kg in another), and
       * converting the sum with the first line's factor mixed the units.
       */
      const explode = async (
        bom: Bom,
        finishedQty: number,
        origin: { productionOrderId: string; orderNumber: string; demandSource: DemandSource },
        ancestry: string[],
        needDate: number,
      ): Promise<void> => {
        for (const bomItem of bom.items) {
          if (ancestry.includes(bomItem.productId)) {
            throw new Error(
              `MRP run: BOM cycle detected (${[...ancestry, bomItem.productId].join(' → ')}). The run was aborted rather than exploding forever.`,
            );
          }
          const product = await loadProduct(bomItem.productId, bomItem.productName);
          let factor: number;
          try {
            factor = factorToBase(product, bomItem.unit ?? '');
          } catch {
            throw new Error(
              `MRP run: BOM component ${bomItem.productName} (${bomItem.productId}) is demanded in unit '${bomItem.unit}' but the product is stocked in unit '${product.unit}' and no UOM conversion is declared on the product master — add a conversion for '${bomItem.unit}' on the component's product and re-run.`,
            );
          }
          const wasteMultiplier = 1 + ((bomItem.wastePercentage ?? 0) / 100);
          const quantity = finishedQty * bomItem.quantity * wasteMultiplier * factor;

          const existing = componentDemandMap.get(bomItem.productId);
          if (existing) {
            existing.grossRequirement += quantity;
            existing.sourceOrders.push({
              productionOrderId: origin.productionOrderId,
              orderNumber: origin.orderNumber,
              bomId: bom.id,
              quantity: finishedQty,
              demandSource: origin.demandSource,
            });
          } else {
            componentDemandMap.set(bomItem.productId, {
              productId: bomItem.productId,
              productCode: bomItem.productCode,
              productName: bomItem.productName,
              unit: baseUnitOf(product),
              // Cost per STOCK unit: the BOM carries a cost per recipe unit.
              unitCost: bomItem.unitCost / factor,
              wastePercentage: bomItem.wastePercentage ?? 0,
              grossRequirement: quantity,
              sourceOrders: [
                {
                  productionOrderId: origin.productionOrderId,
                  orderNumber: origin.orderNumber,
                  bomId: bom.id,
                  quantity: finishedQty,
                  demandSource: origin.demandSource,
                },
              ],
            });
          }
          pushDemand({ productId: bomItem.productId, quantity, origin, ancestry, needDate });
        }
      };

      /**
       * Dated supplies already in the system, in the product's stock unit.
       *
       * Standard MRP nets gross requirements against SCHEDULED RECEIPTS, not
       * just on-hand stock: an open purchase order or a released production
       * order arrives whether or not this plan wants it. Ignoring them
       * re-ordered everything that was already on its way.
       */
      const scheduledReceipts = new Map<string, Receipt[]>();
      const pushReceipt = (productId: string, receipt: Receipt): void => {
        const list = scheduledReceipts.get(productId);
        if (list) list.push(receipt);
        else scheduledReceipts.set(productId, [receipt]);
      };

      for (const order of openOrders) {
        // M5: an order that is already produced in full has no remaining
        // component demand — its materials were issued by the completion.
        const remaining = (order.quantity ?? 0) - (order.producedQuantity ?? 0);
        if (remaining <= 0) continue;
        // Components are needed when the order is issued (production start);
        // the end date and today are fallbacks for orders without dates.
        const needDate = dateMs(order.startDate) ?? dateMs(order.endDate) ?? now.getTime();
        // The SAME order is a scheduled receipt of its own product: it will
        // put `remaining` units into stock when it completes.
        pushReceipt(order.productId, {
          date: dateMs(order.endDate) ?? needDate,
          quantity: remaining,
          source: 'production_order',
        });
        const bom = await resolveBom(order.productId);
        if (!bom) continue;
        await explode(bom, remaining, {
          productionOrderId: order.id,
          orderNumber: order.orderNumber,
          demandSource: 'production_order',
        }, [order.productId], needDate);
      }

      /**
       * Confirmed sales consume their product's forecast (forecast
       * consumption, APICS): adding both would plan the same customer twice.
       * Only the OUTSTANDING quantity of each line consumes a forecast.
       */
      const soldLeft = new Map<string, number>();
      for (const so of confirmedSales) {
        const orderedByProduct = new Map<string, number>();
        for (const line of so.items ?? []) {
          orderedByProduct.set(line.productId, (orderedByProduct.get(line.productId) ?? 0) + line.quantity);
        }
        for (const [productId, ordered] of orderedByProduct) {
          const outstanding = ordered - (so.deliveredByProduct?.[productId] ?? 0);
          if (outstanding <= 0) continue;
          soldLeft.set(productId, (soldLeft.get(productId) ?? 0) + outstanding);
          const needDate = dateMs(so.deliveryDate) ?? now.getTime();
          const bom = await resolveBom(productId);
          if (!bom) continue;
          await explode(bom, outstanding, {
            productionOrderId: so.id,
            orderNumber: so.soNumber,
            demandSource: 'sales_order',
          }, [productId], needDate);
        }
      }

      if (includeForecasts) {
        for (const forecast of forecasts as DemandForecast[]) {
          let quantity = forecast.quantity;
          if (consumeForecasts) {
            const left = soldLeft.get(forecast.productId) ?? 0;
            const consumed = Math.min(quantity, left);
            soldLeft.set(forecast.productId, left - consumed);
            quantity -= consumed;
          }
          // Fully consumed by real orders: nothing left to plan.
          if (quantity <= 0) continue;
          const needDate = dateMs(forecast.requiredByDate) ?? now.getTime();
          const bom = await resolveBom(forecast.productId);
          if (!bom) continue;
          await explode(bom, quantity, {
            productionOrderId: forecast.id,
            orderNumber: `FCST-${forecast.id.slice(0, 8)}`,
            demandSource: 'forecast',
          }, [forecast.productId], needDate);
        }
      }

      // Open purchase orders are scheduled receipts, in the product's stock unit.
      if (opts.purchaseOrders) {
        const [sent, partial] = await Promise.all([
          opts.purchaseOrders.getPurchaseOrdersByStatus('sent'),
          opts.purchaseOrders.getPurchaseOrdersByStatus('partially_received'),
        ]);
        for (const po of [...sent, ...partial]) {
          // A warehouse-scoped run counts receipts headed to that warehouse;
          // a PO with no warehouse is included because it may be for it.
          if (scopeWarehouseId && po.warehouseId && po.warehouseId !== scopeWarehouseId) continue;
          const receiptDate = dateMs(po.expectedDelivery) ?? now.getTime();
          const receivedLeft = new Map(Object.entries(po.receivedByProduct ?? {}));
          for (const line of po.items ?? []) {
            const received = Math.min(line.quantity, receivedLeft.get(line.productId) ?? 0);
            receivedLeft.set(line.productId, (receivedLeft.get(line.productId) ?? 0) - received);
            const outstanding = line.quantity - received;
            if (outstanding <= 0) continue;
            const product = await loadProduct(line.productId, line.productName ?? line.productId);
            let factor: number;
            try {
              factor = factorToBase(product, line.unit ?? '');
            } catch {
              throw new Error(
                `MRP run: open purchase order ${po.poNumber ?? po.id} carries ${line.productName ?? line.productId} in unit '${line.unit}' with no conversion to the stock unit '${product.unit}' — add a UOM conversion on the product and re-run.`,
              );
            }
            pushReceipt(line.productId, {
              date: receiptDate,
              quantity: outstanding * factor,
              source: 'purchase_order',
            });
          }
        }
      }

      // 3b. Net the queue, exploding manufactured components one level further.
      //
      // Stock is read lazily, once per product: the component set is no longer
      // known up front (each explosion can add products), and a demand event
      // consumes from the remaining stock so a component demanded twice cannot
      // spend the same units twice.
      const stockMap = new Map<string, StockInfo>();
      const readStock = async (productId: string): Promise<StockInfo> => {
        const cached = stockMap.get(productId);
        if (cached) return cached;
        const levels = await inventoryService.getStockLevelsByProduct(productId);
        // Scoped run: net against this warehouse's levels only. Unscoped:
        // sum across all warehouses (previous behavior, unchanged).
        const scopedLevels = scopeWarehouseId
          ? levels.filter((l) => l.warehouseId === scopeWarehouseId)
          : levels;
        const info: StockInfo = {
          availableStock: scopedLevels.reduce((sum, l) => sum + l.availableQuantity, 0),
          reservedStock: scopedLevels.reduce((sum, l) => sum + l.reservedQuantity, 0),
          // The item's minimum is the safety stock MRP plans around: stock is
          // not "available" to promise if dropping below it would breach policy.
          safetyStock: scopedLevels.reduce((sum, l) => sum + (l.minimumStockLevel ?? 0), 0),
        };
        stockMap.set(productId, info);
        return info;
      };

      /**
       * Commitments already made by earlier MRP runs.
       *
       * A planned order that is still pending (or approved and not yet
       * converted) is a decision already taken for that component. Netting
       * only against stock re-planned the same shortage on every run, so the
       * buyer saw duplicated demand and the shortage cost was overstated.
       *
       * It is fed in as a dated RECEIPT, not a lump sum: a commitment due
       * after the demand it is supposed to cover does not cover it, and that
       * gap is exactly the expedite message the planner needs.
       *
       * A scoped run only counts planned orders of the same warehouse scope;
       * an unscoped run nets everything, consistent with its global stock.
       */
      const [pendingPlanned, approvedPlanned] = await Promise.all([
        this.plannedOrders.query({ constraints: [where('status', '==', 'pending')], limitCount: 500 }),
        this.plannedOrders.query({ constraints: [where('status', '==', 'approved')], limitCount: 500 }),
      ]);
      for (const planned of [...pendingPlanned, ...approvedPlanned] as MrpPlannedOrder[]) {
        if (scopeWarehouseId && planned.warehouseId && planned.warehouseId !== scopeWarehouseId) continue;
        pushReceipt(planned.productId, {
          date: dateMs(planned.requiredByDate) ?? now.getTime(),
          quantity: planned.quantity ?? 0,
          source: 'previous_planned_order',
        });
      }

      /**
       * One item's projected-available record while its demand events are netted.
       *
       * `receipts` are consumed in date order as each event's need date arrives.
       * The running `projected` balance is the APICS record: it already carries
       * any surplus from a planned receipt, so a planned order is never added
       * twice.
       */
      interface ItemPlanState {
        projected: number;
        receipts: Receipt[];
        safetyStock: number;
        scheduledUsed: number;
        lateReceipt: boolean;
        earliestNeedDate: number | null;
        plannedQuantity: number;
      }
      const planStates = new Map<string, ItemPlanState>();
      const planState = async (productId: string): Promise<ItemPlanState> => {
        const cached = planStates.get(productId);
        if (cached) return cached;
        const stock = await readStock(productId);
        const state: ItemPlanState = {
          projected: stock.availableStock,
          receipts: [...(scheduledReceipts.get(productId) ?? [])].sort((a, b) => a.date - b.date),
          safetyStock: stock.safetyStock,
          scheduledUsed: 0,
          lateReceipt: false,
          earliestNeedDate: null,
          plannedQuantity: 0,
        };
        planStates.set(productId, state);
        return state;
      };

      /** Net requirement accumulated per product across all its demand events. */
      const netByProduct = new Map<string, number>();
      let eventsProcessed = 0;
      while (demandQueue.length > 0) {
        eventsProcessed += 1;
        if (eventsProcessed > MAX_DEMAND_EVENTS) {
          throw new Error(
            `MRP run: more than ${MAX_DEMAND_EVENTS} demand events were produced. The BOM structure is too deep or too wide to explode safely — check it for a cycle.`,
          );
        }
        const event = demandQueue.shift()!;
        const state = await planState(event.productId);
        if (state.earliestNeedDate === null) state.earliestNeedDate = event.needDate;

        // Receipts dated on or before this need arrive before it is consumed.
        while (state.receipts.length > 0 && state.receipts[0]!.date <= event.needDate) {
          const receipt = state.receipts.shift()!;
          state.projected += receipt.quantity;
          state.scheduledUsed += receipt.quantity;
        }

        state.projected -= event.quantity;
        if (state.projected >= state.safetyStock) continue;

        const net = Math.round((state.safetyStock - state.projected) * 1000) / 1000;
        if (net <= 0) continue;
        // A receipt exists for this item but dated after this need: it covers
        // a later period, so it cannot prevent this shortage. Expedite signal.
        if (state.receipts.length > 0) state.lateReceipt = true;

        const plannedQuantity = sizeLot(net);
        // The receipt lands in the same period as this need, so it is folded
        // into the running balance immediately (APICS: PAB_t includes PORc_t).
        state.projected += plannedQuantity;
        state.plannedQuantity += plannedQuantity;

        netByProduct.set(event.productId, (netByProduct.get(event.productId) ?? 0) + net);

        // Dependent demand: only a MANUFACTURED component (one with an
        // effective BOM) explodes further. A purchased one stops here.
        //
        // The BOM must belong to the component: a mismatched document would
        // explode a different product's recipe into this one's demand (and is
        // what a cyclic lookup looks like).
        const subBom = await resolveBom(event.productId);
        if (!subBom || subBom.productId !== event.productId) continue;
        // The sub-assembly must be ready when ITS parent needs it, so its
        // components are needed one lead time earlier than this event.
        const childNeedDate = event.needDate - leadTimeDays * DAY_MS;
        await explode(subBom, plannedQuantity, event.origin, [...event.ancestry, event.productId], childNeedDate);
      }

      // 5. Calculate net requirements and generate results + planned orders
      const mrpResults: MrpResult[] = [];
      const plannedOrderMap = new Map<string, MrpPlannedOrder>();
      // Cross-unit totals are meaningless: you cannot add pieces to kg.
      // Track per-base-unit totals and only report a single sum when all
      // demands share one base unit.
      const totalsByUnit = new Map<string, { gross: number; net: number }>();
      let totalShortageCost = 0;
      let shortagesFound = 0;
      let lowStockItems = 0;
      let exceptionsFound = 0;

      const plannedOrderNumbers: string[] = [];
      const plannedProductIds = new Set(
        [...netByProduct.entries()].filter(([, quantity]) => quantity > 0).map(([productId]) => productId),
      );
      if (plannedProductIds.size > 0) {
        const issued = await Promise.all(
          Array.from({ length: plannedProductIds.size }, () =>
            documentNumberService.next(PLANNED_ORDER_PREFIX, PLANNED_ORDER_SEQUENCE),
          ),
        );
        plannedOrderNumbers.push(...issued.sort());
      }

      for (const [productId, demand] of componentDemandMap) {
        const stock = stockMap.get(productId) ?? { availableStock: 0, reservedStock: 0, safetyStock: 0 };
        // availableStock already excludes reserved/quarantined/blocked units
        // (stock-level invariant), so netting adds nothing back.
        const state = planStates.get(productId);
        const netReq = netByProduct.get(productId) ?? 0;
        const demandSources = [...new Set(demand.sourceOrders.map((s) => s.demandSource))];
        const suggestedQty = state?.plannedQuantity ?? 0;
        // The earliest need date drives the order date: buying everything by
        // the first requirement is early for later ones, never late.
        const needDateMs = state?.earliestNeedDate ?? now.getTime();
        const orderDueDate = Timestamp.fromDate(new Date(needDateMs));
        const orderReleaseDate = Timestamp.fromDate(new Date(needDateMs - leadTimeDays * DAY_MS));
        const exceptions: MrpException[] = [];
        if (netReq > 0) exceptions.push('shortage');
        if (netReq > 0 && needDateMs - leadTimeDays * DAY_MS < today.getTime()) exceptions.push('past_due');
        if (stock.availableStock < stock.safetyStock) exceptions.push('below_safety_stock');
        if (state?.lateReceipt) exceptions.push('late_receipt');

        // The BOM snapshot is MRP's cost source BY DESIGN (documented in
        // docs/business-logic.md: `shortageCost = netReq × unitCost`) and is not
        // re-sourced from `Product.costPrice` here — changing that would be a
        // costing-model change, not a bug fix.
        //
        // What IS a defect is an unpriced line propagating: `unitCost` was copied
        // verbatim off the BOM item, so a missing cost made this NaN, which then
        // poisoned `totalShortageCost`, the planned order's `totalCost` and the
        // `unitPrice` of any purchase requisition generated from it — with no
        // guard anywhere on this path. `MaterialCostingService:85` refuses the
        // same state rather than computing with it.
        //
        // Zero remains a legal value (a free component): only a MISSING or
        // non-finite cost is refused.
        if (typeof demand.unitCost !== 'number' || !Number.isFinite(demand.unitCost) || demand.unitCost < 0) {
          throw new Error(
            `BOM component ${demand.productName} (${demand.productId}) has no usable unit cost `
            + `(resolved: ${String(demand.unitCost)}). Shortage cost cannot be estimated — set the component `
            + 'cost in the BOM. No MRP result was saved.',
          );
        }
        const shortageCost = netReq * demand.unitCost;

        const resultId = doc(collection(db, COLLECTIONS.MRP_RESULTS)).id;
        const firstSourceOrder = demand.sourceOrders[0];
        mrpResults.push({
          id: resultId,
          mrpRunId: runId,
          productionOrderId: firstSourceOrder?.productionOrderId ?? '',
          orderNumber: firstSourceOrder?.orderNumber ?? '',
          bomId: firstSourceOrder?.bomId ?? '',
          productId,
          productCode: demand.productCode,
          productName: demand.productName,
          grossRequirement: Math.round(demand.grossRequirement * 1000) / 1000,
          availableStock: stock.availableStock,
          reservedStock: stock.reservedStock,
          safetyStock: stock.safetyStock,
          scheduledReceipts: Math.round((state?.scheduledUsed ?? 0) * 1000) / 1000,
          projectedBalance: Math.round((state?.projected ?? stock.availableStock) * 1000) / 1000,
          netRequirement: Math.round(netReq * 1000) / 1000,
          unit: demand.unit,
          unitCost: demand.unitCost,
          shortageCost: Math.round(shortageCost * 100) / 100,
          suggestedOrderQuantity: suggestedQty,
          leadTimeDays,
          needDate: Timestamp.fromDate(new Date(needDateMs)),
          orderDueDate,
          orderReleaseDate,
          exceptions,
          disposition: netReq > 0 ? 'planned' : 'fulfilled',
          demandSources,
          ...(scopeWarehouseId ? { warehouseId: scopeWarehouseId } : {}),
          ...(scopeWarehouseId && scopeWarehouseName ? { warehouseName: scopeWarehouseName } : {}),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });

        const unitTotals = totalsByUnit.get(demand.unit) ?? { gross: 0, net: 0 };
        unitTotals.gross += demand.grossRequirement;
        unitTotals.net += netReq;
        totalsByUnit.set(demand.unit, unitTotals);
        totalShortageCost += shortageCost;
        if (exceptions.length > 0) exceptionsFound++;

        if (netReq > 0) {
          shortagesFound++;

          const plannedOrderNumber = plannedOrderNumbers.shift();
          if (!plannedOrderNumber) {
            throw new Error('Planned-order number allocation ran short; the MRP run cannot number every shortage');
          }
          const poId = doc(collection(db, COLLECTIONS.MRP_PLANNED_ORDERS)).id;
          // Make or buy: a component that is itself manufactured (it has an
          // effective BOM) must not be turned into a purchase requisition.
          const plannedBom = await resolveBom(productId);
          plannedOrderMap.set(productId, {
            id: poId,
            mrpRunId: runId,
            orderNumber: plannedOrderNumber,
            productId,
            productCode: demand.productCode,
            productName: demand.productName,
            quantity: suggestedQty,
            unit: demand.unit,
            unitCost: demand.unitCost,
            totalCost: suggestedQty * demand.unitCost,
            leadTimeDays,
            requiredByDate: orderDueDate,
            suggestedOrderDate: orderReleaseDate,
            status: 'pending',
            orderType: plannedBom && plannedBom.productId === productId ? 'manufacturing' : 'purchase',
            exceptions,
            sourceOrderIds: [...new Set(demand.sourceOrders.map((s) => s.productionOrderId))],
            demandSources: [...new Set(demand.sourceOrders.map((s) => s.demandSource))],
            ...(scopeWarehouseId ? { warehouseId: scopeWarehouseId } : {}),
            ...(scopeWarehouseId && scopeWarehouseName ? { warehouseName: scopeWarehouseName } : {}),
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
          });
        }

        if (stock.availableStock <= 0 || stock.availableStock < stock.safetyStock) {
          lowStockItems++;
        }
      }

      // 6. Batch write results and planned orders
      await runBusinessTransaction({
        operation: async (ctx) => {
          for (const result of mrpResults) {
            const ref = ctx.docRef(COLLECTIONS.MRP_RESULTS, result.id);
            ctx.set(ref, result);
          }

          for (const [, plannedOrder] of plannedOrderMap) {
            const ref = ctx.docRef(COLLECTIONS.MRP_PLANNED_ORDERS, plannedOrder.id);
            ctx.set(ref, plannedOrder);
          }

          const runDocRef = ctx.docRef(COLLECTIONS.MRP_RUNS, runId);
          const runSnap = await ctx.get(runDocRef);
          const runData = runSnap.data() as { startedAt?: { toDate(): Date } } | undefined;

          const completedAt = Timestamp.now();
          assertNotInFuture(completedAt, 'Completion date');
          if (runData?.startedAt) {
            assertOnOrAfter(completedAt, runData.startedAt, 'Completion date', 'Run start date');
          }

          ctx.update(runDocRef, {
            completedAt,
            status: 'completed',
            productionOrdersProcessed: openOrders.length,
            salesOrdersProcessed: confirmedSales.length,
            forecastsProcessed: includeForecasts ? forecasts.length : 0,
            componentsAnalyzed: componentDemandMap.size,
            plannedOrdersGenerated: plannedOrderMap.size,
            shortagesFound,
            lowStockItems,
            exceptionsFound,
            planningOptions: {
              leadTimeDays,
              lotSizing,
              ...(fixedLotSize > 0 ? { fixedLotSize } : {}),
              ...(minimumOrderQuantity > 0 ? { minimumOrderQuantity } : {}),
              ...(orderMultiple > 0 ? { orderMultiple } : {}),
              scheduledReceipts: Boolean(opts.purchaseOrders),
              forecastConsumed: includeForecasts && consumeForecasts,
            },
            summary: {
              totalGrossRequirements: (() => {
                const units = [...totalsByUnit.keys()];
                return units.length === 1
                  ? Math.round(totalsByUnit.get(units[0])!.gross * 1000) / 1000
                  : 0;
              })(),
              totalNetRequirements: (() => {
                const units = [...totalsByUnit.keys()];
                return units.length === 1
                  ? Math.round(totalsByUnit.get(units[0])!.net * 1000) / 1000
                  : 0;
              })(),
              totalPlannedOrderReleases: plannedOrderMap.size,
              totalShortageCost: Math.round(totalShortageCost * 100) / 100,
            },
            updatedAt: serverTimestamp(),
          });

          return { resultCount: mrpResults.length, plannedOrderCount: plannedOrderMap.size };
        },
        audit: {
          action: 'mrp_run',
          resource: COLLECTIONS.MRP_RUNS,
          resourceId: () => runId,
          metadata: {
            runNumber,
            productionOrdersProcessed: openOrders.length,
            salesOrdersProcessed: confirmedSales.length,
            forecastsProcessed: includeForecasts ? forecasts.length : 0,
            componentsAnalyzed: componentDemandMap.size,
            plannedOrdersGenerated: plannedOrderMap.size,
            shortagesFound,
            exceptionsFound,
            ...(scopeWarehouseId ? { warehouseId: scopeWarehouseId } : {}),
          },
        },
      });

      return (await this.runs.getById(runId))!;
    } catch (error) {
      try {
        await updateDoc(doc(db, COLLECTIONS.MRP_RUNS, runId), {
          status: 'failed',
          completedAt: Timestamp.now(),
          errorMessage: error instanceof Error ? error.message : 'Unknown error',
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Best effort
      }
      throw error;
    }
  }

  async getRuns() {
    return this.runs.query({
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: 50,
    });
  }

  async getRunById(id: string) {
    return this.runs.getById(id);
  }

  async getResultsByRun(mrpRunId: string) {
    return this.results.query({
      constraints: [where('mrpRunId', '==', mrpRunId)],
      orderByField: 'shortageCost',
      orderDirection: 'desc',
    });
  }

  async getPlannedOrdersByRun(mrpRunId: string) {
    return this.plannedOrders.query({
      constraints: [where('mrpRunId', '==', mrpRunId)],
      orderByField: 'totalCost',
      orderDirection: 'desc',
    });
  }

  async getPendingPlannedOrders() {
    return this.plannedOrders.query({
      constraints: [where('status', '==', 'pending')],
      orderByField: 'requiredByDate',
      orderDirection: 'asc',
    });
  }

  /**
   * M6: a planned order is read INSIDE the transaction and its status
   * re-checked there, so a second click (or a cancel that landed first) can
   * never re-approve a cancelled/converted order. Approving is a
   * release-for-purchase commitment, so the person who ran the plan (the
   * demand's author) cannot approve it — separation of duties, matching
   * `ProductionService.approveProductionOrder`.
   */
  async approvePlannedOrder(id: string) {
    const authCtx = await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);
    const result = await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MRP_PLANNED_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as { status?: string; createdBy?: string; orderNumber?: string; orderType?: string } | undefined;
        if (!data) throw new Error('Planned order not found');
        if (data.status !== 'pending') {
          throw new Error(`Only pending planned orders can be approved (this one is ${data.status})`);
        }
        const author = data.createdBy;
        if (author && author === authCtx.userId) {
          throw new Error('Cannot approve a planned order generated by your own MRP run');
        }
        ctx.update(ref, {
          status: 'approved',
          approvedBy: authCtx.userId,
          approvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return { orderNumber: data.orderNumber, orderType: data.orderType };
      },
      audit: {
        action: 'approve',
        resource: COLLECTIONS.MRP_PLANNED_ORDERS,
        resourceId: () => id,
        metadata: (r) => ({ orderNumber: r.orderNumber }),
      },
    });

    await notifyUsers({
      permissions: [result.orderType === 'manufacturing' ? Permissions.PRODUCTION_APPROVE : Permissions.PROCUREMENT_APPROVE],
      title: 'خطة تخطيط المواد معتمدة',
      message: result.orderType === 'manufacturing'
        ? `تم اعتماد أمر تصنيع مخطط (${result.orderNumber ?? id}) — جاهز للإصدار كأمر إنتاج.`
        : `تم اعتماد أمر مخطط (${result.orderNumber ?? id}) — جاهز للتحويل إلى طلب شراء.`,
      type: 'info',
      link: '/production/mrp',
    });
  }

  /**
   * M6: same in-transaction read + status precondition as approve. Only a
   * pending or approved planned order may be cancelled — one already converted
   * to a requisition has a live purchase requisition attached to it.
   */
  async cancelPlannedOrder(id: string) {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MRP_PLANNED_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as { status?: string } | undefined;
        if (!data) throw new Error('Planned order not found');
        if (data.status !== 'pending' && data.status !== 'approved') {
          throw new Error(`Only pending or approved planned orders can be cancelled (this one is ${data.status})`);
        }
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'cancel',
        resource: COLLECTIONS.MRP_PLANNED_ORDERS,
        resourceId: () => id,
      },
    });
  }

  /**
   * M7: the requisition and the planned order's status flip happen in ONE
   * transaction. Previously the requisition was created by a separate
   * `createRequisition` batch and only then was the planned order marked
   * `converted_to_pr`, so a failure in between left a live requisition with a
   * still-pending planned order — a second click bought it twice. The planned
   * order is also re-read inside the transaction and its status re-checked, so a
   * double click can only ever win once: the loser retries, re-reads
   * `converted_to_pr`, and is rejected.
   *
   * The requisition is assembled through `procurementService.createRequisitionInTxn`
   * so line validation, numbering and the requisition document shape stay owned
   * by the procurement domain.
   */
  async convertToRequisition(
    plannedOrderId: string,
    procurementService: {
      createRequisitionInTxn: (
        ctx: TransactionContext,
        data: {
          department: string;
          items: Array<{
            productId: string;
            productCode: string;
            productName: string;
            quantity: number;
            unit: string;
            unitPrice: number;
            totalPrice: number;
          }>;
          notes?: string;
        },
        prNumber: string,
        requestedByLabel: string,
      ) => Promise<{ id: string; prNumber: string }>;
    },
  ) {
    const authCtx = await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const planned = await this.plannedOrders.getById(plannedOrderId);
    if (!planned) throw new Error('Planned order not found');
    if (planned.status !== 'pending' && planned.status !== 'approved') {
      throw new Error('Only pending or approved planned orders can be converted');
    }
    // A make proposal is not a buy proposal: converting it to a purchase
    // requisition would buy a sub-assembly the factory builds itself.
    if (planned.orderType === 'manufacturing') {
      throw new Error('A manufacturing planned order cannot be converted to a purchase requisition — release it as a production order instead');
    }

    const prNumber = await documentNumberService.next('PR');
    const requestedByLabel = await resolveActorLabel(authCtx.userId);

    const pr = await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MRP_PLANNED_ORDERS, plannedOrderId);
        const snap = await ctx.get(ref);
        const data = snap.data() as { status?: string; orderNumber?: string } | undefined;
        if (!data) throw new Error('Planned order not found');
        if (data.status !== 'pending' && data.status !== 'approved') {
          throw new Error('Only pending or approved planned orders can be converted');
        }

        const requisition = await procurementService.createRequisitionInTxn(
          ctx,
          {
            department: 'Production',
            items: [
              {
                productId: planned.productId,
                productCode: planned.productCode,
                productName: planned.productName,
                quantity: planned.quantity,
                unit: planned.unit,
                unitPrice: planned.unitCost,
                totalPrice: planned.quantity * planned.unitCost,
              },
            ],
            notes: `أُنشئ تلقائياً من تشغيل تخطيط المواد (MRP). الأمر المخطط: ${planned.orderNumber}`,
          },
          prNumber,
          requestedByLabel,
        );

        ctx.update(ref, {
          status: 'converted_to_pr',
          purchaseRequisitionId: requisition.id,
          prNumber: requisition.prNumber,
          updatedAt: serverTimestamp(),
        });
        return requisition;
      },
      audit: {
        action: 'convert_to_pr',
        resource: COLLECTIONS.MRP_PLANNED_ORDERS,
        resourceId: () => plannedOrderId,
        metadata: (r) => ({ prId: r.id, prNumber: r.prNumber }),
      },
    });

    return { plannedOrderId, prId: pr.id, prNumber: pr.prNumber };
  }

  /**
   * Release a MANUFACTURING planned order as a production order.
   *
   * The planning loop had no way to complete for a make item: `approvePlannedOrder`
   * accepted it, `convertToRequisition` refused it ("release it as a production
   * order instead"), and no such release existed anywhere -- the disabled button
   * in the MRP screen pointed at a production screen that had no such action.
   *
   * The order creation and the planned-order status flip are ONE transaction
   * (`ProductionService.createProductionOrder(..., { plannedOrderId })`), so a
   * double click can never release twice: the loser re-reads the converted
   * planned order and aborts.
   */
  async releaseToProductionOrder(
    plannedOrderId: string,
    productionService: {
      getEffectiveBom?: (productId: string, plantId?: string | null, asOf?: Date) => Promise<Bom | null>;
      getBomsByProduct: (productId: string) => Promise<Bom[]>;
      createProductionOrder: (
        data: {
          productId: string;
          bomId: string;
          quantity: number;
          warehouseId?: string;
          notes?: string;
        },
        options?: { plannedOrderId?: string },
      ) => Promise<ProductionOrder>;
    },
  ): Promise<{ plannedOrderId: string; productionOrderId: string; orderNumber: string }> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const planned = (await this.plannedOrders.getById(plannedOrderId)) as MrpPlannedOrder | null;
    if (!planned) throw new Error('Planned order not found');
    if ((planned.orderType ?? 'purchase') !== 'manufacturing') {
      throw new Error('Only a manufacturing planned order can be released as a production order');
    }
    if (planned.status !== 'pending' && planned.status !== 'approved') {
      throw new Error(`Only pending or approved planned orders can be released (this one is ${planned.status})`);
    }

    // The order needs a production warehouse: the run's scope if it had one,
    // otherwise the configured default (the same default the order form uses).
    const settings = await settingsService.getGeneralSettings();
    const warehouseId = planned.warehouseId ?? settings?.defaultWarehouseId;
    if (!warehouseId) {
      throw new Error(
        'لا يوجد مستودع للإنتاج: شغّل التخطيط بنطاق مستودع أو اضبط المستودع الافتراضي في الإعدادات العامة.',
      );
    }

    // The effective BOM, most specific scope first: the planned order's own
    // warehouse, then the global (unscoped) formula.
    const asOf = new Date();
    const scoped = planned.warehouseId && productionService.getEffectiveBom
      ? await productionService.getEffectiveBom(planned.productId, planned.warehouseId, asOf)
      : null;
    const bom = scoped
      ?? (productionService.getEffectiveBom
        ? await productionService.getEffectiveBom(planned.productId, null, asOf)
        : (await productionService.getBomsByProduct(planned.productId)).find((b) => b.status === 'active') ?? null);
    if (!bom) {
      throw new Error(
        `لا توجد قائمة مواد نشطة للمنتج ${planned.productName} (${planned.productId}) — أنشئ قائمة مواد وفعّلها قبل الإصدار.`,
      );
    }

    const order = await productionService.createProductionOrder(
      {
        productId: planned.productId,
        bomId: bom.id,
        quantity: planned.quantity,
        warehouseId,
        notes: `صادر من أمر التخطيط ${planned.orderNumber}`,
      },
      { plannedOrderId },
    );

    return { plannedOrderId, productionOrderId: order.id, orderNumber: order.orderNumber };
  }

  async getDashboardSummary() {
    // M8: totalRuns was read off a 1-item query, so it reported 1 for a plant
    // with fifty runs. The count is an aggregate now; the 1-item query stays for
    // the "last run" figures it was actually there for.
    // Pending orders: count() bills index entries (max 1 read per 1000 docs),
    // not downloading every document.
    const totalRuns = await this.runs.count();
    const allRuns = await this.runs.query({
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: 1,
    });
    const pendingCount = await this.plannedOrders.count([where('status', '==', 'pending')]);

    // Read pending planned orders to compute total cost (necessary since
    // getAggregateFromServer isn't fully mocked; this is the Phase 1 baseline)
    const pendingOrders = await this.getPendingPlannedOrders();
    const totalPendingCost = pendingOrders.reduce((sum, o) => sum + o.totalCost, 0);

    const lastRun = allRuns[0];

    return {
      totalRuns,
      pendingPlannedOrders: pendingCount,
      totalShortageCost: Math.round(totalPendingCost * 100) / 100,
      lastRunAt: lastRun?.startedAt,
      lowStockItems: lastRun?.lowStockItems ?? 0,
    };
  }
}

export const mrpService = new MrpService();
