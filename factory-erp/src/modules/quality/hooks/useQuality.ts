import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { qualityService } from '../../../services/QualityService';
import { inspectionPlanService } from '../../../services/InspectionPlanService';
import type { InspectionPlanCreate } from '../../../types/firebase/inspection_plans';
import type { InspectionResult, Ncr, Capa } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

// Quality mutations are fired fire-and-forget from confirm dialogs and inline
// buttons, so the hook surfaces failures itself. useToast no-ops outside the
// provider.
function useMutationErrorToast() {
  const { toast } = useToast();
  return (e: unknown) =>
    toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'حدث خطأ غير متوقع' }) });
}

export function useQualityDashboard() {
  return useQuery({
    queryKey: ['quality', 'dashboard'],
    queryFn: () => qualityService.getDashboardSummary(),
  });
}

// ── Inspections ─────────────────────────────────────────────────────────────

export function useInspectionList(filters: {
  inspectionType?: string;
  status?: string;
  result?: string;
  productId?: string;
  limit?: number;
} = {}) {
  return useQuery({
    queryKey: ['quality', 'inspections', filters],
    queryFn: () => qualityService.listInspections(filters),
  });
}

export function useInspection(id: string) {
  return useQuery({
    queryKey: ['quality', 'inspections', id],
    queryFn: () => qualityService.getInspectionById(id),
    enabled: !!id,
  });
}

export function useCreateInspection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof qualityService.createInspection>[0]) =>
      qualityService.createInspection(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'inspections'] });
      qc.invalidateQueries({ queryKey: ['quality', 'dashboard'] });
    },
  });
}

export function useStartInspection() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (id: string) => qualityService.startInspection(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'inspections'] });
      qc.invalidateQueries({ queryKey: ['quality', 'dashboard'] });
    },
    onError,
  });
}

export function useCompleteInspection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      id: string;
      result: InspectionResult;
      checks: Array<{
        parameter: string;
        expectedValue: string;
        actualValue?: string;
        result?: 'pass' | 'fail' | 'conditional';
        unit?: string;
        notes?: string;
      }>;
      passedQuantity: number;
      failedQuantity: number;
      holdQuantity: number;
      notes?: string;
    }) => qualityService.completeInspection(
      params.id, params.result, params.checks,
      params.passedQuantity, params.failedQuantity, params.holdQuantity, params.notes,
    ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'inspections'] });
      qc.invalidateQueries({ queryKey: ['quality', 'dashboard'] });
    },
  });
}

export function useCancelInspection() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (id: string) => qualityService.cancelInspection(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'inspections'] });
      qc.invalidateQueries({ queryKey: ['quality', 'dashboard'] });
    },
    onError,
  });
}

// ── NCRs ────────────────────────────────────────────────────────────────────

export function useNcrList(filters: {
  severity?: string;
  status?: string;
  source?: string;
  productId?: string;
  productionOrderId?: string;
  limit?: number;
} = {}) {
  return useQuery({
    queryKey: ['quality', 'ncrs', filters],
    queryFn: () => qualityService.listNcrs(filters),
  });
}

export function useNcr(id: string) {
  return useQuery({
    queryKey: ['quality', 'ncrs', id],
    queryFn: () => qualityService.getNcrById(id),
    enabled: !!id,
  });
}

export function useOpenNcrsForGr(goodsReceiptId: string | null) {
  return useQuery({
    queryKey: ['quality', 'ncrs', 'openForGr', goodsReceiptId],
    queryFn: () => qualityService.getOpenNcrsForGr(goodsReceiptId!),
    enabled: !!goodsReceiptId,
  });
}

export function useOpenNcrsForProducts(productIds: string[]) {
  const key = [...productIds].sort().join(',');
  return useQuery({
    queryKey: ['quality', 'ncrs', 'openForProducts', key],
    queryFn: () => qualityService.getOpenNcrsForProducts(productIds),
    enabled: productIds.length > 0,
  });
}

export function useCreateNcr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof qualityService.createNcr>[0]) =>
      qualityService.createNcr(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'ncrs'] });
      qc.invalidateQueries({ queryKey: ['quality', 'dashboard'] });
    },
  });
}

export function useInvestigateNcr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; rootCause: string; rootCauseCategory: Ncr['rootCauseCategory']; assignee?: string; targetDate?: Date }) =>
      qualityService.investigateNcr(params.id, params.rootCause, params.rootCauseCategory, { assignee: params.assignee, targetDate: params.targetDate }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'ncrs'] });
    },
  });
}

export function useDispositionNcr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; disposition: Ncr['disposition']; dispositionBy: string; dispositionNotes?: string }) =>
      qualityService.dispositionNcr(params.id, params.disposition, params.dispositionBy, params.dispositionNotes),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'ncrs'] });
    },
  });
}

export function useCloseNcr() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (params: { id: string; actualCost?: number }) =>
      qualityService.closeNcr(params.id, params.actualCost),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'ncrs'] });
      qc.invalidateQueries({ queryKey: ['quality', 'dashboard'] });
    },
    onError,
  });
}

export function useUpdateNcrStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; status: Ncr['status'] }) =>
      qualityService.updateNcrStatus(params.id, params.status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'ncrs'] });
    },
  });
}

// ── CAPAs ───────────────────────────────────────────────────────────────────

export function useCapaList(filters: {
  capaType?: string;
  status?: string;
  priority?: string;
  assignedTo?: string;
  limit?: number;
} = {}) {
  return useQuery({
    queryKey: ['quality', 'capas', filters],
    queryFn: () => qualityService.listCapas(filters),
  });
}

export function useCapa(id: string) {
  return useQuery({
    queryKey: ['quality', 'capas', id],
    queryFn: () => qualityService.getCapaById(id),
    enabled: !!id,
  });
}

export function useCreateCapa() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof qualityService.createCapa>[0]) =>
      qualityService.createCapa(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'capas'] });
      qc.invalidateQueries({ queryKey: ['quality', 'dashboard'] });
    },
  });
}

export function useCompleteCapaAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { capaId: string; actionId: string; completedNotes: string }) =>
      qualityService.completeCapaAction(params.capaId, params.actionId, params.completedNotes),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'capas'] });
    },
  });
}

export function useVerifyCapa() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; verificationResult: Capa['verificationResult']; verifiedBy: string }) =>
      qualityService.verifyCapa(params.id, params.verificationResult, params.verifiedBy),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'capas'] });
      qc.invalidateQueries({ queryKey: ['quality', 'dashboard'] });
    },
  });
}

export function useUpdateCapaStatus() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (params: { id: string; status: Capa['status'] }) =>
      qualityService.updateCapaStatus(params.id, params.status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'capas'] });
      qc.invalidateQueries({ queryKey: ['quality', 'dashboard'] });
    },
    onError,
  });
}

// ── Inspection plans ────────────────────────────────────────────────────────
//
// Configuration data (tens of rows), read as a whole list. A `final` plan for
// a product is what turns a production completion into a quarantine + one
// inspection, so this list is the switch for the finished-goods quality gate.

export function useInspectionPlans() {
  return useQuery({
    queryKey: ['quality', 'inspection-plans'],
    queryFn: () => inspectionPlanService.query({
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: 100,
    }),
  });
}

export function useCreateInspectionPlan() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (input: { data: InspectionPlanCreate; createdBy: string }) =>
      inspectionPlanService.createPlan(input.data, input.createdBy),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'inspection-plans'] });
    },
    onError,
  });
}

export function useSetInspectionPlanActive() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (input: { id: string; isActive: boolean }) =>
      inspectionPlanService.setActive(input.id, input.isActive),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quality', 'inspection-plans'] });
    },
    onError,
  });
}
