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
import type { MrpRun, MrpResult, MrpPlannedOrder, DemandForecast } from '../types/firebase/mrp';
import { salesService } from './SalesService';
import { forecastService } from './ForecastService';
import { baseUnitOf, factorToBase } from './UomService';
import { productsService } from './ProductsService';
import type { Product } from '../types/firebase/products';

const DEFAULT_LEAD_TIME_DAYS = 14;
const SAFETY_STOCK_BUFFER = 1.1;
const PLANNED_ORDER_PREFIX = 'MPO';
const PLANNED_ORDER_SEQUENCE = 'mrp_planned_order';
/**
 * Safety stop for the multi-level explosion, NOT a design ceiling: a legitimate
 * deep BOM is tens of events, while a cyclic one (or a pathological DAG) is
 * unbounded. Cycles are detected explicitly; this caps the exponential case.
 */
const MAX_DEMAND_EVENTS = 5000;

type DemandSource = 'production_order' | 'sales_order' | 'forecast';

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
}

interface StockInfo {
  availableStock: number;
  reservedStock: number;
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

      const resolveBom = async (productId: string): Promise<Bom | null> => {
        if (productionService.getEffectiveBom) {
          return productionService.getEffectiveBom(productId, plantId ?? null, asOfDate);
        }
        const boms = await productionService.getBomsByProduct(productId);
        return boms.find((b) => b.status === 'active') ?? boms[0] ?? null;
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
        origin: { productionOrderId: string; orderNumber: string; demandSource: DemandSource };
        /** The product chain that produced this event, for cycle detection. */
        ancestry: string[];
      }
      const demandQueue: DemandEvent[] = [];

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
          demandQueue.push({ productId: bomItem.productId, quantity, origin, ancestry });
        }
      };

      for (const order of openOrders) {
        // M5: an order that is already produced in full has no remaining
        // component demand — its materials were issued by the completion.
        const remaining = (order.quantity ?? 0) - (order.producedQuantity ?? 0);
        if (remaining <= 0) continue;
        const bom = await resolveBom(order.productId);
        if (!bom) continue;
        await explode(bom, remaining, {
          productionOrderId: order.id,
          orderNumber: order.orderNumber,
          demandSource: 'production_order',
        }, [order.productId]);
      }

      for (const so of confirmedSales) {
        for (const line of so.items ?? []) {
          // Only the OUTSTANDING quantity is still demand. A partially
          // delivered order has already shipped part of the line, so planning
          // the full ordered quantity bought components a second time.
          const delivered = so.deliveredByProduct?.[line.productId] ?? 0;
          const outstanding = line.quantity - delivered;
          if (outstanding <= 0) continue;
          const bom = await resolveBom(line.productId);
          if (!bom) continue;
          await explode(bom, outstanding, {
            productionOrderId: so.id,
            orderNumber: so.soNumber,
            demandSource: 'sales_order',
          }, [line.productId]);
        }
      }

      for (const forecast of forecasts as DemandForecast[]) {
        const bom = await resolveBom(forecast.productId);
        if (!bom) continue;
        await explode(bom, forecast.quantity, {
          productionOrderId: forecast.id,
          orderNumber: `FCST-${forecast.id.slice(0, 8)}`,
          demandSource: 'forecast',
        }, [forecast.productId]);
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
        };
        stockMap.set(productId, info);
        return info;
      };
      const remainingStock = new Map<string, number>();
      const stockLeft = async (productId: string): Promise<number> => {
        if (!remainingStock.has(productId)) {
          remainingStock.set(productId, (await readStock(productId)).availableStock);
        }
        return remainingStock.get(productId)!;
      };

      // Commitments already made by earlier MRP runs.
      //
      // A planned order that is still pending (or approved and not yet
      // converted) is a decision already taken for that component. Netting
      // only against stock re-planned the same shortage on every run, so the
      // buyer saw duplicated demand and the shortage cost was overstated.
      //
      // A scoped run only counts planned orders of the same warehouse scope;
      // an unscoped run nets everything, consistent with its global stock.
      const [pendingPlanned, approvedPlanned] = await Promise.all([
        this.plannedOrders.query({ constraints: [where('status', '==', 'pending')], limitCount: 500 }),
        this.plannedOrders.query({ constraints: [where('status', '==', 'approved')], limitCount: 500 }),
      ]);
      const committedByProduct = new Map<string, number>();
      for (const planned of [...pendingPlanned, ...approvedPlanned] as MrpPlannedOrder[]) {
        if (scopeWarehouseId && planned.warehouseId && planned.warehouseId !== scopeWarehouseId) continue;
        committedByProduct.set(
          planned.productId,
          (committedByProduct.get(planned.productId) ?? 0) + (planned.quantity ?? 0),
        );
      }

      /** Net requirement accumulated per product across all its demand events. */
      const netByProduct = new Map<string, number>();
      // Committed planned quantities are consumed once, as demand arrives.
      const committedLeft = new Map(committedByProduct);
      let eventsProcessed = 0;
      while (demandQueue.length > 0) {
        eventsProcessed += 1;
        if (eventsProcessed > MAX_DEMAND_EVENTS) {
          throw new Error(
            `MRP run: more than ${MAX_DEMAND_EVENTS} demand events were produced. The BOM structure is too deep or too wide to explode safely — check it for a cycle.`,
          );
        }
        const event = demandQueue.shift()!;

        const left = await stockLeft(event.productId);
        const covered = Math.min(left, event.quantity);
        remainingStock.set(event.productId, left - covered);
        let net = event.quantity - covered;
        if (net <= 0) continue;

        const committed = committedLeft.get(event.productId) ?? 0;
        const usedCommit = Math.min(committed, net);
        committedLeft.set(event.productId, committed - usedCommit);
        net -= usedCommit;
        if (net <= 0) continue;

        netByProduct.set(event.productId, (netByProduct.get(event.productId) ?? 0) + net);

        // Dependent demand: only a MANUFACTURED component (one with an
        // effective BOM) explodes further. A purchased one stops here.
        //
        // The BOM must belong to the component: a mismatched document would
        // explode a different product's recipe into this one's demand (and is
        // what a cyclic lookup looks like).
        const subBom = await resolveBom(event.productId);
        if (!subBom || subBom.productId !== event.productId) continue;
        await explode(subBom, net, event.origin, [...event.ancestry, event.productId]);
      }

      // 5. Calculate net requirements and generate results + planned orders
      const mrpResults: MrpResult[] = [];
      const plannedOrderMap = new Map<string, MrpPlannedOrder>();
      let totalGross = 0;
      let totalNet = 0;
      let totalShortageCost = 0;
      let shortagesFound = 0;
      let lowStockItems = 0;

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
        const stock = stockMap.get(productId) ?? { availableStock: 0, reservedStock: 0 };
        // availableStock already excludes reserved/quarantined/blocked units
        // (stock-level invariant), so netting adds nothing back. Open planned
        // orders for the same component were subtracted as already-committed
        // while the demand queue was netted.
        const netReq = netByProduct.get(productId) ?? 0;
        const demandSources = [...new Set(demand.sourceOrders.map((s) => s.demandSource))];
        const suggestedQty = Math.ceil(netReq * SAFETY_STOCK_BUFFER);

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

        const orderDueDate = Timestamp.fromDate(
          new Date(Date.now() + DEFAULT_LEAD_TIME_DAYS * 24 * 60 * 60 * 1000),
        );
        const orderReleaseDate = Timestamp.fromDate(
          new Date(Date.now() + Math.max(0, DEFAULT_LEAD_TIME_DAYS - 7) * 24 * 60 * 60 * 1000),
        );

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
          netRequirement: Math.round(netReq * 1000) / 1000,
          unit: demand.unit,
          unitCost: demand.unitCost,
          shortageCost: Math.round(shortageCost * 100) / 100,
          suggestedOrderQuantity: suggestedQty,
          leadTimeDays: DEFAULT_LEAD_TIME_DAYS,
          orderDueDate,
          orderReleaseDate,
          disposition: netReq > 0 ? 'planned' : 'fulfilled',
          demandSources,
          ...(scopeWarehouseId ? { warehouseId: scopeWarehouseId } : {}),
          ...(scopeWarehouseId && scopeWarehouseName ? { warehouseName: scopeWarehouseName } : {}),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });

        totalGross += demand.grossRequirement;
        totalNet += netReq;
        totalShortageCost += shortageCost;

        if (netReq > 0) {
          shortagesFound++;

          const existing = plannedOrderMap.get(productId);
          if (existing) {
            existing.quantity += suggestedQty;
            existing.totalCost += suggestedQty * demand.unitCost;
            for (const src of demand.sourceOrders) {
              if (!existing.sourceOrderIds.includes(src.productionOrderId)) {
                existing.sourceOrderIds.push(src.productionOrderId);
              }
            }
          } else {
            const plannedOrderNumber = plannedOrderNumbers.shift();
            if (!plannedOrderNumber) {
              throw new Error('Planned-order number allocation ran short; the MRP run cannot number every shortage');
            }
            const poId = doc(collection(db, COLLECTIONS.MRP_PLANNED_ORDERS)).id;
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
              leadTimeDays: DEFAULT_LEAD_TIME_DAYS,
              requiredByDate: orderDueDate,
              suggestedOrderDate: orderReleaseDate,
              status: 'pending',
              sourceOrderIds: demand.sourceOrders.map((s) => s.productionOrderId),
              demandSources: [...new Set(demand.sourceOrders.map((s) => s.demandSource))],
              ...(scopeWarehouseId ? { warehouseId: scopeWarehouseId } : {}),
              ...(scopeWarehouseId && scopeWarehouseName ? { warehouseName: scopeWarehouseName } : {}),
              createdAt: Timestamp.now(),
              updatedAt: Timestamp.now(),
            });
          }
        }

        if (stock.availableStock <= 0) {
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
            forecastsProcessed: forecasts.length,
            componentsAnalyzed: componentDemandMap.size,
            plannedOrdersGenerated: plannedOrderMap.size,
            shortagesFound,
            lowStockItems,
            summary: {
              totalGrossRequirements: Math.round(totalGross * 1000) / 1000,
              totalNetRequirements: Math.round(totalNet * 1000) / 1000,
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
            forecastsProcessed: forecasts.length,
            componentsAnalyzed: componentDemandMap.size,
            plannedOrdersGenerated: plannedOrderMap.size,
            shortagesFound,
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
        const data = snap.data() as { status?: string; createdBy?: string; orderNumber?: string } | undefined;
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
        return { orderNumber: data.orderNumber };
      },
      audit: {
        action: 'approve',
        resource: COLLECTIONS.MRP_PLANNED_ORDERS,
        resourceId: () => id,
        metadata: (r) => ({ orderNumber: r.orderNumber }),
      },
    });

    await notifyUsers({
      permissions: [Permissions.PROCUREMENT_APPROVE],
      title: 'خطة تخطيط المواد معتمدة',
      message: `تم اعتماد أمر مخطط (${result.orderNumber ?? id}) — جاهز للتحويل إلى طلب شراء.`,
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

  async getDashboardSummary() {
    // M8: totalRuns was read off a 1-item query, so it reported 1 for a plant
    // with fifty runs. The count is an aggregate now; the 1-item query stays for
    // the "last run" figures it was actually there for.
    const [totalRuns, allRuns] = await Promise.all([
      this.runs.count(),
      this.runs.query({
        orderByField: 'createdAt',
        orderDirection: 'desc',
        limitCount: 1,
      }),
    ]);
    const lastRun = allRuns[0];

    const pendingOrders = await this.getPendingPlannedOrders();
    const totalPendingCost = pendingOrders.reduce((sum, o) => sum + o.totalCost, 0);

    return {
      totalRuns,
      pendingPlannedOrders: pendingOrders.length,
      totalShortageCost: Math.round(totalPendingCost * 100) / 100,
      lastRunAt: lastRun?.startedAt,
      lowStockItems: lastRun?.lowStockItems ?? 0,
    };
  }
}

export const mrpService = new MrpService();
