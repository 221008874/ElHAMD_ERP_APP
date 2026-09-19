import { Permissions } from '../constants/permissions';
import { where, Timestamp, doc, updateDoc, serverTimestamp, collection } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { COLLECTIONS } from '../constants/collections';
import { db } from '../lib/firebase';
import { notifyUsers } from './NotificationFanout';
import type { Bom } from '../types/firebase/boms';
import type { ProductionOrder } from '../types/firebase/production_orders';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { MrpRun, MrpResult, MrpPlannedOrder, DemandForecast } from '../types/firebase/mrp';
import { salesService } from './SalesService';
import { forecastService } from './ForecastService';

const DEFAULT_LEAD_TIME_DAYS = 14;
const SAFETY_STOCK_BUFFER = 1.1;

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
      createdBy: '',
    };

    await this.runs.createWithId(runId, runData as Partial<MrpRun> & Record<string, unknown>);

    try {
      // 2. Collect demand from all sources: open production orders,
      // confirmed sales orders (approved/partially_delivered), and active
      // configured forecasts. Finished-good quantities explode through the
      // EFFECTIVE BOM (product + plant + date) — never the first active BOM.
      const [pendingOrders, processingOrders, approvedSales, partialSales, forecasts] = await Promise.all([
        productionService.getOrdersByStatus('pending'),
        productionService.getOrdersByStatus('processing'),
        salesService.getOrdersByStatus('approved').catch(() => []),
        salesService.getOrdersByStatus('partially_delivered').catch(() => []),
        forecastService.listActive().catch(() => []),
      ]);
      const openOrders = [...pendingOrders, ...processingOrders];
      const confirmedSales = [...approvedSales, ...partialSales];

      const resolveBom = async (productId: string): Promise<Bom | null> => {
        if (productionService.getEffectiveBom) {
          return productionService.getEffectiveBom(productId, plantId ?? null, asOfDate);
        }
        const boms = await productionService.getBomsByProduct(productId);
        return boms.find((b) => b.status === 'active') ?? boms[0] ?? null;
      };

      // 3. Explode BOMs — aggregate component demand
      const componentDemandMap = new Map<string, ComponentDemand>();

      const explode = (
        _finishedProductId: string,
        finishedQty: number,
        source: { productionOrderId: string; orderNumber: string; demandSource: DemandSource },
        bom: Bom,
      ) => {
        for (const bomItem of bom.items) {
          const wasteMultiplier = 1 + ((bomItem.wastePercentage ?? 0) / 100);
          const grossReq = finishedQty * bomItem.quantity * wasteMultiplier;

          const existing = componentDemandMap.get(bomItem.productId);
          if (existing) {
            existing.grossRequirement += grossReq;
            existing.sourceOrders.push({
              productionOrderId: source.productionOrderId,
              orderNumber: source.orderNumber,
              bomId: bom.id,
              quantity: finishedQty,
              demandSource: source.demandSource,
            });
          } else {
            componentDemandMap.set(bomItem.productId, {
              productId: bomItem.productId,
              productCode: bomItem.productCode,
              productName: bomItem.productName,
              unit: bomItem.unit,
              unitCost: bomItem.unitCost,
              wastePercentage: bomItem.wastePercentage ?? 0,
              grossRequirement: grossReq,
              sourceOrders: [
                {
                  productionOrderId: source.productionOrderId,
                  orderNumber: source.orderNumber,
                  bomId: bom.id,
                  quantity: finishedQty,
                  demandSource: source.demandSource,
                },
              ],
            });
          }
        }
      };

      for (const order of openOrders) {
        const bom = await resolveBom(order.productId);
        if (!bom) continue;
        explode(order.productId, order.quantity, {
          productionOrderId: order.id,
          orderNumber: order.orderNumber,
          demandSource: 'production_order',
        }, bom);
      }

      for (const so of confirmedSales) {
        for (const line of so.items ?? []) {
          const bom = await resolveBom(line.productId);
          if (!bom) continue;
          explode(line.productId, line.quantity, {
            productionOrderId: so.id,
            orderNumber: so.soNumber,
            demandSource: 'sales_order',
          }, bom);
        }
      }

      for (const forecast of forecasts as DemandForecast[]) {
        const bom = await resolveBom(forecast.productId);
        if (!bom) continue;
        explode(forecast.productId, forecast.quantity, {
          productionOrderId: forecast.id,
          orderNumber: `FCST-${forecast.id.slice(0, 8)}`,
          demandSource: 'forecast',
        }, bom);
      }

      // 4. Get current stock for all components
      const stockMap = new Map<string, StockInfo>();
      const uniqueProductIds = [...componentDemandMap.keys()];

      const stockLevelArrays = await Promise.all(
        uniqueProductIds.map((pid) => inventoryService.getStockLevelsByProduct(pid)),
      );

      for (let i = 0; i < uniqueProductIds.length; i++) {
        const pid = uniqueProductIds[i];
        if (!pid) continue;
        const levels = stockLevelArrays[i] ?? [];
        // Scoped run: net against this warehouse's levels only. Unscoped:
        // sum across all warehouses (previous behavior, unchanged).
        const scopedLevels = scopeWarehouseId
          ? levels.filter((l) => l.warehouseId === scopeWarehouseId)
          : levels;
        const totalAvailable = scopedLevels.reduce((sum, l) => sum + l.availableQuantity, 0);
        const totalReserved = scopedLevels.reduce((sum, l) => sum + l.reservedQuantity, 0);
        stockMap.set(pid, {
          availableStock: totalAvailable,
          reservedStock: totalReserved,
        });
      }

      // 5. Calculate net requirements and generate results + planned orders
      const mrpResults: MrpResult[] = [];
      const plannedOrderMap = new Map<string, MrpPlannedOrder>();
      let totalGross = 0;
      let totalNet = 0;
      let totalShortageCost = 0;
      let shortagesFound = 0;
      let lowStockItems = 0;

      for (const [productId, demand] of componentDemandMap) {
        const stock = stockMap.get(productId) ?? { availableStock: 0, reservedStock: 0 };
        // availableStock already excludes reserved/quarantined/blocked units
        // (stock-level invariant), so netting adds nothing back.
        const netReq = Math.max(0, demand.grossRequirement - stock.availableStock);
        const demandSources = [...new Set(demand.sourceOrders.map((s) => s.demandSource))];
        const suggestedQty = Math.ceil(netReq * SAFETY_STOCK_BUFFER);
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
          createdBy: '',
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
            const plannedOrderNumber = `PO-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(plannedOrderMap.size + 1).padStart(3, '0')}`;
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
              createdBy: '',
            });
          }
        }

        if (stock.availableStock <= 0) {
          lowStockItems++;
        }
      }

      // 6. Batch write results and planned orders
      await runBusinessBatch({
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
          ctx.update(runDocRef, {
            completedAt: Timestamp.now(),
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

  async approvePlannedOrder(id: string) {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MRP_PLANNED_ORDERS, id);
        ctx.update(ref, { status: 'approved', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'approve',
        resource: COLLECTIONS.MRP_PLANNED_ORDERS,
        resourceId: () => id,
      },
    });

    await notifyUsers({
      permissions: [Permissions.PROCUREMENT_APPROVE],
      title: 'خطة MRP معتمدة',
      message: `تم اعتماد أمر مخطط (${id}) — جاهز للتحويل إلى طلب شراء.`,
      type: 'info',
      link: '/production/mrp',
    });
  }

  async cancelPlannedOrder(id: string) {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MRP_PLANNED_ORDERS, id);
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'cancel',
        resource: COLLECTIONS.MRP_PLANNED_ORDERS,
        resourceId: () => id,
      },
    });
  }

  async convertToRequisition(
    plannedOrderId: string,
    procurementService: {
      createRequisition: (data: {
        requestedBy: string;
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
      }) => Promise<{ id: string; prNumber: string }>;
    },
  ) {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const planned = await this.plannedOrders.getById(plannedOrderId);
    if (!planned) throw new Error('Planned order not found');
    if (planned.status !== 'pending' && planned.status !== 'approved') {
      throw new Error('Only pending or approved planned orders can be converted');
    }

    const pr = await procurementService.createRequisition({
      requestedBy: 'MRP System',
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
      notes: `Auto-generated from MRP run. Planned order: ${planned.orderNumber}`,
    });

    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MRP_PLANNED_ORDERS, plannedOrderId);
        ctx.update(ref, {
          status: 'converted_to_pr',
          purchaseRequisitionId: pr.id,
          prNumber: pr.prNumber,
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'convert_to_pr',
        resource: COLLECTIONS.MRP_PLANNED_ORDERS,
        resourceId: () => plannedOrderId,
        metadata: { prId: pr.id, prNumber: pr.prNumber },
      },
    });

    return { plannedOrderId, prId: pr.id, prNumber: pr.prNumber };
  }

  async getDashboardSummary() {
    const allRuns = await this.runs.query({
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: 1,
    });
    const lastRun = allRuns[0];

    const pendingOrders = await this.getPendingPlannedOrders();
    const totalPendingCost = pendingOrders.reduce((sum, o) => sum + o.totalCost, 0);

    return {
      totalRuns: allRuns.length,
      pendingPlannedOrders: pendingOrders.length,
      totalShortageCost: Math.round(totalPendingCost * 100) / 100,
      lastRunAt: lastRun?.startedAt,
      lowStockItems: lastRun?.lowStockItems ?? 0,
    };
  }
}

export const mrpService = new MrpService();
