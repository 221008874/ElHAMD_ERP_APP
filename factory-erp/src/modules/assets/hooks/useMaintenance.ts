import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { maintenanceService } from '../../../services/MaintenanceService';
import type { MaintenanceStatus, MaintenanceType, MaintenancePriority } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';

// Work-order mutations are fired fire-and-forget from confirm dialogs, so the
// hook surfaces failures itself. useToast no-ops outside the provider.
function useMutationErrorToast() {
  const { toast } = useToast();
  return (e: unknown) =>
    toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'حدث خطأ غير متوقع' });
}

export function useMaintenanceMetrics() {
  return useQuery({
    queryKey: ['maintenance', 'metrics'],
    queryFn: () => maintenanceService.getMetrics(),
  });
}

// ── Plans ─────────────────────────────────────────────────────────────────────

export function useMaintenancePlanList(filters: {
  assetId?: string;
  isActive?: boolean;
  limit?: number;
} = {}) {
  return useQuery({
    queryKey: ['maintenance', 'plans', filters],
    queryFn: () => maintenanceService.listPlans(filters),
  });
}

export function useMaintenancePlan(id: string) {
  return useQuery({
    queryKey: ['maintenance', 'plans', id],
    queryFn: () => maintenanceService.getPlanById(id),
    enabled: !!id,
  });
}

export function useCreateMaintenancePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof maintenanceService.createPlan>[0]) => maintenanceService.createPlan(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance', 'plans'] });
    },
  });
}

export function useUpdateMaintenancePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; data: Parameters<typeof maintenanceService.updatePlan>[1] }) =>
      maintenanceService.updatePlan(params.id, params.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance', 'plans'] });
    },
  });
}

export function useToggleMaintenancePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; isActive: boolean }) =>
      maintenanceService.togglePlanActive(params.id, params.isActive),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance', 'plans'] });
    },
  });
}

export function useGenerateWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) => maintenanceService.generateWorkOrder(planId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance'] });
    },
  });
}

// ── Work Orders ──────────────────────────────────────────────────────────────

export function useWorkOrderList(filters: {
  status?: MaintenanceStatus;
  maintenanceType?: MaintenanceType;
  priority?: MaintenancePriority;
  assetId?: string;
  assignedTo?: string;
  limit?: number;
} = {}) {
  return useQuery({
    queryKey: ['maintenance', 'work-orders', filters],
    queryFn: () => maintenanceService.listWorkOrders(filters),
  });
}

export function useWorkOrder(id: string) {
  return useQuery({
    queryKey: ['maintenance', 'work-orders', id],
    queryFn: () => maintenanceService.getWorkOrderById(id),
    enabled: !!id,
  });
}

export function useCreateWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof maintenanceService.createWorkOrder>[0]) => maintenanceService.createWorkOrder(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance'] });
    },
  });
}

export function useStartWorkOrder() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (id: string) => maintenanceService.startWorkOrder(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance'] });
    },
    onError,
  });
}

export function useCompleteWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      id: string;
      completionNotes?: string;
      actualCost?: number;
      downtimeHours?: number;
      partsUsed?: Array<{ sparePartId: string; sparePartCode: string; sparePartName: string; quantity: number; unitCost: number; totalCost: number }>;
      actualDurationMinutes?: number;
    }) => maintenanceService.completeWorkOrder(params.id, params),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance'] });
    },
  });
}

export function useCancelWorkOrder() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (id: string) => maintenanceService.cancelWorkOrder(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance'] });
    },
    onError,
  });
}
