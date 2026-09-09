import { Permissions } from '../constants/permissions';
import { where, Timestamp, serverTimestamp, doc } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { COLLECTIONS } from '../constants/collections';
import type {
  QualityInspection,
  QualityInspectionCreate,
  InspectionResult,
} from '../types/firebase/quality_inspections';
import type { Ncr, NcrCreate } from '../types/firebase/ncr';
import type { Capa, CapaCreate, CapaAction } from '../types/firebase/capa';
import type { QualityDashboardSummary } from '../types/firebase/quality_metrics';

export class QualityService {
  readonly inspections: BaseService<QualityInspection>;
  readonly ncrs: BaseService<Ncr>;
  readonly capas: BaseService<Capa>;

  constructor() {
    this.inspections = new BaseService<QualityInspection>(COLLECTIONS.QUALITY_INSPECTIONS);
    this.ncrs = new BaseService<Ncr>(COLLECTIONS.NCRS);
    this.capas = new BaseService<Capa>(COLLECTIONS.CAPAS);
  }

  // ── Inspections ──────────────────────────────────────────────────────────────

  async createInspection(data: QualityInspectionCreate): Promise<QualityInspection> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    const inspectionNumber = await documentNumberService.next('QI');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.QUALITY_INSPECTIONS));
        const docData: QualityInspection = {
          ...data,
          id: ref.id,
          inspectionNumber,
          status: 'scheduled',
          scheduledDate: Timestamp.fromDate(data.scheduledDate),
          inspectedQuantity: data.inspectedQuantity,
          passedQuantity: 0,
          failedQuantity: 0,
          holdQuantity: 0,
          checks: data.checks,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return docData;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.QUALITY_INSPECTIONS,
        resourceId: (r) => r.id,
        metadata: { inspectionNumber, inspectionType: data.inspectionType },
      },
    });
  }

  async startInspection(id: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.QUALITY_INSPECTIONS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Inspection not found');
        if (data.status !== 'scheduled') throw new Error('Only scheduled inspections can be started');
        ctx.update(ref, {
          status: 'in_progress',
          performedDate: Timestamp.now(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'start', resource: COLLECTIONS.QUALITY_INSPECTIONS, resourceId: () => id },
    });
  }

  async completeInspection(
    id: string,
    result: InspectionResult,
    checks: QualityInspection['checks'],
    passedQuantity: number,
    failedQuantity: number,
    holdQuantity: number,
    notes?: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.QUALITY_INSPECTIONS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Inspection not found');
        if (data.status !== 'in_progress') throw new Error('Only in-progress inspections can be completed');
        ctx.update(ref, {
          status: 'completed',
          result,
          checks,
          passedQuantity,
          failedQuantity,
          holdQuantity,
          notes,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'complete', resource: COLLECTIONS.QUALITY_INSPECTIONS, resourceId: () => id, metadata: { result } },
    });
  }

  async cancelInspection(id: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.QUALITY_INSPECTIONS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Inspection not found');
        if (data.status !== 'scheduled' && data.status !== 'in_progress') {
          throw new Error('Only scheduled or in-progress inspections can be cancelled');
        }
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: { action: 'cancel', resource: COLLECTIONS.QUALITY_INSPECTIONS, resourceId: () => id },
    });
  }

  async listInspections(filters: {
    inspectionType?: string;
    status?: string;
    result?: string;
    productId?: string;
    limit?: number;
  } = {}) {
    const constraints = [];
    if (filters.inspectionType) constraints.push(where('inspectionType', '==', filters.inspectionType));
    if (filters.status) constraints.push(where('status', '==', filters.status));
    if (filters.result) constraints.push(where('result', '==', filters.result));
    if (filters.productId) constraints.push(where('productId', '==', filters.productId));

    return this.inspections.query({
      constraints,
      orderByField: 'scheduledDate',
      orderDirection: 'desc',
      limitCount: filters.limit ?? 50,
    });
  }

  async getInspectionById(id: string) {
    return this.inspections.getById(id);
  }

  // ── NCRs ─────────────────────────────────────────────────────────────────────

  async createNcr(data: NcrCreate): Promise<Ncr> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    const ncrNumber = await documentNumberService.next('NCR');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.NCRS));
        const docData: Ncr = {
          ...data,
          id: ref.id,
          ncrNumber,
          status: 'open',
          reportedDate: Timestamp.now(),
          affectedQuantity: data.affectedQuantity,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return docData;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.NCRS,
        resourceId: (r) => r.id,
        metadata: { ncrNumber, severity: data.severity, source: data.source },
      },
    });
  }

  async updateNcrStatus(id: string, status: Ncr['status']): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.NCRS, id);
        ctx.update(ref, { status, updatedAt: serverTimestamp() });
      },
      audit: { action: 'update_status', resource: COLLECTIONS.NCRS, resourceId: () => id, metadata: { status } },
    });
  }

  async investigateNcr(id: string, rootCause: string, rootCauseCategory: Ncr['rootCauseCategory']): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.NCRS, id);
        ctx.update(ref, {
          status: 'investigating',
          rootCause,
          rootCauseCategory,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'investigate', resource: COLLECTIONS.NCRS, resourceId: () => id },
    });
  }

  async dispositionNcr(
    id: string,
    disposition: Ncr['disposition'],
    dispositionBy: string,
    dispositionNotes?: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.NCRS, id);
        ctx.update(ref, {
          status: 'corrective_action',
          disposition,
          dispositionBy,
          dispositionDate: Timestamp.now(),
          dispositionNotes,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'disposition', resource: COLLECTIONS.NCRS, resourceId: () => id, metadata: { disposition } },
    });
  }

  async closeNcr(id: string, actualCost?: number): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.NCRS, id);
        ctx.update(ref, {
          status: 'closed',
          actualCost,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'close', resource: COLLECTIONS.NCRS, resourceId: () => id },
    });
  }

  async listNcrs(filters: {
    severity?: string;
    status?: string;
    source?: string;
    productId?: string;
    limit?: number;
  } = {}) {
    const constraints = [];
    if (filters.severity) constraints.push(where('severity', '==', filters.severity));
    if (filters.status) constraints.push(where('status', '==', filters.status));
    if (filters.source) constraints.push(where('source', '==', filters.source));
    if (filters.productId) constraints.push(where('productId', '==', filters.productId));

    return this.ncrs.query({
      constraints,
      orderByField: 'reportedDate',
      orderDirection: 'desc',
      limitCount: filters.limit ?? 50,
    });
  }

  async getNcrById(id: string) {
    return this.ncrs.getById(id);
  }

  // ── CAPAs ────────────────────────────────────────────────────────────────────

  async createCapa(data: CapaCreate): Promise<Capa> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    const capaNumber = await documentNumberService.next('CAPA');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.CAPAS));
        const actions: CapaAction[] = data.actions.map((a, i) => ({
          ...a,
          id: `action-${i + 1}`,
          status: 'pending' as const,
        }));

        const docData: Capa = {
          ...data,
          id: ref.id,
          capaNumber,
          status: 'open',
          actions,
           targetDate: Timestamp.fromDate(data.targetDate as Date),
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return docData;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.CAPAS,
        resourceId: (r) => r.id,
        metadata: { capaNumber, capaType: data.capaType, priority: data.priority },
      },
    });
  }

  async updateCapaStatus(id: string, status: Capa['status']): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.CAPAS, id);
        const update: Record<string, unknown> = { status, updatedAt: serverTimestamp() };
        if (status === 'closed' || status === 'effective') {
          update.completedDate = Timestamp.now();
        }
        ctx.update(ref, update);
      },
      audit: { action: 'update_status', resource: COLLECTIONS.CAPAS, resourceId: () => id, metadata: { status } },
    });
  }

  async completeCapaAction(
    capaId: string,
    actionId: string,
    completedNotes: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    const capa = await this.capas.getById(capaId);
    if (!capa) throw new Error('CAPA not found');

    const updatedActions = capa.actions.map((a) =>
      a.id === actionId
        ? { ...a, status: 'completed' as const, completedNotes, completedDate: Timestamp.now() }
        : a,
    );

    // Auto-advance status if all actions completed
    const allDone = updatedActions.every((a) => a.status === 'completed');
    const newStatus = allDone ? 'verifying' : capa.status;

    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.CAPAS, capaId);
        ctx.update(ref, {
          actions: updatedActions,
          status: newStatus,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'complete_action', resource: COLLECTIONS.CAPAS, resourceId: () => capaId, metadata: { actionId } },
    });
  }

  async verifyCapa(
    id: string,
    verificationResult: Capa['verificationResult'],
    verifiedBy: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    const newStatus = verificationResult === 'effective' ? 'effective' : 'open';

    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.CAPAS, id);
        ctx.update(ref, {
          verificationResult,
          verificationDate: Timestamp.now(),
          verifiedBy,
          status: newStatus,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'verify', resource: COLLECTIONS.CAPAS, resourceId: () => id, metadata: { verificationResult } },
    });
  }

  async listCapas(filters: {
    capaType?: string;
    status?: string;
    priority?: string;
    assignedTo?: string;
    limit?: number;
  } = {}) {
    const constraints = [];
    if (filters.capaType) constraints.push(where('capaType', '==', filters.capaType));
    if (filters.status) constraints.push(where('status', '==', filters.status));
    if (filters.priority) constraints.push(where('priority', '==', filters.priority));
    if (filters.assignedTo) constraints.push(where('assignedTo', '==', filters.assignedTo));

    return this.capas.query({
      constraints,
      orderByField: 'targetDate',
      orderDirection: 'asc',
      limitCount: filters.limit ?? 50,
    });
  }

  async getCapaById(id: string) {
    return this.capas.getById(id);
  }

  // ── Dashboard ────────────────────────────────────────────────────────────────

  async getDashboardSummary(): Promise<QualityDashboardSummary> {
    const [openNcrs, openCapas, overdueCapas, scheduledThisWeek, pendingInspections, criticalNcrs] =
      await Promise.all([
        this.ncrs.query({ constraints: [where('status', 'in', ['open', 'investigating', 'containment', 'corrective_action'])], limitCount: 100 }),
        this.capas.query({ constraints: [where('status', 'in', ['open', 'investigating', 'action_planned', 'implementing'])], limitCount: 100 }),
        this.capas.query({ constraints: [where('status', 'in', ['open', 'investigating', 'action_planned', 'implementing']), where('targetDate', '<', Timestamp.now())], limitCount: 100 }),
        this.inspections.query({ constraints: [where('status', '==', 'scheduled')], limitCount: 100 }),
        this.inspections.query({ constraints: [where('status', '==', 'in_progress')], limitCount: 100 }),
        this.ncrs.query({ constraints: [where('severity', '==', 'critical'), where('status', '!=', 'closed')], limitCount: 100 }),
      ]);

    // Compute first-pass yield from recent inspections
    const recentInspections = await this.inspections.query({
      constraints: [where('status', '==', 'completed')],
      orderByField: 'performedDate',
      orderDirection: 'desc',
      limitCount: 100,
    });
    const totalRecent = recentInspections.length;
    const passedRecent = recentInspections.filter((i) => i.result === 'pass').length;
    const currentYield = totalRecent > 0 ? Math.round((passedRecent / totalRecent) * 10000) / 100 : 0;

    // NCR trend (last 6 months) — bucket NCRs by reported month
    const now = new Date();
    const monthKeys: string[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      monthKeys.push(d.toISOString().slice(0, 7));
    }
    const sixMonthsStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
    const trendNcrs = await this.ncrs.query({
      constraints: [where('reportedDate', '>=', Timestamp.fromDate(sixMonthsStart))],
      limitCount: 1000,
    });
    const countsByPeriod = new Map(monthKeys.map((period) => [period, 0]));
    for (const ncr of trendNcrs) {
      const raw: unknown = ncr.reportedDate;
      const reportedDate = raw && typeof raw === 'object' && typeof (raw as { toDate?: unknown }).toDate === 'function'
        ? (raw as { toDate(): Date }).toDate()
        : (raw as Date);
      const period = reportedDate.toISOString().slice(0, 7);
      if (countsByPeriod.has(period)) {
        countsByPeriod.set(period, (countsByPeriod.get(period) ?? 0) + 1);
      }
    }
    const ncrTrend = monthKeys.map((period) => ({ period, count: countsByPeriod.get(period) ?? 0 }));

    return {
      openNcrs: openNcrs.length,
      openCapas: openCapas.length,
      overdueCapas: overdueCapas.length,
      scheduledThisWeek: scheduledThisWeek.length,
      pendingInspections: pendingInspections.length,
      currentYield,
      criticalNcrs: criticalNcrs.length,
      ncrTrend,
    };
  }
}

export const qualityService = new QualityService();
