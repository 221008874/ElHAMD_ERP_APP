import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { mrpService, type MrpRunOptions } from '../../../services/MrpService';
import { productionService } from '../../../services/ProductionService';
import { inventoryService } from '../../../services/InventoryService';
import { procurementService } from '../../../services/ProcurementService';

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
  return useMutation({
    mutationFn: (opts?: MrpRunOptions) => mrpService.runMrp(productionService, inventoryService, opts ?? {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mrp'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['inventory', 'dashboard'] });
    },
  });
}

export function useApprovePlannedOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mrpService.approvePlannedOrder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mrp'] });
    },
  });
}

export function useCancelPlannedOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mrpService.cancelPlannedOrder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mrp'] });
    },
  });
}

export function useConvertToRequisition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (plannedOrderId: string) =>
      mrpService.convertToRequisition(plannedOrderId, procurementService),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mrp'] });
      queryClient.invalidateQueries({ queryKey: ['procurement'] });
    },
  });
}
