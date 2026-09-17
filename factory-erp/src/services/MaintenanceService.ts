import { Permissions } from '../constants/permissions';
import { where, Timestamp, serverTimestamp, doc } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { accountingSettingsService } from './AccountingService';
import { COLLECTIONS } from '../constants/collections';
import type {
  MaintenancePlan,
  MaintenancePlanCreate,
  MaintenancePlanUpdate,
  MaintenanceWorkOrder,
  MaintenanceWorkOrderCreate,
  MaintenanceWorkOrderTask,
  MaintenanceMetrics,
} from '../types/firebase/maintenance';
import type { Asset } from '../types/firebase/assets';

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

  async updatePlan(id: string, data: MaintenancePlanUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_PLANS, id);
        ctx.update(ref, { ...data, updatedAt: serverTimestamp() });
      },
      audit: { action: 'update', resource: COLLECTIONS.MAINTENANCE_PLANS, resourceId: () => id },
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

  async generateWorkOrder(planId: string): Promise<MaintenanceWorkOrder> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    const plan = await this.plans.getById(planId);
    if (!plan) throw new Error('Maintenance plan not found');

    const woNumber = await documentNumberService.next('WO', COLLECTIONS.MAINTENANCE_WORK_ORDERS);

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS));
        const tasks: MaintenanceWorkOrderTask[] = plan.tasks.map((t) => ({
          id: t.id,
          description: t.description,
          stepNumber: t.stepNumber,
          isCompleted: false,
        }));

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
          scheduledDate: plan.nextScheduledDate ?? Timestamp.now(),
          estimatedDurationMinutes: plan.estimatedDurationMinutes,
          tasks,
          assignedTo: plan.assignedTo,
          assignedToName: plan.assignedToName,
          partsUsed: [],
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);

        // Update plan counters and next due (calendar) or hours watermark (meter)
        const planRef = ctx.docRef(COLLECTIONS.MAINTENANCE_PLANS, planId);
        const nextDue = this.computeNextDue(plan, new Date());
        ctx.update(planRef, {
          workOrdersGenerated: plan.workOrdersGenerated + 1,
          lastGeneratedDate: Timestamp.now(),
          ...(nextDue ? { nextScheduledDate: Timestamp.fromDate(nextDue) } : {}),
          updatedAt: serverTimestamp(),
        });

        return docData;
      },
      audit: {
        action: 'generate_work_order',
        resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS,
        resourceId: (r) => r.id,
        metadata: { planId, woNumber },
      },
    });
  }

  private computeNextDue(plan: MaintenancePlan, from: Date): Date | null {
    if (plan.frequency === 'hours_based') return null;
    const d = new Date(from);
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

  private isPlanDue(plan: MaintenancePlan, asOf: Date, assetHours?: number): boolean {
    if (!plan.isActive) return false;
    if (plan.frequency === 'hours_based') {
      if (plan.hoursInterval == null || assetHours == null) return false;
      const lastHours = (plan as unknown as { lastGeneratedHours?: number }).lastGeneratedHours ?? 0;
      return assetHours - lastHours >= plan.hoursInterval;
    }
    const next = plan.nextScheduledDate ? (plan.nextScheduledDate as unknown as { toDate?: () => Date })?.toDate?.() ?? new Date(plan.nextScheduledDate as unknown as string) : null;
    if (!next) return true;
    return next.getTime() <= asOf.getTime();
  }

  /**
   * Auto-generate work orders for all due plans. Idempotent — a plan with
   * an open (scheduled/in_progress) work order is skipped, and the same
   * calendar due date will not create duplicates.
   */
  async generateDueWorkOrders(asOf: Date = new Date()): Promise<MaintenanceWorkOrder[]> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    const plans = await this.listPlans({ isActive: true });
    const plansList = (plans as unknown as { data?: MaintenancePlan[] })?.data ?? (plans as unknown as MaintenancePlan[]);
    const allPlans: MaintenancePlan[] = Array.isArray(plansList) ? plansList : [];
    // Fallback when listPlans returns PaginatedResult
    const actualPlans = allPlans.length > 0 ? allPlans : await this.plans.query({ constraints: [where('isActive', '==', true)] });

    const created: MaintenanceWorkOrder[] = [];
    const assetHoursCache = new Map<string, number | undefined>();
    for (const plan of actualPlans) {
      try {
        let assetHours: number | undefined;
        if (plan.frequency === 'hours_based') {
          if (!assetHoursCache.has(plan.assetId)) {
            const svc = new BaseService<{ id: string; operatingHours?: number }>(COLLECTIONS.ASSETS);
            const doc = await svc.getById(plan.assetId).catch(() => null);
            assetHoursCache.set(plan.assetId, (doc as { operatingHours?: number } | null)?.operatingHours);
          }
          assetHours = assetHoursCache.get(plan.assetId);
        }
        if (!this.isPlanDue(plan, asOf, assetHours)) continue;
        // Idempotency: skip if an open WO for this plan already exists
        const open = await this.workOrders.query({
          constraints: [where('maintenancePlanId', '==', plan.id), where('status', 'in', ['scheduled', 'in_progress'])],
          limitCount: 1,
        });
        if (open.length > 0) continue;
        const wo = await this.generateWorkOrder(plan.id);
        created.push(wo);
      } catch (e) {
        console.error('Auto PM skipped for plan', plan.id, e);
      }
    }
    return created;
  }

  // ── Work Orders ──────────────────────────────────────────────────────────────

  async createWorkOrder(data: MaintenanceWorkOrderCreate): Promise<MaintenanceWorkOrder> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    const woNumber = await documentNumberService.next('WO', COLLECTIONS.MAINTENANCE_WORK_ORDERS);

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS));
        const tasks: MaintenanceWorkOrderTask[] = data.tasks.map((t, i) => ({
          ...t,
          id: `task-${i + 1}`,
          isCompleted: false,
        }));

        const docData: MaintenanceWorkOrder = {
          ...data,
          id: ref.id,
          workOrderNumber: woNumber,
          status: 'scheduled',
          tasks,
          scheduledDate: Timestamp.fromDate(data.scheduledDate),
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

   async startWorkOrder(id: string): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Work order not found');
         if (data.status !== 'scheduled') {
           throw new Error('Only scheduled work orders can be started');
         }

         ctx.update(ref, {
           status: 'in_progress',
           startedDate: Timestamp.now(),
           updatedAt: serverTimestamp(),
         });
       },
       audit: { action: 'start', resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS, resourceId: () => id },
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
     await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

      const wo = await this.workOrders.getById(id);
      if (!wo) throw new Error('Work order not found');

      const partsUsed = params.partsUsed ?? [];

      // The UI captures the asset as free-text tag, so wo.assetId may be a tag
      // rather than a document id. Resolve tag -> doc id up front; when it
      // resolves to nothing the maintenance-date touch below is skipped
      // instead of failing the whole completion on a missing asset record.
      let assetDocId: string | null = null;
      const directAsset = await this.assets.getById(wo.assetId).catch(() => null);
      if (directAsset) {
        assetDocId = directAsset.id;
      } else {
        const byTag = await this.assets.query({
          constraints: [where('assetTag', '==', wo.assetId)],
          limitCount: 1,
        });
        assetDocId = byTag[0]?.id ?? null;
      }

      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, id);
          const snap = await ctx.get(ref);
          const data = snap.data();
          if (!data) throw new Error('Work order not found');
          if (data.status !== 'in_progress') {
            throw new Error('Only in-progress work orders can be completed');
          }

          // Check allowNegativeStock setting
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
              if (!part.sparePartId) return { part, partData: null };
              const partSnap = await ctx.get(ctx.docRef(COLLECTIONS.SPARE_PARTS, part.sparePartId));
              return { part, partData: partSnap.data() };
            })
          );

          // WRITE phase — no ctx.get beyond this point.
          // Validate and deduct spare-part stock for each consumed part
          for (const { part, partData } of partReads) {
            if (!part.sparePartId) continue;
            if (!partData) {
              throw new Error(`Spare part not found: ${part.sparePartId}`);
            }

            const currentStock = (partData.stockQuantity as number) ?? 0;
            if (!allowNegativeStock && currentStock < part.quantity) {
              throw new Error(
                `Insufficient stock for spare part ${part.sparePartCode}: have ${currentStock}, need ${part.quantity}`,
              );
            }

            const partRef = ctx.docRef(COLLECTIONS.SPARE_PARTS, part.sparePartId);
            // Deduct stock atomically within the transaction
            ctx.update(partRef, {
              stockQuantity: currentStock - part.quantity,
              updatedAt: serverTimestamp(),
            });

            // Create spare_part_usage record for audit trail — use resolved
            // doc id, not the free-text tag that the UI stored in assetId.
            const usageRef = doc(ctx.collectionRef(COLLECTIONS.SPARE_PART_USAGE));
            ctx.set(usageRef, {
              sparePartId: part.sparePartId,
              sparePartCode: part.sparePartCode,
              sparePartName: part.sparePartName,
              workOrderId: id,
              workOrderNumber: data.workOrderNumber,
              assetId: assetDocId ?? data.assetId,
              assetName: data.assetName,
             quantityUsed: part.quantity,
             unitCost: part.unitCost,
             totalCost: part.totalCost,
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
           completedDate: Timestamp.now(),
           completionNotes: params.completionNotes,
           actualCost: params.actualCost,
           downtimeHours: params.downtimeHours,
           partsUsed,
           actualDurationMinutes: params.actualDurationMinutes,
           updatedAt: serverTimestamp(),
         });

          // Update asset maintenance dates (best-effort: skipped when the
          // free-text tag resolves to no asset record — see assetDocId above).
          if (assetDocId) {
            const assetRef = ctx.docRef(COLLECTIONS.ASSETS, assetDocId);
            const assetUpdate: Record<string, unknown> = { updatedAt: serverTimestamp() };
            if (wo.maintenanceType === 'preventive') {
              assetUpdate.lastPreventiveMaintenance = Timestamp.now();
            } else {
              assetUpdate.lastCorrectiveMaintenance = Timestamp.now();
            }
            ctx.update(assetRef, assetUpdate);
          }
       },
       audit: { action: 'complete', resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS, resourceId: () => id },
     });
   }

   async cancelWorkOrder(id: string): Promise<void> {
     await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Work order not found');
         if (data.status === 'completed') {
           throw new Error('Cannot cancel a completed work order');
         }

         ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
       },
       audit: { action: 'cancel', resource: COLLECTIONS.MAINTENANCE_WORK_ORDERS, resourceId: () => id },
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

  async getMetrics(): Promise<MaintenanceMetrics> {
    const [allAssets, openWOs, overdueWOs, completedThisMonth] = await Promise.all([
      this.assets.getAll(),
      this.workOrders.query({ constraints: [where('status', 'in', ['scheduled', 'in_progress'])], limitCount: 100 }),
      this.workOrders.query({ constraints: [where('status', '==', 'scheduled'), where('scheduledDate', '<', Timestamp.now())], limitCount: 100 }),
      this.workOrders.query({ constraints: [where('status', '==', 'completed')], limitCount: 100 }),
    ]);
    // Compute MTBF and MTTR from completed work orders
    const completed = completedThisMonth;
    const correctiveOrders = completed.filter((w) => w.maintenanceType === 'corrective' || w.maintenanceType === 'emergency');
    const totalDowntime = correctiveOrders.reduce((sum, w) => sum + (w.downtimeHours ?? 0), 0);
    const mttr = correctiveOrders.length > 0 ? Math.round((totalDowntime / correctiveOrders.length) * 100) / 100 : 0;
    const mtbf = correctiveOrders.length > 0 ? Math.round((totalDowntime / correctiveOrders.length) * 8) : 0; // rough estimate
    const availability = mtbf > 0 ? Math.round((mtbf / (mtbf + mttr)) * 10000) / 100 : 100;

    // Preventive ratio
    const preventiveOrders = completed.filter((w) => w.maintenanceType === 'preventive');
    const preventiveRatio = completed.length > 0 ? Math.round((preventiveOrders.length / completed.length) * 100) : 0;

    return {
      totalAssets: allAssets.length,
      activeAssets: allAssets.filter((a) => a.status === 'active').length,
      assetsInMaintenance: allAssets.filter((a) => a.status === 'maintenance').length,
      assetsDown: allAssets.filter((a) => a.status === 'breakdown').length,
      openWorkOrders: openWOs.length,
      overdueWorkOrders: overdueWOs.length,
      completedThisMonth: completed.length,
      mtbf,
      mttr,
      availability,
      monthlyCost: completed.reduce((sum, w) => sum + (w.actualCost ?? 0), 0),
      preventiveRatio,
      // Additive identity detail: read-only projections of the already-fetched
      // rows above — no new queries, no count/behavior changes.
      downAssets: allAssets
        .filter((a) => a.status === 'breakdown')
        .map((a) => ({ id: a.id, assetTag: a.assetTag, name: a.name })),
      openWorkOrderItems: openWOs.map((w) => ({
        id: w.id,
        workOrderNumber: w.workOrderNumber,
        title: w.title,
        assetTag: w.assetTag,
        assetName: w.assetName,
        status: w.status,
        scheduledDate: w.scheduledDate,
      })),
      overdueWorkOrderItems: overdueWOs.map((w) => ({
        id: w.id,
        workOrderNumber: w.workOrderNumber,
        title: w.title,
        assetTag: w.assetTag,
        assetName: w.assetName,
        status: w.status,
        scheduledDate: w.scheduledDate,
      })),
      costCurrency: await this.resolveCostCurrency(),
      costPeriod: MaintenanceService.currentPeriod(),
    };
  }

  /**
   * Currency for monthlyCost — read-only lookup of accounting settings.
   * Never throws: falls back to 'SAR' so metrics stay available.
   */
  private async resolveCostCurrency(): Promise<string> {
    try {
      return (await accountingSettingsService.getSettings())?.currency ?? 'SAR';
    } catch {
      return 'SAR';
    }
  }

  private static currentPeriod(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
}

export const maintenanceService = new MaintenanceService();
