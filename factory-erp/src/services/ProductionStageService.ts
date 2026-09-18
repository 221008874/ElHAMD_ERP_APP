import { Permissions } from '../constants/permissions';
import { where, serverTimestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { COLLECTIONS } from '../constants/collections';
import type { ProductionStage, ProductionStageCreate, ProductionStageUpdate, ProductionStageListParams } from '../types/firebase';

export class ProductionStageService extends BaseService<ProductionStage> {
  constructor() {
    super(COLLECTIONS.PRODUCTION_STAGES);
  }

  async createStage(data: ProductionStageCreate): Promise<ProductionStage> {
    return this.create({
      ...data,
      status: 'pending',
      quantityStarted: 0,
      quantityCompleted: 0,
      quantityScrapped: 0,
    } as Partial<ProductionStage> & Record<string, unknown>);
  }

  async createStagesFromRouting(
    productionOrderId: string,
    orderNumber: string,
    routingId: string,
    steps: Array<{ stepNumber: number; name: string; workCenterId: string; workCenterName?: string; plannedSetupTimeMinutes?: number; plannedRunTimeMinutes?: number }>,
  ): Promise<ProductionStage[]> {
    const stages: ProductionStage[] = [];
    for (const step of steps) {
      const stage = await this.createStage({
        productionOrderId,
        orderNumber,
        routingId,
        stepNumber: step.stepNumber,
        name: step.name,
        workCenterId: step.workCenterId,
        workCenterName: step.workCenterName,
        plannedSetupTimeMinutes: step.plannedSetupTimeMinutes,
        plannedRunTimeMinutes: step.plannedRunTimeMinutes,
      });
      stages.push(stage);
    }
    return stages;
  }

  async updateStage(id: string, data: ProductionStageUpdate): Promise<void> {
    const stage = await this.getById(id);
    if (!stage) throw new Error('Production stage not found');
    await this.update(id, data as Partial<ProductionStage> & Record<string, unknown>);
  }

  async listStages(params: ProductionStageListParams = {}): Promise<PaginatedResult<ProductionStage>> {
    const constraints: QueryConstraint[] = [];
    if (params.productionOrderId) constraints.push(where('productionOrderId', '==', params.productionOrderId));
    if (params.status) constraints.push(where('status', '==', params.status));
    if (params.workCenterId) constraints.push(where('workCenterId', '==', params.workCenterId));
    return this.queryPaginated({
      constraints,
      orderByField: 'stepNumber',
      limitCount: params.limit ?? 50,
    });
  }

  async getStagesByOrder(productionOrderId: string): Promise<ProductionStage[]> {
    return this.query({
      constraints: [where('productionOrderId', '==', productionOrderId)],
      orderByField: 'stepNumber',
    });
  }

  async getStagesByWorkCenter(workCenterId: string): Promise<ProductionStage[]> {
    return this.query({
      constraints: [
        where('workCenterId', '==', workCenterId),
        where('status', 'in', ['pending', 'in_progress']),
      ],
      orderByField: 'stepNumber',
    });
  }

   async startStage(
     id: string,
     assignedTo?: string,
     assignedToName?: string,
     quantityStarted?: number,
   ): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Production stage not found');
         if (data.status !== 'pending') {
           throw new Error('Only pending stages can be started');
         }

ctx.update(ref, {
              status: 'in_progress',
              startedAt: serverTimestamp() as unknown as Date,
           assignedTo,
           assignedToName,
           quantityStarted: quantityStarted ?? 0,
         } as Partial<ProductionStage> & Record<string, unknown>);
       },
     });
   }

   async completeStage(
     id: string,
     quantityCompleted: number,
     quantityScrapped: number = 0,
   ): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Production stage not found');
         if (data.status !== 'in_progress') {
           throw new Error('Only in-progress stages can be completed');
         }

         ctx.update(ref, {
           status: 'completed',
           completedAt: new Date(),
           quantityCompleted,
           quantityScrapped,
         } as Partial<ProductionStage> & Record<string, unknown>);
       },
     });
   }

   async failStage(id: string, reason: string): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Production stage not found');

         ctx.update(ref, {
           status: 'failed',
           completedAt: new Date(),
           supervisorNotes: reason,
         } as Partial<ProductionStage> & Record<string, unknown>);
       },
     });
   }

   async skipStage(id: string, reason?: string): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Production stage not found');

         ctx.update(ref, {
           status: 'skipped',
           completedAt: new Date(),
           supervisorNotes: reason || 'Skipped',
         } as Partial<ProductionStage> & Record<string, unknown>);
       },
     });
   }

   async recordDowntime(id: string, minutes: number, reason: string): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Production stage not found');

         ctx.update(ref, {
           downtimeMinutes: (data.downtimeMinutes || 0) + minutes,
           downtimeReason: reason,
         } as Partial<ProductionStage> & Record<string, unknown>);
       },
     });
   }

  async getOrderProgress(productionOrderId: string): Promise<{
    totalStages: number;
    completedStages: number;
    currentStage: ProductionStage | null;
    progressPercent: number;
  }> {
    const stages = await this.getStagesByOrder(productionOrderId);
    const completedStages = stages.filter((s) => s.status === 'completed').length;
    const currentStage = stages.find((s) => s.status === 'in_progress') || null;
    const totalStages = stages.length;
    return {
      totalStages,
      completedStages,
      currentStage,
      progressPercent: totalStages > 0 ? Math.round((completedStages / totalStages) * 100) : 0,
    };
  }
}

export const productionStageService = new ProductionStageService();

/**
 * G08: per-stage time variance = actual − planned (setup + run totals).
 * Returns null when either side is missing (pre-snapshot stage with no
 * planned baseline, or actuals not yet recorded) — callers render '—'.
 */
export function computeStageTimeVariance(stage: {
  plannedSetupTimeMinutes?: number | null;
  plannedRunTimeMinutes?: number | null;
  actualSetupTimeMinutes?: number | null;
  actualRunTimeMinutes?: number | null;
}): number | null {
  const { plannedSetupTimeMinutes: ps, plannedRunTimeMinutes: pr, actualSetupTimeMinutes: as, actualRunTimeMinutes: ar } = stage;
  if (ps == null || pr == null || as == null || ar == null) return null;
  return as + ar - (ps + pr);
}
