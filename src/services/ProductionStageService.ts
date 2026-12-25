import { Permissions } from '../constants/permissions';
import { where, serverTimestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { COLLECTIONS } from '../constants/collections';
import type { ProductionStage, ProductionStageCreate, ProductionStageUpdate, ProductionStageListParams, StageStatus } from '../types/firebase';
import type { ProductionOrder } from '../types/firebase/production_orders';
import { assertNotInFuture, assertOnOrAfter } from './dateCompatibility';

/** Once a stage reaches one of these, its run is over. */
const TERMINAL_STAGE_STATUSES: readonly StageStatus[] = ['completed', 'failed', 'skipped'];

/**
 * Actuals, quantities and lifecycle stamps.
 *
 * A terminal stage is a closed record: the numbers it carries feed stage time
 * variance, scrap and cost reporting, so letting a later edit rewrite
 * `actualRunTimeMinutes` or `quantityScrapped` silently restates history. Notes
 * and the quality outcome stay editable — a quality verdict legitimately lands
 * after the run is closed.
 */
const STAGE_ACTUAL_FIELDS: readonly (keyof ProductionStage)[] = [
  'status',
  'startedAt',
  'completedAt',
  'quantityStarted',
  'quantityCompleted',
  'quantityScrapped',
  'actualSetupTimeMinutes',
  'actualRunTimeMinutes',
  'actualQueueTimeMinutes',
  'downtimeMinutes',
  'downtimeReason',
  'defectCount',
];

function isTerminalStageStatus(status: unknown): boolean {
  return typeof status === 'string' && (TERMINAL_STAGE_STATUSES as readonly string[]).includes(status);
}

function assertFiniteNonNegative(value: number, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a finite, non-negative number`);
  }
}

export class ProductionStageService extends BaseService<ProductionStage> {
  private readonly productionOrders: BaseService<ProductionOrder>;

  constructor() {
    super(COLLECTIONS.PRODUCTION_STAGES);
    this.productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
  }

  async createStage(data: ProductionStageCreate): Promise<ProductionStage> {
    // The sibling lifecycle methods all check this; creation was the one write
    // path that relied on the caller (createProductionOrder) and the rules.
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    const order = await this.productionOrders.getById(data.productionOrderId);
    if (!order) throw new Error(`Production order not found: ${data.productionOrderId}`);
    if (data.routingId) {
      const routing = await new BaseService(COLLECTIONS.PRODUCTION_ROUTINGS).getById(data.routingId);
      if (!routing) throw new Error(`Routing not found: ${data.routingId}`);
    }
    if (data.workCenterId) {
      const workCenter = await new BaseService(COLLECTIONS.WORK_CENTERS).getById(data.workCenterId);
      if (!workCenter) throw new Error(`Work center not found: ${data.workCenterId}`);
    }
    return this.create({
      ...data,
      status: 'pending',
      quantityStarted: 0,
      quantityCompleted: 0,
      quantityScrapped: 0,
    });
  }

  async createStagesFromRouting(
    productionOrderId: string,
    orderNumber: string,
    routingId: string,
    steps: Array<{ stepNumber: number; name: string; workCenterId: string; workCenterName?: string; plannedSetupTimeMinutes?: number; plannedRunTimeMinutes?: number }>,
  ): Promise<ProductionStage[]> {
    const order = await this.productionOrders.getById(productionOrderId);
    if (!order) throw new Error(`Production order not found: ${productionOrderId}`);
    const routing = await new BaseService(COLLECTIONS.PRODUCTION_ROUTINGS).getById(routingId);
    if (!routing) throw new Error(`Routing not found: ${routingId}`);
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

  /**
   * Generic stage edit.
   *
   * Permission-checked and audited, and refuses to touch the run's actuals
   * once the stage is closed — `updateStage` is a plain field write, so without
   * the guard any caller (or a direct rules write) could restate the actual
   * times and quantities of a completed stage after the fact.
   *
   * It also refuses to CARRY a status transition, and refuses to report
   * quantities on a running stage. Both were holes around `completeStage`:
   *
   *  - `{ status: 'completed', quantityCompleted: 9999 }` on an `in_progress`
   *    stage satisfied both the service and the deployed rules, while the
   *    started-quantity cap — the one real shop-floor control `completeStage`
   *    enforces — exists nowhere else and was trivially bypassed.
   *  - `{ status: 'in_progress', quantityStarted: 1e9 }` on a `pending` stage
   *    rendered that same cap inert for the rest of the run.
   *
   * Status moves therefore go through `startStage` / `completeStage` /
   * `failStage` / `skipStage`, which is where those guards live. An already
   * terminal `status` in the payload is tolerated (a no-op echo from a form
   * that round-trips the whole stage) but never applied.
   */
  async updateStage(id: string, data: ProductionStageUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    // A status in the payload is only ever an echo of the stage's current status
    // here. Anything else is a transition, and transitions belong to the
    // lifecycle methods — this is checked outside the transaction too so a
    // mistake is refused before any read or write happens.
    if (data.status !== undefined) {
      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
          const snap = await ctx.get(ref);
          const stage = snap.data();
          if (!stage) throw new Error('Production stage not found');
          if (data.status !== stage.status) {
            throw new Error(
              `updateStage cannot change a stage's status (${String(stage.status)} → ${String(data.status)}). Use startStage, completeStage, failStage or skipStage — they enforce the lifecycle rules this generic edit deliberately skips.`,
            );
          }
        },
      });
    }

    const reportsQuantity = (data.quantityCompleted !== undefined && data.quantityCompleted > 0)
      || (data.quantityScrapped !== undefined && data.quantityScrapped > 0);
    if (reportsQuantity) {
      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
          const snap = await ctx.get(ref);
          const stage = snap.data();
          if (!stage) throw new Error('Production stage not found');
          if (stage.status !== 'in_progress') {
            // Names the offending fields, because the terminal-freeze guard below
            // refuses the same write on a closed stage with a per-field message and
            // callers rely on being told WHICH field was rejected.
            throw new Error(
              `quantityCompleted / quantityScrapped can only be reported on an in-progress stage (this one is ${String(stage.status)}). Use completeStage, which also enforces the started-quantity cap.`,
            );
          }
          const started = Number(stage.quantityStarted ?? 0);
          const completed = Number(data.quantityCompleted ?? 0);
          const scrapped = Number(data.quantityScrapped ?? 0);
          if (Number.isFinite(started) && started > 0 && completed + scrapped > started) {
            throw new Error(
              `Completed (${completed}) plus scrapped (${scrapped}) cannot exceed the started quantity (${started})`,
            );
          }
        },
      });
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
        const snap = await ctx.get(ref);
        const stage = snap.data();
        if (!stage) throw new Error('Production stage not found');

        if (isTerminalStageStatus(stage.status)) {
          const attempted = STAGE_ACTUAL_FIELDS.filter((field) => field in (data as Record<string, unknown>));
          if (attempted.length > 0) {
            throw new Error(
              `Cannot change ${attempted.join(', ')} on a ${String(stage.status)} production stage`,
            );
          }
        }

        const before = {
          status: stage.status ?? null,
          quantityStarted: stage.quantityStarted ?? 0,
          quantityCompleted: stage.quantityCompleted ?? 0,
          quantityScrapped: stage.quantityScrapped ?? 0,
          actualSetupTimeMinutes: stage.actualSetupTimeMinutes ?? null,
          actualRunTimeMinutes: stage.actualRunTimeMinutes ?? null,
          downtimeMinutes: stage.downtimeMinutes ?? null,
        };

        ctx.update(ref, {
          ...(data),
          updatedAt: serverTimestamp() as unknown as Date,
          updatedBy: ctx.userId,
        });

        return { before, fields: Object.keys(data as Record<string, unknown>) };
      },
      audit: {
        action: 'PRODUCTION_STAGE_UPDATED',
        resource: COLLECTIONS.PRODUCTION_STAGES,
        resourceId: id,
        metadata: ({ before, fields }) => ({ before, fields }),
      },
    });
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
      if (quantityStarted !== undefined) {
        assertFiniteNonNegative(quantityStarted, 'quantityStarted');
      }

      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
          const snap = await ctx.get(ref);
          const data = snap.data();
          if (!data) throw new Error('Production stage not found');
          if (data.status !== 'pending') {
            throw new Error('Only pending stages can be started');
          }

          const startedAt = new Date();
          assertNotInFuture(startedAt, 'Start date');
          // `scheduledDate` is a PLAN, not a floor: starting a stage early is a
          // normal shop-floor event and must not be refused. The only ordering
          // that is physically meaningful (completion after start) is checked on
          // completion.

          ctx.update(ref, {
            status: 'in_progress',
            startedAt: startedAt,
            assignedTo,
            assignedToName,
            quantityStarted: quantityStarted ?? 0,
            updatedAt: serverTimestamp() as unknown as Date,
            updatedBy: ctx.userId,
          });

          return { assignedTo: assignedTo ?? null, quantityStarted: quantityStarted ?? 0 };
        },
        audit: {
          action: 'PRODUCTION_STAGE_STARTED',
          resource: COLLECTIONS.PRODUCTION_STAGES,
          resourceId: id,
          metadata: ({ assignedTo, quantityStarted: started }) => ({ assignedTo, quantityStarted: started }),
        },
      });
    }

   async completeStage(
     id: string,
     quantityCompleted: number,
     quantityScrapped: number = 0,
    ): Promise<void> {
      await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
      assertFiniteNonNegative(quantityCompleted, 'quantityCompleted');
      assertFiniteNonNegative(quantityScrapped, 'quantityScrapped');

      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
          const snap = await ctx.get(ref);
          const data = snap.data();
          if (!data) throw new Error('Production stage not found');
          if (data.status !== 'in_progress') {
            throw new Error('Only in-progress stages can be completed');
          }

          // `quantityStarted` is 0 on a stage that was started without
          // recording a quantity, so it only caps the completion when the
          // stage actually carries a started quantity.
          const started = Number(data.quantityStarted ?? 0);
          if (Number.isFinite(started) && started > 0 && quantityCompleted + quantityScrapped > started) {
            throw new Error(
              `Completed (${quantityCompleted}) plus scrapped (${quantityScrapped}) cannot exceed the started quantity (${started})`,
            );
          }

          const completedAt = new Date();
          assertNotInFuture(completedAt, 'Completion date');
          assertOnOrAfter(completedAt, data.startedAt, 'Completion date', 'Start date');
          // Early completion (before the planned day) is a good outcome, not an
          // error, so `scheduledDate` is not a lower bound here.

          ctx.update(ref, {
            status: 'completed',
            completedAt: completedAt,
            quantityCompleted,
            quantityScrapped,
            updatedAt: serverTimestamp() as unknown as Date,
            updatedBy: ctx.userId,
          });

          return { quantityCompleted, quantityScrapped, quantityStarted: started };
        },
        audit: {
          action: 'PRODUCTION_STAGE_COMPLETED',
          resource: COLLECTIONS.PRODUCTION_STAGES,
          resourceId: id,
          metadata: ({ quantityCompleted: completed, quantityScrapped: scrapped, quantityStarted: started }) => ({
            quantityCompleted: completed,
            quantityScrapped: scrapped,
            quantityStarted: started,
          }),
        },
      });
    }

   async failStage(id: string, reason: string): Promise<void> {
      await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
      if (!reason || !reason.trim()) {
        throw new Error('A failure reason is required');
      }

      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
          const snap = await ctx.get(ref);
          const data = snap.data();
          if (!data) throw new Error('Production stage not found');
          if (isTerminalStageStatus(data.status)) {
            throw new Error(`Cannot fail a stage that is already ${String(data.status)}`);
          }

          const completedAt = new Date();
          assertNotInFuture(completedAt, 'Completion date');
          assertOnOrAfter(completedAt, data.startedAt, 'Completion date', 'Start date');

          ctx.update(ref, {
            status: 'failed',
            completedAt: completedAt,
            supervisorNotes: reason,
            updatedAt: serverTimestamp() as unknown as Date,
            updatedBy: ctx.userId,
          });

          return { reason, previousStatus: data.status as string };
        },
        audit: {
          action: 'PRODUCTION_STAGE_FAILED',
          resource: COLLECTIONS.PRODUCTION_STAGES,
          resourceId: id,
          metadata: ({ reason: failureReason, previousStatus }) => ({ reason: failureReason, previousStatus }),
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
          if (isTerminalStageStatus(data.status)) {
            throw new Error(`Cannot skip a stage that is already ${String(data.status)}`);
          }

          const completedAt = new Date();
          assertNotInFuture(completedAt, 'Completion date');
          assertOnOrAfter(completedAt, data.startedAt, 'Completion date', 'Start date');

          ctx.update(ref, {
            status: 'skipped',
            completedAt: completedAt,
            supervisorNotes: reason || 'Skipped',
            updatedAt: serverTimestamp() as unknown as Date,
            updatedBy: ctx.userId,
          });

          return { reason: reason || 'Skipped', previousStatus: data.status as string };
        },
        audit: {
          action: 'PRODUCTION_STAGE_SKIPPED',
          resource: COLLECTIONS.PRODUCTION_STAGES,
          resourceId: id,
          metadata: ({ reason: skipReason, previousStatus }) => ({ reason: skipReason, previousStatus }),
        },
      });
    }

   async recordDowntime(id: string, minutes: number, reason: string): Promise<void> {
      await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
      assertFiniteNonNegative(minutes, 'Downtime minutes');
      if (!reason || !reason.trim()) {
        throw new Error('A downtime reason is required');
      }

      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.PRODUCTION_STAGES, id);
          const snap = await ctx.get(ref);
          const data = snap.data();
          if (!data) throw new Error('Production stage not found');
          if (data.status !== 'in_progress') {
            throw new Error('Downtime can only be recorded while a stage is in progress');
          }

          const previous = Number(data.downtimeMinutes ?? 0);
          const total = previous + minutes;

          ctx.update(ref, {
            downtimeMinutes: total,
            downtimeReason: reason,
            updatedAt: serverTimestamp() as unknown as Date,
            updatedBy: ctx.userId,
          });

          return { minutes, previousDowntimeMinutes: previous, downtimeMinutes: total, reason };
        },
        audit: {
          action: 'PRODUCTION_STAGE_DOWNTIME_RECORDED',
          resource: COLLECTIONS.PRODUCTION_STAGES,
          resourceId: id,
          metadata: ({ minutes: added, previousDowntimeMinutes, downtimeMinutes, reason: downtimeNote }) => ({
            minutes: added,
            previousDowntimeMinutes,
            downtimeMinutes,
            reason: downtimeNote,
          }),
        },
      });
    }

  /**
   * M4: progress is quantity-based, not merely "how many stages are closed".
   * A stage only reaches `completed` when it has absorbed the order's whole
   * quantity, so a count of closed stages reported 0% for the entire working
   * life of a partially completed order. Each stage contributes the share of the
   * order quantity it has completed, and the order's progress is the mean of
   * those shares. Falls back to the closed-stage ratio when the order document
   * carries no positive quantity.
   */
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
    if (totalStages === 0) {
      return { totalStages, completedStages, currentStage, progressPercent: 0 };
    }

    const order = await this.productionOrders.getById(productionOrderId);
    const orderQuantity = order?.quantity ?? 0;
    if (!(orderQuantity > 0)) {
      return {
        totalStages,
        completedStages,
        currentStage,
        progressPercent: Math.round((completedStages / totalStages) * 100),
      };
    }

    const shares = stages.map((stage) => {
      const done = stage.quantityCompleted ?? 0;
      if (stage.status === 'completed') return 1;
      return Math.min(1, Math.max(0, done / orderQuantity));
    });
    const progressPercent = Math.round(
      (shares.reduce((sum, share) => sum + share, 0) / totalStages) * 100,
    );
    return { totalStages, completedStages, currentStage, progressPercent };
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
