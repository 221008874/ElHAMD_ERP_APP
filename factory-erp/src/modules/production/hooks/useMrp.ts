import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { mrpService, type MrpRunOptions } from '../../../services/MrpService';
import { productionService } from '../../../services/ProductionService';
import { inventoryService } from '../../../services/InventoryService';
import { procurementService } from '../../../services/ProcurementService';
import { useAuthStore } from '../../../stores/authStore';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

// These mutations are fired fire-and-forget from confirm dialogs (mutate +
// close), so the hook itself must surface failures — the dialog is already
// gone when the error happens. useToast no-ops outside the provider, keeping
// hook tests silent.
function useMutationErrorToast() {
  const { toast } = useToast();
  return (e: unknown) =>
    toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'حدث خطأ غير متوقع' }) });
}

export function useMrpDashboard() {
  return useQuery({
    queryKey: ['mrp', 'dashboard'],
    queryFn: () => mrpService.getDashboardSummary(),
  });
}

export function useMrpRuns() {
  return useQuery({
    queryKey: ['mrp', 'runs'],
    queryFn: () => mrpService.getRuns(),
  });
}

export function useMrpRun(id: string) {
  return useQuery({
    queryKey: ['mrp', 'runs', id],
    queryFn: () => mrpService.getRunById(id),
    enabled: !!id,
  });
}

export function useMrpResults(runId: string) {
  return useQuery({
    queryKey: ['mrp', 'results', runId],
    queryFn: () => mrpService.getResultsByRun(runId),
    enabled: !!runId,
  });
}

export function useMrpPlannedOrders(runId: string) {
  return useQuery({
    queryKey: ['mrp', 'planned-orders', runId],
    queryFn: () => mrpService.getPlannedOrdersByRun(runId),
    enabled: !!runId,
  });
}

export function usePendingPlannedOrders() {
  return useQuery({
    queryKey: ['mrp', 'planned-orders', 'pending'],
    queryFn: () => mrpService.getPendingPlannedOrders(),
  });
}

export function useRunMrp() {
  const queryClient = useQueryClient();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  return useMutation({
    mutationFn: (opts?: MrpRunOptions) => mrpService.runMrp(productionService, inventoryService, {
      ...opts,
      // Open purchase orders are scheduled receipts. Reading them needs
      // procurement:read, so a planner without it still gets a run (just
      // without PO receipts) instead of a permission failure.
      ...(hasPermission('procurement:read') ? { purchaseOrders: procurementService } : {}),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mrp'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['inventory', 'dashboard'] });
    },
  });
}

export function useApprovePlannedOrder() {
  const queryClient = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (id: string) => mrpService.approvePlannedOrder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mrp'] });
    },
    onError,
  });
}

export function useCancelPlannedOrder() {
  const queryClient = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (id: string) => mrpService.cancelPlannedOrder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mrp'] });
    },
    onError,
  });
}

export function useConvertToRequisition() {
  const queryClient = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (plannedOrderId: string) =>
      mrpService.convertToRequisition(plannedOrderId, procurementService),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mrp'] });
      queryClient.invalidateQueries({ queryKey: ['procurement'] });
    },
    onError,
  });
}

/**
 * Release a manufacturing planned order as a production order.
 *
 * The order and the planned-order status flip commit together (see
 * `MrpService.releaseToProductionOrder`), and every affected list is
 * invalidated: the plan loses a commitment, the orders list gains one.
 */
export function useReleaseToProduction() {
  const queryClient = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (plannedOrderId: string) =>
      mrpService.releaseToProductionOrder(plannedOrderId, productionService),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mrp'] });
      queryClient.invalidateQueries({ queryKey: ['production'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError,
  });
}
