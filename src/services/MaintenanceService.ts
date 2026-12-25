import { Permissions } from '../constants/permissions';
import { where, Timestamp, serverTimestamp, doc, deleteField } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { accountingSettingsService } from './AccountingService';
import { aggregatePartsUsed } from './sparePartConsumption';
import { COLLECTIONS } from '../constants/collections';
import { resolveConfiguredBaseCurrency } from '../lib/currency';
import { assertNotInFuture, assertOnOrAfter } from './dateCompatibility';
import { assertParentExists, assertNoExistingClaim } from './parentDocument';
import type {
  MaintenancePlan,
  MaintenancePlanCreate,
  MaintenancePlanUpdate,
  MaintenanceWorkOrder,
  MaintenanceWorkOrderCreate,
  MaintenanceWorkOrderScheduledEdit,
  MaintenanceWorkOrderTask,
  MaintenanceMetrics,
  MaintenanceWorkOrderIdentity,
  MaintenanceGenerationResult,
  MaintenanceGenerationFailure,
} from '../types/firebase/maintenance';
import type { Asset, AssetStatus } from '../types/firebase/assets';

const HOURS_PER_MS = 1 / 3_600_000;
const OPEN_STATUSES = ['scheduled', 'in_progress'];
const DISPLAY_SLICE_LIMIT = 100;
const DOWNTIME_TOLERANCE_MINUTES = 0.000001;
const CORRECTIVE_TYPES = ['corrective', 'emergency'];

function toDate(value: unknown): Date | null {
  if (value == null) return null;
  const candidate = value as { toDate?: () => Date };
  if (typeof candidate.toDate === 'function') return candidate.toDate();
  const parsed = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Legacy documents stored some numerics as strings, so every sum in the
 * metrics coerces instead of concatenating ('0' + '25' === '025') or
 * producing NaN in the UI.
 */
function toFiniteNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toFiniteNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function requireNonNegative(value: unknown, field: string): number {
  const parsed = toFiniteNumberOrNull(value);
  if (parsed === null) {
    throw new Error(`Invalid ${field}: must be a finite number`);
  }
  if (parsed < 0) {
    throw new Error(`Invalid ${field}: must not be negative`);
  }
  return parsed;
}

function requireScheduledDate(value: unknown): Date {
  if (value == null || (typeof value === 'string' && value.trim() === '')) {
    throw new Error('A scheduled date is required');
  }
  const parsed = toDate(value);
  if (!parsed) {
    throw new Error('Invalid scheduledDate: must be a valid date');
  }
  return parsed;
}

function sanitizeDocKey(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 80) || 'plan';
}

export class MaintenanceService {
  readonly plans: BaseService<MaintenancePlan>;
  readonly workOrders: BaseService<MaintenanceWorkOrder>;
  readonly assets: BaseService<Asset>;

  constructor() {
    this.plans = new BaseService<MaintenancePlan>(COLLECTIONS.MAINTENANCE_PLANS);
    this.workOrders = new BaseService<MaintenanceWorkOrder>(COLLECTIONS.MAINTENANCE_WORK_ORDERS);
    this.assets = new BaseService<Asset>(COLLECTIONS.ASSETS);
  }

  // ── Plans ────────────────────────────────────────────────────────────────────

  async createPlan(data: MaintenancePlanCreate): Promise<MaintenancePlan> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    const planNumber = await documentNumberService.next('MP');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.MAINTENANCE_PLANS));
        const docData: MaintenancePlan = {
          ...data,
          id: ref.id,
          planNumber,
          tasks: data.tasks.map((t, i) => ({ ...t, id: `task-${i + 1}` })),
          isActive: true,
          workOrdersGenerated: 0,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return docData;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.MAINTENANCE_PLANS,
        resourceId: (r) => r.id,
        metadata: { planNumber, assetName: data.assetName },
      },
    });
  }

  /**
   * Edits a plan's scheduling content. The active/inactive transition is NOT
   * part of this patch: `isActive` is stripped and only `togglePlanActive`
   * may flip it, so a stale edit dialog can never reactivate a stopped plan.
   */
  async updatePlan(id: string, data: MaintenancePlanUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    const patch: Record<string, unknown> = { ...data };
    delete patch.isActive;
    if (Object.keys(patch).length === 0) {
      throw new Error('No maintenance plan changes to save');
    }
    if (patch.estimatedDurationMinutes !== undefined) {
      patch.estimatedDurationMinutes = requireNonNegative(patch.estimatedDurationMinutes, 'estimatedDurationMinutes');
    }
    if (patch.hoursInterval !== undefined) {
      patch.hoursInterval = requireNonNegative(patch.hoursInterval, 'hoursInterval');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_PLANS, id);
        const snap = await ctx.get(ref);
        if (!snap.exists()) throw new Error('Maintenance plan not found');
        const before = snap.data() as MaintenancePlan;
        ctx.update(ref, { ...patch, updatedAt: serverTimestamp() });
        return { before, after: { ...before, ...patch } };
      },
      audit: {
        action: 'update',
        resource: COLLECTIONS.MAINTENANCE_PLANS,
        resourceId: () => id,
        metadata: ({ before, after }) => ({ fields: Object.keys(patch), before, after }),
      },
    });
  }

  async togglePlanActive(id: string, isActive: boolean): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_PLANS, id);
        ctx.update(ref, { isActive, updatedAt: serverTimestamp() });
      },
      audit: { action: isActive ? 'activate' : 'deactivate', resource: COLLECTIONS.MAINTENANCE_PLANS, resourceId: () => id },
    });
  }

  /**
   * Manual generation for one plan (the "create work order" action on the plan).
   * Refuses inactive plans, but does not require the plan to be due — a planner
   * may raise the order early.
   */
  async generateWorkOrder(planId: string): Promise<MaintenanceWorkOrder> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    const plan = await this.plans.getById(planId);
    if (!plan) throw new Error('Maintenance plan not found');
    const assetHours = plan.frequency === 'hours_based'
      ? await this.resolveAssetHours(plan.assetId)
      : undefined;
    const created = await this.createWorkOrderFromPlan(planId, { enforceDueDate: false, assetHours });
    if (!created) {
      throw new Error('A work order already exists for this maintenance cycle');
    }
    return created;
  }

  /**
   * Generation for one plan's due cycle. Returns null when the plan is not due
   * (any more) or the cycle was already generated — the due check, the
   * "cycle not yet generated" check and the plan's counter/schedule update all
   * happen inside one transaction on the freshly-read plan, so two concurrent
   * sweeps cannot both create a work order for the same cycle: the second one
   * loses the write conflict, retries, re-reads the advanced plan and returns
   * null.
   */
  async generatePlanCycle(
    planId: string,
    options: { asOf: Date; assetHours?: number },
  ): Promise<MaintenanceWorkOrder | null> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    return this.createWorkOrderFromPlan(planId, {
      enforceDueDate: true,
      asOf: options.asOf,
      assetHours: options.assetHours,
    });
  }

  /**
   * The recurrence anchor a plan sits at: the scheduled date it owes for
   * calendar plans, the meter watermark for hours_based plans, 0 for a plan
   * that has never been scheduled. Paired with the plan id it forms the
   * deterministic work-order document id, so one plan cycle can only ever
   * produce one work order document.
   */
  private static cycleAnchor(plan: MaintenancePlan): number {
    if (plan.frequency === 'hours_based') return toFiniteNumber(plan.lastGeneratedHours);
    const next = toDate(plan.nextScheduledDate);
    if (next) return next.getTime();
    const last = toDate(plan.lastGeneratedDate);
    if (last) return last.getTime();
    return 0;
  }

  private static cycleKey(planId: string, anchor: number): string {
    return `pm-${sanitizeDocKey(planId)}-${anchor}`;
  }

  /** A legacy plan written before the counter existed counts as 0, never NaN. */
  private static currentCounter(plan: MaintenancePlan): number {
    const counter = toFiniteNumberOrNull(plan.workOrdersGenerated);
    return counter === null || counter < 0 ? 0 : counter;
  }

  private async createWorkOrderFromPlan(
    planId: string,
    options: { enforceDueDate: boolean; asOf?: Date; assetHours?: number },
  ): Promise<MaintenanceWorkOrder | null> {
    // documentNumberService runs its own transaction, so the number is drawn
    // before this one starts (never inside a pending transaction).
    const woNumber = await documentNumberService.next('WO', COLLECTIONS.MAINTENANCE_WORK_ORDERS);

    return runBusinessTransaction({
      operation: async (ctx) => {
        const planRef = ctx.docRef(COLLECTIONS.MAINTENANCE_PLANS, planId);
        const planSnap = await ctx.get(planRef);
        const plan = planSnap.data() as MaintenancePlan | undefined;
        if (!plan) throw new Error('Maintenance plan not found');
        if (!plan.isActive) {
          throw new Error('Cannot generate a work order from an inactive maintenance plan');
        }

        const anchor = MaintenanceService.cycleAnchor(plan);
        const asOf = options.asOf ?? new Date();
        if (options.enforceDueDate && !MaintenanceService.isPlanDue(plan, asOf, options.assetHours)) {
          return null;
        }

        // Deterministic id for a due cycle: re-generating the same cycle
        // resolves to the same document instead of a second work order.
        const cycleRef = options.enforceDueDate
          ? ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, MaintenanceService.cycleKey(planId, anchor))
          : doc(ctx.collectionRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS));
        let ref = cycleRef;

        // READ phase — the cycle check precedes every write.
        if (options.enforceDueDate) {
          const existing = await ctx.get(cycleRef);
          if (existing.exists()) {
            const existingStatus = (existing.data() as MaintenanceWorkOrder | undefined)?.status;
            if (existingStatus && OPEN_STATUSES.includes(existingStatus as 'scheduled' | 'in_progress')) {
              return null;
            }
            // A cancelled or completed document for this cycle is history: the
            // cycle was handed back, so the re-offered cycle gets its own work
            // order instead of overwriting the record of the cancelled one.
            ref = doc(ctx.collectionRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS));
          }
        }

        const tasks: MaintenanceWorkOrderTask[] = (plan.tasks ?? []).map((t) => ({
          id: t.id,
          description: t.description,
          stepNumber: t.stepNumber,
          isCompleted: false,
        }));

        const scheduledDate = toDate(plan.nextScheduledDate) ?? new Date();
        assertNotInFuture(scheduledDate, 'Scheduled date');
        assertOnOrAfter(scheduledDate, plan.nextScheduledDate, 'Scheduled date', 'Plan next scheduled date');
        const docData: MaintenanceWorkOrder = {
          id: ref.id,
          workOrderNumber: woNumber,
          title: `${plan.maintenanceType.charAt(0).toUpperCase() + plan.maintenanceType.slice(1)} — ${plan.assetName}`,
          maintenanceType: plan.maintenanceType,
          priority: 'medium',
          status: 'scheduled',
          assetId: plan.assetId,
          assetTag: plan.assetTag,
          assetName: plan.assetName,
          maintenancePlanId: planId,
          planCycleAnchor: anchor,
          ...(plan.lastGeneratedDate ? { planPreviousLastGeneratedDate: plan.lastGeneratedDate } : {}),
          scheduledDate: Timestamp.fromDate(scheduledDate),
          estimatedDurationMinutes: requireNonNegative(plan.estimatedDurationMinutes, 'estimatedDurationMinutes'),
          tasks,
          assignedTo: plan.assignedTo,
          assignedToName: plan.assignedToName,
          partsUsed: [],
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };

        // Recurrence is anchored on the schedule the order was raised for, not
        // on "now", so an overdue plan cannot silently slip a whole cycle.
        const nextDue = MaintenanceService.computeNextDue(plan, scheduledDate);
        if (plan.frequency !== 'hours_based' && nextDue === null) {
          throw new Error(
            `Unsupported maintenance frequency "${plan.frequency}" on plan ${plan.planNumber}: ` +
              'set a supported frequency so the next due date can advance',
          );
        }

        // WRITE phase — the counter is read from the plan inside this same
        // transaction, so concurrent generations cannot lose an increment.
        ctx.set(ref, docData);
        ctx.update(planRef, {
          workOrdersGenerated: MaintenanceService.currentCounter(plan) + 1,
          lastGeneratedDate: Timestamp.now(),
          ...(nextDue ? { nextScheduledDate: Timestamp.fromDate(nextDue) } : {}),
          ...(options.assetHours != null ? { lastGeneratedHours: options.assetHours } : {}),
          updatedAt: serverTimestamp(),
        });

        return docData;
      },
      audit: {
        action: 'generate_work_order',
        resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS,
        resourceId: (r) => r?.id ?? '',
        metadata: { planId, woNumber },
      },
    });
  }

  private static computeNextDue(plan: MaintenancePlan, anchor: Date): Date | null {
    if (plan.frequency === 'hours_based') return null;
    const d = new Date(anchor);
    switch (plan.frequency) {
      case 'daily': d.setDate(d.getDate() + 1); break;
      case 'weekly': d.setDate(d.getDate() + 7); break;
      case 'biweekly': d.setDate(d.getDate() + 14); break;
      case 'monthly': d.setMonth(d.getMonth() + 1); break;
      case 'quarterly': d.setMonth(d.getMonth() + 3); break;
      case 'semiannual': d.setMonth(d.getMonth() + 6); break;
      case 'annual': d.setFullYear(d.getFullYear() + 1); break;
      default: return null;
    }
    return d;
  }

  private static isPlanDue(plan: MaintenancePlan, asOf: Date, assetHours?: number): boolean {
    if (!plan.isActive) return false;
    if (plan.frequency === 'hours_based') {
      if (plan.hoursInterval == null || assetHours == null) return false;
      return assetHours - toFiniteNumber(plan.lastGeneratedHours) >= plan.hoursInterval;
    }
    const next = toDate(plan.nextScheduledDate);
    if (!next) return true;
    return next.getTime() <= asOf.getTime();
  }

  private async resolveAssetHours(assetKey: string): Promise<number | undefined> {
    const direct = await this.assets.getById(assetKey).catch(() => null);
    if (direct && typeof direct.operatingHours === 'number') return direct.operatingHours;
    const byTag = await this.assets
      .query({ constraints: [where('assetTag', '==', assetKey)], limitCount: 1 })
      .catch(() => [] as Asset[]);
    const hours = byTag[0]?.operatingHours;
    return typeof hours === 'number' ? hours : undefined;
  }

  /**
   * The UI captures the asset as free text, so a work order's assetId may be a
   * tag rather than a document id. Resolves tag -> doc id; null when the value
   * matches no asset record.
   */
  private async resolveAssetDocId(assetKey: string): Promise<string | null> {
    const direct = await this.assets.getById(assetKey).catch(() => null);
    if (direct) return direct.id;
    const byTag = await this.assets
      .query({ constraints: [where('assetTag', '==', assetKey)], limitCount: 1 })
      .catch(() => [] as Asset[]);
    return byTag[0]?.id ?? null;
  }

  /**
   * Auto-generate work orders for all due plans. Idempotent — the due check
   * and the per-cycle "already generated" check run inside the work order's
   * own transaction, so a plan with an open work order, a plan whose cycle is
   * already done and a plan concurrently swept elsewhere all produce nothing.
   * Per-plan failures are reported in the result instead of being swallowed.
   */
  async generateDueWorkOrders(asOf: Date = new Date()): Promise<MaintenanceGenerationResult> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    const actualPlans = await this.listPlans({ isActive: true, limit: 200 });

    const created: MaintenanceWorkOrder[] = [];
    const skippedPlans: string[] = [];
    const failures: MaintenanceGenerationFailure[] = [];
    const assetHoursCache = new Map<string, number | undefined>();
    for (const plan of actualPlans) {
      try {
        let assetHours: number | undefined;
        if (plan.frequency === 'hours_based') {
          if (!assetHoursCache.has(plan.assetId)) {
            assetHoursCache.set(plan.assetId, await this.resolveAssetHours(plan.assetId));
          }
          assetHours = assetHoursCache.get(plan.assetId);
        }
        if (!MaintenanceService.isPlanDue(plan, asOf, assetHours)) {
          skippedPlans.push(plan.planNumber);
          continue;
        }
        // Cheap pre-filter only: it can skip a plan that is no longer due to
        // generate, never create a duplicate. The authoritative due + cycle
        // checks live inside generatePlanCycle's transaction.
        //
        // Read shape: ONE equality on `maintenancePlanId` (automatic
        // single-field index) plus a browser-side status test. Pairing
        // `maintenancePlanId` with a `status in [...]` equality needs the
        // `maintenance_work_orders(maintenancePlanId, status)` composite, which
        // is declared in `firestore.indexes.json` but was never deployed, so the
        // query failed and every due plan raised a generation failure. A plan
        // owns only a handful of work orders, so filtering them here is cheap.
        const planWorkOrders = await this.workOrders.query({
          constraints: [where('maintenancePlanId', '==', plan.id)],
        });
        const open = planWorkOrders.filter((wo) => (OPEN_STATUSES as readonly string[]).includes(wo.status));
        if (open.length > 0) {
          skippedPlans.push(plan.planNumber);
          continue;
        }
        const workOrder = await this.generatePlanCycle(plan.id, { asOf, assetHours });
        if (workOrder) {
          created.push(workOrder);
        } else {
          skippedPlans.push(plan.planNumber);
        }
      } catch (e) {
        failures.push({
          planId: plan.id,
          planNumber: plan.planNumber,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    }
    return { created, evaluatedPlans: actualPlans.length, skippedPlans, failures };
  }

  // ── Work Orders ──────────────────────────────────────────────────────────────

  async createWorkOrder(data: MaintenanceWorkOrderCreate): Promise<MaintenanceWorkOrder> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    const scheduledDate = requireScheduledDate(data.scheduledDate);
    const estimatedDurationMinutes = requireNonNegative(
      data.estimatedDurationMinutes,
      'estimatedDurationMinutes',
    );
    if (!data.title || !data.title.trim()) {
      throw new Error('A title is required');
    }

    const woNumber = await documentNumberService.next('WO', COLLECTIONS.MAINTENANCE_WORK_ORDERS);

    return runBusinessTransaction({
      operation: async (ctx) => {
        await assertParentExists(ctx, COLLECTIONS.ASSETS, data.assetId, 'Asset');
        const existingWorkOrders = await this.workOrders.query({
          constraints: [where('assetId', '==', data.assetId)],
        });
        assertNoExistingClaim(
          existingWorkOrders,
          (wo) => !['completed', 'cancelled'].includes(wo.status),
          'Asset already has an open work order',
        );
        if (data.workCenterId) {
          await assertParentExists(ctx, COLLECTIONS.WORK_CENTERS, data.workCenterId, 'Work center');
        }
        if (data.maintenancePlanId) {
          await assertParentExists(ctx, COLLECTIONS.MAINTENANCE_PLANS, data.maintenancePlanId, 'Maintenance plan');
        }

        const ref = doc(ctx.collectionRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS));
        const tasks: MaintenanceWorkOrderTask[] = (data.tasks ?? []).map((t, i) => ({
          description: t.description,
          stepNumber: t.stepNumber,
          id: `task-${i + 1}`,
          isCompleted: false,
        }));

        assertNotInFuture(scheduledDate, 'Scheduled date');
        const docData: MaintenanceWorkOrder = {
          ...data,
          id: ref.id,
          workOrderNumber: woNumber,
          status: 'scheduled',
          tasks,
          scheduledDate: Timestamp.fromDate(scheduledDate),
          estimatedDurationMinutes,
          partsUsed: [],
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return docData;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS,
        resourceId: (r) => r.id,
        metadata: { woNumber, assetName: data.assetName },
      },
    });
  }

  /**
   * Reschedules / reassigns / re-edits a work order that has not started yet.
   * A started order is the record of what actually happened, so anything past
   * `scheduled` is refused rather than silently rewritten.
   */
  async updateWorkOrder(id: string, data: MaintenanceWorkOrderScheduledEdit): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    const patch: Record<string, unknown> = {};
    if (data.title !== undefined) {
      if (!data.title.trim()) throw new Error('Invalid title: must not be blank');
      patch.title = data.title.trim();
    }
    if (data.description !== undefined) patch.description = data.description;
    if (data.priority !== undefined) patch.priority = data.priority;
    if (data.scheduledDate !== undefined) {
      patch.scheduledDate = Timestamp.fromDate(requireScheduledDate(data.scheduledDate));
    }
    if (data.estimatedDurationMinutes !== undefined) {
      patch.estimatedDurationMinutes = requireNonNegative(
        data.estimatedDurationMinutes,
        'estimatedDurationMinutes',
      );
    }
    if (data.tasks !== undefined) {
      patch.tasks = data.tasks.map((t, i) => ({
        description: t.description,
        stepNumber: t.stepNumber,
        id: `task-${i + 1}`,
        isCompleted: false,
      }));
    }
    if (data.assignedTo !== undefined) patch.assignedTo = data.assignedTo;
    if (data.assignedToName !== undefined) patch.assignedToName = data.assignedToName;
    if (Object.keys(patch).length === 0) {
      throw new Error('No work order changes to save');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, id);
        const snap = await ctx.get(ref);
        const before = snap.data() as MaintenanceWorkOrder | undefined;
        if (!before) throw new Error('Work order not found');
        if (before.status !== 'scheduled') {
          throw new Error('Only scheduled work orders can be edited');
        }
        ctx.update(ref, { ...patch, updatedAt: serverTimestamp() });
        return { before, after: { ...before, ...patch } };
      },
      audit: {
        action: 'update',
        resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS,
        resourceId: () => id,
        metadata: ({ before, after }) => ({ fields: Object.keys(patch), before, after }),
      },
    });
  }

   /**
    * Starting a work order takes the asset out of production: corrective and
    * emergency work marks it broken down, planned work marks it in
    * maintenance. An asset that is not currently active (a user parked it as
    * inactive or retired it) is left alone.
    */
   async startWorkOrder(id: string): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

     const existing = await this.workOrders.getById(id);
     if (!existing) throw new Error('Work order not found');
     const assetDocId = await this.resolveAssetDocId(existing.assetId);
     const inServiceStatus: AssetStatus = CORRECTIVE_TYPES.includes(existing.maintenanceType)
       ? 'breakdown'
       : 'maintenance';

await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, id);
          const snap = await ctx.get(ref);
          const data = snap.data() as MaintenanceWorkOrder | undefined;
          if (!data) throw new Error('Work order not found');
          if (data.status !== 'scheduled') {
            throw new Error('Only scheduled work orders can be started');
          }

          // READ phase — the asset snapshot is read before the first write.
          const assetRef = assetDocId ? ctx.docRef(COLLECTIONS.ASSETS, assetDocId) : null;
          const assetSnap = assetRef ? await ctx.get(assetRef) : null;
          const assetStatus = assetSnap?.data()?.status as AssetStatus | undefined;

          // Date guards before first write
          const startedDate = Timestamp.now();
          assertNotInFuture(startedDate, 'Start date');
          assertOnOrAfter(startedDate, data.scheduledDate, 'Start date', 'Scheduled date');

          // WRITE phase
          ctx.update(ref, {
            status: 'in_progress',
            startedDate,
            updatedAt: serverTimestamp(),
          });
         if (assetRef && assetStatus === 'active') {
           ctx.update(assetRef, { status: inServiceStatus, updatedAt: serverTimestamp() });
         }
       },
       audit: {
         action: 'start',
         resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS,
         resourceId: () => id,
         metadata: { assetStatus: inServiceStatus },
       },
     });
   }

   async completeWorkOrder(
     id: string,
     params: {
       completionNotes?: string;
       actualCost?: number;
       downtimeHours?: number;
       partsUsed?: MaintenanceWorkOrder['partsUsed'];
       actualDurationMinutes?: number;
     },
   ): Promise<void> {
     const authCtx = await AuthorizationService.requireAllPermissions([
       Permissions.ASSETS_WRITE,
       Permissions.MAINTENANCE_WRITE,
     ]);

      // Validated before anything is written, so a bad number never leaves a
      // half-completed work order behind.
      const actualCost = params.actualCost !== undefined
        ? requireNonNegative(params.actualCost, 'actualCost')
        : undefined;
      const downtimeHours = params.downtimeHours !== undefined
        ? requireNonNegative(params.downtimeHours, 'downtimeHours')
        : undefined;
      const actualDurationMinutes = params.actualDurationMinutes !== undefined
        ? requireNonNegative(params.actualDurationMinutes, 'actualDurationMinutes')
        : undefined;
      if (
        downtimeHours !== undefined
        && actualDurationMinutes !== undefined
        && downtimeHours * 60 > actualDurationMinutes + DOWNTIME_TOLERANCE_MINUTES
      ) {
        throw new Error(
          `Invalid downtimeHours: ${downtimeHours}h of downtime cannot exceed the recorded ` +
            `duration of ${actualDurationMinutes} minutes`,
        );
      }

      const wo = await this.workOrders.getById(id);
      if (!wo) throw new Error('Work order not found');
      if (wo.createdBy && wo.createdBy === authCtx.userId) {
        throw new Error('Cannot complete a work order you created');
      }

      const partsUsed = aggregatePartsUsed(params.partsUsed ?? []);

      // The UI captures the asset as free-text tag, so wo.assetId may be a tag
      // rather than a document id. Resolved up front; when it resolves to
      // nothing the maintenance-date touch below is skipped instead of failing
      // the whole completion on a missing asset record.
      const assetDocId = await this.resolveAssetDocId(wo.assetId);

      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, id);
          const snap = await ctx.get(ref);
          const data = snap.data() as MaintenanceWorkOrder | undefined;
          if (!data) throw new Error('Work order not found');
          if (data.status !== 'in_progress') {
            throw new Error('Only in-progress work orders can be completed');
          }

          // Date guards before first write
          const completedDate = Timestamp.now();
          assertNotInFuture(completedDate, 'Completion date');
          assertOnOrAfter(completedDate, data.startedDate, 'Completion date', 'Start date');
          assertOnOrAfter(completedDate, data.scheduledDate, 'Completion date', 'Scheduled date');

          // Negative-stock policy: GLOBAL ONLY, by design.
          //
          // Every other stock-consuming path resolves through
          // `InventoryTransactionService.resolveNegativeStockAllowed`, which
          // honours a per-warehouse override. Maintenance deliberately does not,
          // because spare parts are not warehouse-scoped in the current data
          // model: a `SparePart` carries no `warehouseId`, so its stock is a
          // single aggregate with no per-warehouse balance for an override to
          // govern. There is nothing for a warehouse policy to select between.
          //
          // This is a deliberate MODEL limitation, not an oversight and not a
          // bug — adding a warehouse dimension to `SparePart` would change the
          // data model, the stock representation and every read that aggregates
          // spare-part stock. Out of scope for the negative-stock policy work.
          //
          // The check itself is fail-closed: `=== true` means only an explicit
          // `true` permits going negative, so a missing or unreadable settings
          // document denies. Do NOT "fix" the asymmetry with the other paths by
          // calling `resolveNegativeStockAllowed` here until `SparePart` is
          // actually warehouse-scoped — there is a guard test that asserts this
          // path stays global-only, and it is deliberate.
          const settingsRef = ctx.docRef(COLLECTIONS.SETTINGS, 'general');
          const settingsSnap = await ctx.get(settingsRef);
          const settings = settingsSnap.data();
          const allowNegativeStock = settings?.allowNegativeStock === true;

          // READ phase — every transactional read happens before the first
          // write (the real client SDK rejects read-after-write inside a
          // transaction); previously each loop iteration read after the
          // previous iteration's write, which fails with 2+ parts used.
          const partReads = await Promise.all(
            partsUsed.map(async (part) => {
              // A line with no sparePartId is a free-text cost line (M3): it
              // keeps the submitted cost but never touches stock. The write
              // phase below skips it via `!part.sparePartId || !partData`.
              if (!part.sparePartId) return { part, partData: null };
              const partSnap = await ctx.get(ctx.docRef(COLLECTIONS.SPARE_PARTS, part.sparePartId));
              return { part, partData: partSnap.data() };
            })
          );
          const assetRef = assetDocId ? ctx.docRef(COLLECTIONS.ASSETS, assetDocId) : null;
          const assetSnap = assetRef ? await ctx.get(assetRef) : null;

          // WRITE phase — no ctx.get beyond this point.
          // Validate and deduct spare-part stock for each consumed part. The
          // cost written to the work order and the usage trail comes from the
          // part document, never from the numbers the client sent.
          const resolvedParts: MaintenanceWorkOrder['partsUsed'] = [];
          for (const { part, partData } of partReads) {
            if (part.sparePartId && !partData) {
              throw new Error(`Spare part not found: ${part.sparePartId}`);
            }
            const unitCost = requireNonNegative(
              part.sparePartId ? partData?.unitCost : part.unitCost,
              `unitCost of spare part ${part.sparePartCode}`,
            );
            const totalCost = unitCost * part.quantity;
            resolvedParts.push({ ...part, unitCost, totalCost });

            if (!part.sparePartId || !partData) continue;

            const currentStock = toFiniteNumber(partData.stockQuantity);
            if (!allowNegativeStock && currentStock < part.quantity) {
              throw new Error(
                `Insufficient stock for spare part ${part.sparePartCode}: have ${currentStock}, need ${part.quantity}`,
              );
            }

            // Deduct stock atomically within the transaction
            ctx.update(ctx.docRef(COLLECTIONS.SPARE_PARTS, part.sparePartId), {
              stockQuantity: currentStock - part.quantity,
              updatedAt: serverTimestamp(),
            });

            // Create spare_part_usage record for audit trail — use resolved
            // doc id, not the free-text tag that the UI stored in assetId.
            const usageRef = doc(ctx.collectionRef(COLLECTIONS.SPARE_PART_USAGE));
            ctx.set(usageRef, {
              id: usageRef.id,
              sparePartId: part.sparePartId,
              sparePartCode: part.sparePartCode,
              sparePartName: part.sparePartName,
              workOrderId: id,
              workOrderNumber: data.workOrderNumber,
              assetId: assetDocId ?? data.assetId,
              assetName: data.assetName,
             quantityUsed: part.quantity,
             unitCost,
             totalCost,
             usedBy: ctx.userId,
             usedByName: ctx.userEmail,
             createdBy: ctx.userId,
             createdAt: Timestamp.now(),
             updatedAt: Timestamp.now(),
           });
          }

// Update work order status
          ctx.update(ref, {
            status: 'completed',
            completedDate,
            completionNotes: params.completionNotes,
            actualCost,
            downtimeHours,
            partsUsed: resolvedParts,
            actualDurationMinutes,
            updatedAt: serverTimestamp(),
          });

          // Update asset maintenance dates and put the asset back in service
          // (best-effort: skipped when the free-text tag resolves to no asset
          // record — see assetDocId above).
          if (assetRef) {
            const assetUpdate: Record<string, unknown> = { updatedAt: serverTimestamp() };
            if (data.maintenanceType === 'preventive') {
              assetUpdate.lastPreventiveMaintenance = Timestamp.now();
            } else {
              assetUpdate.lastCorrectiveMaintenance = Timestamp.now();
            }
            const assetStatus = assetSnap?.data()?.status as AssetStatus | undefined;
            if (assetStatus === 'maintenance' || assetStatus === 'breakdown') {
              assetUpdate.status = 'active';
            }
            ctx.update(assetRef, assetUpdate);
          }
       },
       audit: {
         action: 'complete',
         resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS,
         resourceId: () => id,
         metadata: { actualCost, downtimeHours, actualDurationMinutes },
       },
     });
   }

   async recordTaskProgress(
     id: string,
     taskId: string,
     params: { isCompleted: boolean; notes?: string },
   ): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Work order not found');
         if (data.status !== 'in_progress') {
           throw new Error('Tasks can only be recorded on in-progress work orders');
         }
         const tasks = (data.tasks ?? []) as MaintenanceWorkOrderTask[];
         if (!tasks.some((t) => t.id === taskId)) {
           throw new Error(`Task not found on work order: ${taskId}`);
         }
         const at = Timestamp.now();
         const next = tasks.map((task) => {
           if (task.id !== taskId) return task;
           const updated: MaintenanceWorkOrderTask = { ...task, isCompleted: params.isCompleted };
           if (params.isCompleted) {
             updated.completedBy = ctx.userId;
             updated.completedAt = at;
           } else {
             delete updated.completedBy;
             delete updated.completedAt;
           }
           if (params.notes !== undefined) updated.notes = params.notes;
           return updated;
         });
         ctx.update(ref, { tasks: next, updatedAt: serverTimestamp() });
       },
       audit: {
         action: 'record_task',
         resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS,
         resourceId: () => id,
         metadata: { taskId, isCompleted: params.isCompleted },
       },
     });
   }

   /**
    * Cancelling an order that was generated from a plan hands the cycle back:
    * the plan's counter, lastGeneratedDate and nextScheduledDate (or the
    * hours_based watermark) are rolled back to the state the order was raised
    * from, so the next sweep re-offers that same cycle instead of silently
    * skipping it for a whole interval.
    */
   async cancelWorkOrder(id: string): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, id);
         const snap = await ctx.get(ref);
         const data = snap.data() as MaintenanceWorkOrder | undefined;
         if (!data) throw new Error('Work order not found');
         if (data.status === 'completed') {
           throw new Error('Cannot cancel a completed work order');
         }

         // READ phase — the plan snapshot is read before the first write.
         const planRef = data.maintenancePlanId
           ? ctx.docRef(COLLECTIONS.MAINTENANCE_PLANS, data.maintenancePlanId)
           : null;
         const planSnap = planRef ? await ctx.get(planRef) : null;
         const plan = planSnap?.data() as MaintenancePlan | undefined;

         // WRITE phase
         ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });

         if (!planRef || !plan || typeof data.planCycleAnchor !== 'number') {
           return { planId: undefined as string | undefined, rolledBack: false };
         }

         const anchor = data.planCycleAnchor;
         const planUpdate: Record<string, unknown> = {
           workOrdersGenerated: Math.max(0, MaintenanceService.currentCounter(plan) - 1),
           updatedAt: serverTimestamp(),
         };
         // lastGeneratedDate is informational, so it is only rewritten when the
         // order recorded a previous one. Deleting it in the same write as an
         // hours_based watermark trips a rules-engine evaluation error, and
         // leaving the stamp of a cancelled generation is better than failing
         // the whole rollback.
         if (data.planPreviousLastGeneratedDate) {
           planUpdate.lastGeneratedDate = data.planPreviousLastGeneratedDate;
         }
         if (plan.frequency === 'hours_based') {
           planUpdate.lastGeneratedHours = anchor;
         } else {
           planUpdate.nextScheduledDate = anchor > 0 ? Timestamp.fromDate(new Date(anchor)) : deleteField();
         }
         ctx.update(planRef, planUpdate);
         return { planId: data.maintenancePlanId, rolledBack: true };
       },
       audit: {
         action: 'cancel',
         resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS,
         resourceId: () => id,
         metadata: (r) => ({ planId: r.planId, planCycleRolledBack: r.rolledBack }),
       },
     });
   }

  async listWorkOrders(filters: {
    status?: string;
    maintenanceType?: string;
    priority?: string;
    assetId?: string;
    assignedTo?: string;
    limit?: number;
  } = {}) {
    const constraints = [];
    if (filters.status) constraints.push(where('status', '==', filters.status));
    if (filters.maintenanceType) constraints.push(where('maintenanceType', '==', filters.maintenanceType));
    if (filters.priority) constraints.push(where('priority', '==', filters.priority));
    if (filters.assetId) constraints.push(where('assetId', '==', filters.assetId));
    if (filters.assignedTo) constraints.push(where('assignedTo', '==', filters.assignedTo));

    return this.workOrders.query({
      constraints,
      orderByField: 'scheduledDate',
      orderDirection: 'desc',
      limitCount: filters.limit ?? 50,
    });
  }

  async listPlans(filters: { assetId?: string; isActive?: boolean; limit?: number } = {}) {
    const constraints = [];
    if (filters.assetId) constraints.push(where('assetId', '==', filters.assetId));
    if (filters.isActive !== undefined) constraints.push(where('isActive', '==', filters.isActive));

    return this.plans.query({
      constraints,
      orderByField: 'planNumber',
      orderDirection: 'asc',
      limitCount: filters.limit ?? 50,
    });
  }

  async getPlanById(id: string) {
    return this.plans.getById(id);
  }

  async getWorkOrderById(id: string) {
    return this.workOrders.getById(id);
  }

  /**
   * Dashboard KPIs. Every number is an aggregate (`getCountFromServer` or a
   * bounded period scan) — the whole asset register is never downloaded — and
   * the identity lists are explicitly flagged as display slices, so a truncated
   * list can never be read as the full set.
   *
   * Overdue is two disjoint sets: scheduled orders whose scheduled date has
   * passed, plus in_progress orders whose started date has passed (a repair
   * that was started and never finished).
   */
  async getMetrics(): Promise<MaintenanceMetrics> {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const monthStartTs = Timestamp.fromDate(monthStart);
    const nextMonthStartTs = Timestamp.fromDate(nextMonthStart);
    const nowTs = Timestamp.fromDate(now);

    const [
      totalAssets,
      activeAssets,
      assetsInMaintenance,
      assetsDown,
      downAssetRows,
      openWOs,
      overdueScheduledWOs,
      overdueStuckWOs,
      openCount,
      overdueScheduledCount,
      overdueStuckCount,
      completed,
      failures,
    ] = await Promise.all([
      this.assets.count(),
      this.assets.count([where('status', '==', 'active')]),
      this.assets.count([where('status', '==', 'maintenance')]),
      this.assets.count([where('status', '==', 'breakdown')]),
      this.assets.query({
        constraints: [where('status', '==', 'breakdown')],
        orderByField: 'name',
        orderDirection: 'asc',
        limitCount: DISPLAY_SLICE_LIMIT,
      }),
      this.workOrders.query({
        constraints: [where('status', 'in', [...OPEN_STATUSES])],
        orderByField: 'scheduledDate',
        orderDirection: 'desc',
        limitCount: DISPLAY_SLICE_LIMIT,
      }),
      this.workOrders.query({
        constraints: [where('status', '==', 'scheduled'), where('scheduledDate', '<', nowTs)],
        orderByField: 'scheduledDate',
        orderDirection: 'asc',
        limitCount: DISPLAY_SLICE_LIMIT,
      }),
      this.workOrders.query({
        constraints: [where('status', '==', 'in_progress'), where('startedDate', '<', nowTs)],
        orderByField: 'startedDate',
        orderDirection: 'asc',
        limitCount: DISPLAY_SLICE_LIMIT,
      }),
      this.workOrders.count([where('status', 'in', [...OPEN_STATUSES])]),
      this.workOrders.count([where('status', '==', 'scheduled'), where('scheduledDate', '<', nowTs)]),
      this.workOrders.count([where('status', '==', 'in_progress'), where('startedDate', '<', nowTs)]),
      this.workOrders.query({
        constraints: [
          where('status', '==', 'completed'),
          where('completedDate', '>=', monthStartTs),
          where('completedDate', '<', nextMonthStartTs),
        ],
        orderByField: 'completedDate',
        orderDirection: 'desc',
        limitCount: 500,
      }),
      this.workOrders.query({
        constraints: [
          where('status', '==', 'completed'),
          where('maintenanceType', 'in', ['corrective', 'emergency']),
        ],
        orderByField: 'completedDate',
        orderDirection: 'asc',
        limitCount: 500,
      }),
    ]);

    const overdueCount = overdueScheduledCount + overdueStuckCount;
    const overdueWOs = MaintenanceService.dedupeById([...overdueScheduledWOs, ...overdueStuckWOs]);

    const correctiveOrders = completed.filter((w) => CORRECTIVE_TYPES.includes(w.maintenanceType));
    const correctiveDowntime = correctiveOrders.reduce((sum, w) => sum + toFiniteNumber(w.downtimeHours), 0);
    const mttr = correctiveOrders.length > 0 ? round2(correctiveDowntime / correctiveOrders.length) : 0;

    const { hours: mtbf, sampleSize: mtbfSampleSize } = MaintenanceService.meanFailureInterval(failures);

    const downtimeHours = completed.reduce((sum, w) => sum + toFiniteNumber(w.downtimeHours), 0);
    const periodHours = (now.getTime() - monthStart.getTime()) * HOURS_PER_MS;
    const operableFleet = activeAssets + assetsInMaintenance + assetsDown;
    const capacityHours = operableFleet * periodHours;
    const availability = capacityHours > 0
      ? Math.min(100, Math.max(0, round2(((capacityHours - downtimeHours) / capacityHours) * 100)))
      : 0;

    const preventiveOrders = completed.filter((w) => w.maintenanceType === 'preventive');
    const preventiveRatio = completed.length > 0 ? Math.round((preventiveOrders.length / completed.length) * 100) : 0;

    return {
      totalAssets,
      activeAssets,
      assetsInMaintenance,
      assetsDown,
      openWorkOrders: openCount,
      overdueWorkOrders: overdueCount,
      completedThisMonth: completed.length,
      mtbf,
      mtbfSampleSize,
      mttr,
      availability,
      downtimeHours: round2(downtimeHours),
      monthlyCost: round2(completed.reduce((sum, w) => sum + toFiniteNumber(w.actualCost), 0)),
      preventiveRatio,
      // Additive identity detail: read-only projections of the already-fetched
      // rows above — no new queries, no count/behavior changes. Each list states
      // whether it is the whole set or a slice of it.
      downAssets: downAssetRows.map((a) => ({ id: a.id, assetTag: a.assetTag, name: a.name })),
      openWorkOrderItems: openWOs.map((w) => MaintenanceService.workOrderIdentity(w)),
      openWorkOrdersTruncated: openCount > openWOs.length,
      overdueWorkOrderItems: overdueWOs.map((w) => MaintenanceService.workOrderIdentity(w)),
      overdueWorkOrdersTruncated: overdueCount > overdueWOs.length,
      costCurrency: await this.resolveCostCurrency(),
      costPeriod: MaintenanceService.currentPeriod(),
    };
  }

  private static dedupeById(rows: MaintenanceWorkOrder[]): MaintenanceWorkOrder[] {
    const seen = new Set<string>();
    return rows.filter((row) => {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    });
  }

  private static workOrderIdentity(w: MaintenanceWorkOrder): MaintenanceWorkOrderIdentity {
    return {
      id: w.id,
      workOrderNumber: w.workOrderNumber,
      title: w.title,
      assetTag: w.assetTag,
      assetName: w.assetName,
      status: w.status,
      scheduledDate: w.scheduledDate,
    };
  }

  /**
   * Mean hours between consecutive corrective/emergency failures, per asset.
   * Each asset needs two or more dated failures to contribute an interval;
   * a single failure contributes nothing rather than a fabricated number.
   */
  private static meanFailureInterval(failures: MaintenanceWorkOrder[]): { hours: number; sampleSize: number } {
    const byAsset = new Map<string, number[]>();
    for (const failure of failures) {
      const at = toDate(failure.completedDate);
      if (!at) continue;
      const seen = byAsset.get(failure.assetId);
      if (seen) seen.push(at.getTime());
      else byAsset.set(failure.assetId, [at.getTime()]);
    }
    const intervals: number[] = [];
    for (const stamps of byAsset.values()) {
      stamps.sort((a, b) => a - b);
      for (let i = 1; i < stamps.length; i++) {
        const current = stamps[i];
        const previous = stamps[i - 1];
        if (current === undefined || previous === undefined) continue;
        intervals.push((current - previous) * HOURS_PER_MS);
      }
    }
    if (intervals.length === 0) return { hours: 0, sampleSize: 0 };
    const mean = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
    return { hours: round2(mean), sampleSize: intervals.length };
  }

  /**
   * Currency for monthlyCost — read-only lookup of accounting settings.
   *
   * Never throws: metrics stay available even when the settings read fails. It
   * resolves to `''` ("not configured") rather than a hardcoded code, because a
   * guessed currency here labels every maintenance cost with a currency the
   * company never chose. An empty string renders as unknown, which is honest;
   * `'SAR'` on an EGP deployment was not.
   */
  private async resolveCostCurrency(): Promise<string> {
    try {
      return resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';
    } catch {
      return '';
    }
  }

  private static currentPeriod(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
}

export const maintenanceService = new MaintenanceService();
