import { where, doc, serverTimestamp, Timestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingSettingsService } from './AccountingService';
import { materialCostingService } from './MaterialCostingService';
import { laborCostingService } from './LaborCostingService';
import { overheadAllocationService } from './OverheadAllocationService';
import { productionVarianceService } from './ProductionVarianceService';
import { productionStageService } from './ProductionStageService';
import { routingService } from './RoutingService';
import { COLLECTIONS } from '../constants/collections';
import type { Bom, BomCreate } from '../types/firebase/boms';
import type { ProductionOrder, ProductionOrderCreate } from '../types/firebase/production_orders';
import type { ProductionRouting } from '../types/firebase/production_routings';
import { Permissions } from '../constants/permissions';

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
  async getOpenOrdersByBom(bomId: string): Promise<ProductionOrder[]> {
    const orders = await this.productionOrders.query({
      constraints: [where('bomId', '==', bomId)],
    });
    const open = new Set<string>(ProductionService.OPEN_ORDER_STATUSES as readonly string[]);
    return (orders as ProductionOrder[]).filter((o) => open.has(o.status));
  }

  async createBom(data: BomCreate): Promise<Bom> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    if (data.effectiveFrom && data.effectiveTo && data.effectiveTo.getTime() <= data.effectiveFrom.getTime()) {
      throw new Error('BOM effectiveTo must be after effectiveFrom');
    }

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.BOMS));
        const docData = {
          ...data,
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
    const aFrom = a.effectiveFrom ? (a.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (a.effectiveFrom as unknown as Date)?.getTime?.() ?? -Infinity : -Infinity;
    const aTo = a.effectiveTo ? (a.effectiveTo as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (a.effectiveTo as unknown as Date)?.getTime?.() ?? Infinity : Infinity;
    const bFrom = b.effectiveFrom ? (b.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (b.effectiveFrom as unknown as Date)?.getTime?.() ?? -Infinity : -Infinity;
    const bTo = b.effectiveTo ? (b.effectiveTo as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (b.effectiveTo as unknown as Date)?.getTime?.() ?? Infinity : Infinity;
    return aFrom <= bTo && bFrom <= aTo;
  }

  async createProductionOrder(data: ProductionOrderCreate): Promise<ProductionOrder> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const orderNumber = await documentNumberService.next('PO', COLLECTIONS.PRODUCTION_ORDERS);
    const { startDate, ...rest } = data;

    let routing: ProductionRouting | null = null;
    if (data.routingId) {
      routing = await routingService.getById(data.routingId);
      if (!routing) throw new Error('Routing not found');
    } else {
      const routings = await routingService.getRoutingsByProduct(data.productId);
      routing = routings.find((r) => r.status === 'active') ?? null;
    }

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.PRODUCTION_ORDERS));

        // Snapshot expected costs from routing standard costs × quantity
        const expectedMaterialCost = routing?.standardMaterialCostPerUnit != null ? routing.standardMaterialCostPerUnit * data.quantity : undefined;
        const expectedLaborCost = routing?.standardLaborCostPerUnit != null ? routing.standardLaborCostPerUnit * data.quantity : undefined;
        const expectedOverheadCost = routing?.standardOverheadCostPerUnit != null ? routing.standardOverheadCostPerUnit * data.quantity : undefined;
        const expectedProductionCost =
          expectedMaterialCost != null || expectedLaborCost != null || expectedOverheadCost != null
            ? (expectedMaterialCost ?? 0) + (expectedLaborCost ?? 0) + (expectedOverheadCost ?? 0)
            : undefined;

        const docData = {
          ...rest,
          routingId: routing?.id,
          orderNumber,
          status: 'pending' as const,
          producedQuantity: 0,
          startDate: startDate ? Timestamp.fromDate(startDate) : undefined,
          createdBy: ctx.userId,
          expectedMaterialCost,
          expectedLaborCost,
          expectedOverheadCost,
          expectedProductionCost,
        };
        ctx.set(ref, docData);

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

        ctx.update(ref, { status: 'approved', updatedAt: serverTimestamp() });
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
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });

        if (firstPending) {
          ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, firstPending.id), {
            status: 'in_progress',
            startedAt: new Date(),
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

    const bom = await this.boms.getById(order.bomId);
    if (!bom) throw new Error('Associated BOM not found');

    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const stages = await productionStageService.getStagesByOrder(id);
    const openStages = stages.filter((s) => s.status === 'pending' || s.status === 'in_progress');

    // Materials are consumed for good output AND scrap. Rework is a recorded
    // memo only — top-up materials flow through manual adjustments.
    const consumeBasis = producedQuantity + scrapQty;
    const consumptionItems = bom.items.map((item) => {
      const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
      return { item, requiredQty: Math.round(item.quantity * consumeBasis * wasteMultiplier * 100) / 100 };
    });

    const preFetchedLevels = await Promise.all(
      consumptionItems.map(async (ci) => {
        const { id } = await InventoryTransactionService.resolveStockLevelId(ci.item.productId, warehouseId);
        return { ...ci, stockLevelId: id };
      }),
    );

    const { id: finishedStockLevelId } = await InventoryTransactionService.resolveStockLevelId(order.productId, warehouseId);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const orderRef = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
         // READ phase — every transactional read happens before the first
         // write (the real client SDK rejects read-after-write inside a
         // transaction). ensureAndUpdateStock reads the finished-goods level
         // internally, so its snapshot is pre-read here instead of letting it
         // read after the consumption updates below.
          const orderSnap = await ctx.get(orderRef);
          const orderData = orderSnap.data() as {
            status?: string; shortClosed?: boolean; producedQuantity?: number;
            quantity?: number; scrappedQuantity?: number; reworkQuantity?: number;
            reworkNotes?: string; orderNumber?: string;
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

          const allowNegativeStock = await InventoryTransactionService.resolveNegativeStockAllowed(warehouseId);

         const reads = await Promise.all(
           preFetchedLevels.map(async (item) => ({
             item,
             data: (await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId))).data(),
           }))
         );
         const finishedSnap = await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, finishedStockLevelId));

         // WRITE phase — no ctx.get beyond this point.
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
           // Production consumes unreserved stock only, so reservations
           // committed to sales orders are never silently consumed.
            ctx.update(levelRef, {
              quantity: quantityNow - item.requiredQty,
              reservedQuantity: reservedNow,
              availableQuantity: (quantityNow - item.requiredQty) - reservedNow - heldNow,
            });

           InventoryTransactionService.createMovement(ctx, {
             productId: item.item.productId,
             warehouseId,
             movementType: 'out',
             quantity: item.requiredQty,
             referenceType: 'production_order',
             referenceId: id,
             notes: `Consumed for production order ${order.orderNumber}`,
           });
         }

         // Inline ensureAndUpdateStock for the finished-goods receipt (always
         // a positive delta here); its internal ctx.get was the
         // read-after-write violation, so it runs against the pre-read snapshot.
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
           notes: `Produced from order ${order.orderNumber}`,
         });

        ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id), {
          status: isFinal ? 'completed' : 'partially_completed',
          producedQuantity: newProducedTotal,
          scrappedQuantity: (orderData.scrappedQuantity ?? 0) + scrapQty,
          reworkQuantity: (orderData.reworkQuantity ?? 0) + reworkQty,
          reworkNotes: opts.reworkNotes ?? orderData.reworkNotes,
          ...(isFinal ? { endDate: serverTimestamp() } : {}),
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

        for (const stage of openStages) {
          const stageCompleted = ((stage as { quantityCompleted?: number }).quantityCompleted ?? 0) + producedQuantity;
          ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, stage.id), {
            ...(isFinal ? { status: 'completed', completedAt: new Date() } : {}),
            quantityCompleted: stageCompleted,
          });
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

    // --- Production Accounting: create journal entries after stock transaction ---
    // F1: delegate material costing to MaterialCostingService (uses Product.costPrice, falls back to BOM snapshot)
    const settings = await accountingSettingsService.getSettings();
    if (settings?.autoPostEnabled && settings.defaultWorkInProgressAccountId) {
      try {
        // --- F1: Material costing (Dr WIP / Cr Inventory) ---
        let totalMaterialCost = 0;
        let materialEntryId: string | undefined;
        let costResult: Awaited<ReturnType<typeof materialCostingService.computeMaterialCost>> | undefined;
        try {
          costResult = await materialCostingService.computeMaterialCost(id);
          totalMaterialCost = costResult.totalMaterialCost;
          if (totalMaterialCost > 0) {
            const entryId = await materialCostingService.emitMaterialIssue(costResult);
            materialEntryId = entryId ?? undefined;
          }
        } catch (matErr) {
          console.error(`Material costing failed for order ${order.orderNumber}:`, matErr);
        }

        // --- F2: Labor costing (Dr WIP / Cr Labor Clearing) ---
        let totalLaborCost = 0;
        let laborEntryId: string | undefined;
        if (order.routingId) {
          try {
            const laborResult = await laborCostingService.computeLaborCost(id);
            totalLaborCost = laborResult.totalLaborCost;
            if (totalLaborCost > 0) {
              laborEntryId = await laborCostingService.emitLaborAbsorption(laborResult) ?? undefined;
            }
          } catch (laborErr) {
            console.error(`Labor costing failed for order ${order.orderNumber}:`, laborErr);
          }
        }

        // --- F3: Overhead allocation (Dr WIP / Cr Manufacturing Overhead) ---
        let totalOverheadCost = 0;
        let overheadEntryId: string | undefined;
        if (order.routingId) {
          try {
            const overheadResult = await overheadAllocationService.computeOverheadCost(id);
            totalOverheadCost = overheadResult.totalOverheadCost;
            if (totalOverheadCost > 0) {
              overheadEntryId = await overheadAllocationService.emitOverheadAbsorption(overheadResult) ?? undefined;
            }
          } catch (ohErr) {
            console.error(`Overhead allocation failed for order ${order.orderNumber}:`, ohErr);
          }
        }

        // --- F4: Finished Goods receipt (Dr FG / Cr WIP) ---
        // Own try/catch like F1/F2/F3/F5: an F4 failure must not skip the
        // cost-trail update below (else a completed order keeps zero cost
        // trace with no link to the already-posted F1 entry).
        const totalProductionCost = totalMaterialCost + totalLaborCost + totalOverheadCost;
        const producedQty = producedQuantity;
        let completionEntryId: string | undefined;
        if (totalProductionCost > 0) {
          try {
            const entryId = await accountingEventHandler.emit({
              eventType: 'FINISHED_GOODS_RECEIPT',
              sourceDocumentId: id,
              sourceModule: 'production',
              description: `FG Receipt for ${order.orderNumber} - ${bom.name}`,
              entryDate: new Date(),
              data: { orderNumber: order.orderNumber, amount: totalProductionCost, producedQuantity: producedQty, costCenterId: (order as unknown as { costCenterId?: string }).costCenterId },
            });
            completionEntryId = entryId ?? undefined;
          } catch (fgErr) {
            console.error(`FG receipt failed for order ${order.orderNumber}:`, fgErr);
          }
        }

        // --- F5: Production Variance (Dr/Cr Variance Account) ---
        let productionVariance = 0;
        let varianceEntryId: string | undefined;
        if (order.expectedProductionCost != null) {
          try {
            const varianceResult = await productionVarianceService.computeProductionVariance(id);
            if (varianceResult && varianceResult.variance !== 0) {
              productionVariance = varianceResult.variance;
              varianceEntryId = await productionVarianceService.emitProductionVariance(varianceResult) ?? undefined;
            }
          } catch (varErr) {
            console.error(`Production variance failed for order ${order.orderNumber}:`, varErr);
          }
        }

        // Update order with cost tracking. Costs accumulate across partial
        // completions (movement-driven), so the unit cost divides by the
        // cumulative produced quantity, not just this completion.
        const freshOrder = await this.productionOrders.getById(id);
        const cumulativeProduced = freshOrder?.producedQuantity ?? producedQty;
        const unitCost = cumulativeProduced > 0 ? totalProductionCost / cumulativeProduced : 0;
        await this.productionOrders.update(id, {
          totalMaterialCost,
          totalLaborCost,
          totalOverheadCost,
          totalProductionCost,
          unitCost,
          productionVariance,
          materialIssueEntryId: materialEntryId ?? undefined,
          laborEntryId: laborEntryId ?? undefined,
          overheadEntryId: overheadEntryId ?? undefined,
          completionEntryId: completionEntryId ?? undefined,
          varianceEntryId: varianceEntryId ?? undefined,
        });
      } catch (costErr) {
        console.error(`Material costing failed for order ${order.orderNumber}:`, costErr);
      }
    }
  }

  async activateBom(id: string): Promise<void> {
    const bom = await this.boms.getById(id);
    if (!bom) throw new Error('BOM not found');

    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.BOMS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('BOM not found');
        if (data.status !== 'draft') throw new Error('Only draft BOMs can be activated');

        const existingActives = await this.boms.query({
          constraints: [
            where('productId', '==', data.productId),
            where('status', '==', 'active'),
          ],
        });
        const candidate = snap.data() as Bom;
        const conflict = existingActives.find((eb) => {
          // Different plant scope never conflicts
          const plantA = (candidate.plantId ?? null);
          const plantB = ((eb as Bom).plantId ?? null);
          if (plantA !== plantB) return false;
          return this.bomWindowsOverlap(candidate, eb as Bom);
        });
        if (conflict) {
          throw new Error(
            `Product already has an active BOM for this plant/window (${conflict.name} v${conflict.version}). Archive it first or use a non-overlapping effective window/plant.`,
          );
        }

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

        ctx.update(ref, { status: 'archived', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'ARCHIVED',
        resource: COLLECTIONS.BOMS,
        resourceId: id,
        metadata: { previousStatus: bom.status, newStatus: 'archived' },
      },
    });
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

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as { status?: string; shortClosed?: boolean } | undefined;
        if (!data) throw new Error('Production order not found');
        if (data.status !== 'processing' && data.status !== 'partially_completed') {
          throw new Error('Only processing or partially completed orders can be short-closed');
        }
        if (data.shortClosed) throw new Error('Production order is already short-closed');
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

  async cancelProductionOrder(id: string): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (order.status === 'completed' || order.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already cancelled order');
    }

    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const stages = await productionStageService.getStagesByOrder(id);
    const openStages = stages.filter((s) => s.status === 'pending' || s.status === 'in_progress');

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ORDERS, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Production order not found');
         if (data.status === 'completed' || data.status === 'cancelled') {
           throw new Error('Cannot cancel a completed or already cancelled order');
         }

         ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });

         for (const stage of openStages) {
           ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, stage.id), {
             status: 'skipped',
             completedAt: new Date(),
             supervisorNotes: 'Order cancelled',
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
