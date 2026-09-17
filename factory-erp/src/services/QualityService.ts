import { Permissions } from '../constants/permissions';
import { where, Timestamp, serverTimestamp, doc } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { lotService } from './LotService';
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

    // Post-commit linkage (additive, best-effort): a failed inspection
    // quarantines the inspected lot, and a failed/conditional inspection
    // drafts an NCR carrying the inspection's references. This never fails
    // the completion itself — a linkage error is logged, not thrown.
    if (result === 'fail' || result === 'conditional') {
      try {
        await this.linkFailedInspection(id, result, failedQuantity, holdQuantity, notes);
      } catch (e) {
        console.error('Failed to link failed inspection', id, e);
      }
    }
  }

  /**
   * Quarantine the inspected lot (fail on a lot reference only) and draft an
   * NCR that carries the inspection's product/lot/GR/order references, so
   * downstream guards (GR posting, delivery completion) can find it.
   */
  private async linkFailedInspection(
    inspectionId: string,
    result: InspectionResult,
    failedQuantity: number,
    holdQuantity: number,
    notes?: string,
  ): Promise<void> {
    const inspection = await this.inspections.getById(inspectionId);
    if (!inspection) return;
    const auth = await AuthorizationService.resolveAuthContext();

    if (result === 'fail' && inspection.referenceType === 'stock_lot' && inspection.referenceId) {
      try {
        await lotService.quarantineLot(
          inspection.referenceId,
          `حجر صحي تلقائي: فشل الفحص ${inspection.inspectionNumber}`,
          auth.userId,
          auth.userEmail,
        );
      } catch (e) {
        // Best-effort: the reference may be a lot number rather than a lot
        // document id, or the lot may be gone. The NCR below still links it.
        console.error('Auto-quarantine skipped for inspection', inspectionId, e);
      }
    }

    await this.createNcr({
      title: `عدم مطابقة من الفحص ${inspection.inspectionNumber}`,
      description: `نتيجة الفحص: ${result}. ${notes ?? inspection.notes ?? ''} (فحص ${inspection.inspectionNumber} للمنتج ${inspection.productName})`,
      severity: result === 'fail' ? 'major' : 'minor',
      source: 'inspection',
      productId: inspection.productId,
      productCode: inspection.productCode,
      productName: inspection.productName,
      lotNumber: inspection.lotNumber,
      serialNumber: inspection.serialNumber,
      productionOrderId: inspection.referenceType === 'production_order' ? inspection.referenceId : undefined,
      goodsReceiptId: inspection.referenceType === 'purchase_receipt' ? inspection.referenceId : undefined,
      warehouseId: inspection.warehouseId,
      warehouseName: inspection.warehouseName,
      affectedQuantity: failedQuantity + (result === 'conditional' ? holdQuantity : 0),
      reportedBy: inspection.inspectorId,
      reportedByName: inspection.inspectorName,
    });
  }

  /**
   * Open (non-closed, non-cancelled) NCRs linked to a goods receipt.
   * Used as an additive guard by GR posting. Single-field query +
   * client-side status filter: no composite index needed.
   */
  async getOpenNcrsForGr(goodsReceiptId: string): Promise<Ncr[]> {
    const ncrs = await this.ncrs.query({
      constraints: [where('goodsReceiptId', '==', goodsReceiptId)],
      limitCount: 50,
    });
    return ncrs.filter((n) => n.status !== 'closed' && n.status !== 'cancelled');
  }

  /**
   * Open (non-closed, non-cancelled) NCRs for a product. Used as an
   * additive guard by delivery completion (narrowed there to judged-bad or
   * critical stock so unrelated minor NCRs don't halt daily sales).
   */
  async getOpenNcrsForProduct(productId: string): Promise<Ncr[]> {
    const ncrs = await this.ncrs.query({
      constraints: [where('productId', '==', productId)],
      limitCount: 50,
    });
    return ncrs.filter((n) => n.status !== 'closed' && n.status !== 'cancelled');
  }

  /** Open NCRs across several products (return-dialog pickers; `in` caps at 10). */
  async getOpenNcrsForProducts(productIds: string[]): Promise<Ncr[]> {
    const ids = [...new Set(productIds)].slice(0, 10);
    if (ids.length === 0) return [];
    const ncrs = await this.ncrs.query({
      constraints: [where('productId', 'in', ids)],
      limitCount: 50,
    });
    return ncrs.filter((n) => n.status !== 'closed' && n.status !== 'cancelled');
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

  async investigateNcr(
    id: string,
    rootCause: string,
    rootCauseCategory: Ncr['rootCauseCategory'],
    options?: { assignee?: string; targetDate?: Date },
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.NCRS, id);
        const update: Record<string, unknown> = {
          status: 'investigating',
          rootCause,
          rootCauseCategory,
          updatedAt: serverTimestamp(),
        };
        // Optional G04 ownership fields: only persisted when provided, so old
        // NCRs and old 3-arg callers are unaffected.
        if (options?.assignee) update.assignee = options.assignee;
        if (options?.targetDate) update.targetDate = Timestamp.fromDate(options.targetDate);
        ctx.update(ref, update);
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
    productionOrderId?: string;
    limit?: number;
  } = {}) {
    const constraints = [];
    if (filters.severity) constraints.push(where('severity', '==', filters.severity));
    if (filters.status) constraints.push(where('status', '==', filters.status));
    if (filters.source) constraints.push(where('source', '==', filters.source));
    if (filters.productId) constraints.push(where('productId', '==', filters.productId));
    if (filters.productionOrderId) constraints.push(where('productionOrderId', '==', filters.productionOrderId));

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
      yieldNumerator: passedRecent,
      yieldDenominator: totalRecent,
      criticalNcrs: criticalNcrs.length,
      ncrTrend,
    };
  }
}

export const qualityService = new QualityService();
