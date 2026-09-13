import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { procurementService } from '../../../services/ProcurementService';
import type { ListParams } from '../../../services/ProcurementService';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';

export function useRequisitionList(params: ListParams = {}) {
  const debouncedSearch = useDebouncedValue(params.search, 300);
  const queryParams: ListParams = { ...params, search: debouncedSearch };
  return useQuery({
    queryKey: ['procurement', 'requisitions', 'list', queryParams],
    queryFn: () => procurementService.listRequisitions(queryParams),
    placeholderData: (prev) => prev,
  });
}

export function useRequisitionById(id: string | null) {
  return useQuery({
    queryKey: ['procurement', 'requisitions', id],
    queryFn: async () => {
      if (!id) return null;
      return procurementService.requisitions.getById(id);
    },
    enabled: !!id,
  });
}

export function useRequisitionsByStatus(status: string) {
  return useQuery({
    queryKey: ['procurement', 'requisitions', 'status', status],
    queryFn: () => procurementService.getRequisitionsByStatus(status),
  });
}

export function useCreateRequisition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { data: Parameters<typeof procurementService.createRequisition>[0]; userId: string; userEmail: string }) =>
      procurementService.createRequisition(input.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'requisitions'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useSubmitRequisition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      procurementService.submitRequisition(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'requisitions'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useApproveRequisition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      procurementService.approveRequisition(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'requisitions'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useRejectRequisition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string; reason?: string }) =>
      procurementService.rejectRequisition(input.id, input.reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'requisitions'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useCancelRequisition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      procurementService.cancelRequisition(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'requisitions'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function usePurchaseOrderList(params: ListParams = {}) {
  const debouncedSearch = useDebouncedValue(params.search, 300);
  const queryParams: ListParams = { ...params, search: debouncedSearch };
  return useQuery({
    queryKey: ['procurement', 'purchaseOrders', 'list', queryParams],
    queryFn: () => procurementService.listPurchaseOrders(queryParams),
    placeholderData: (prev) => prev,
  });
}

export function usePurchaseOrderById(id: string | null) {
  return useQuery({
    queryKey: ['procurement', 'purchaseOrders', id],
    queryFn: async () => {
      if (!id) return null;
      return procurementService.purchaseOrders.getById(id);
    },
    enabled: !!id,
  });
}

export function usePurchaseOrdersByStatus(status: string) {
  return useQuery({
    queryKey: ['procurement', 'purchaseOrders', 'status', status],
    queryFn: () => procurementService.getPurchaseOrdersByStatus(status),
  });
}

export function useCreatePurchaseOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { data: Parameters<typeof procurementService.createPurchaseOrder>[0]; userId: string; userEmail: string }) =>
      procurementService.createPurchaseOrder(input.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'purchaseOrders'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useCreatePurchaseOrderFromRequisition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      requisitionId: string;
      supplierId: string;
      userId: string;
      userEmail: string;
      expectedDelivery?: Date;
      notes?: string;
    }) => procurementService.createPurchaseOrderFromRequisition(
      input.requisitionId,
      input.supplierId,
      input.expectedDelivery,
      input.notes,
    ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'purchaseOrders'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'requisitions'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useApprovePurchaseOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      procurementService.approvePurchaseOrder(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'purchaseOrders'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useSendPurchaseOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      procurementService.sendPurchaseOrder(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'purchaseOrders'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useCancelPurchaseOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      procurementService.cancelPurchaseOrder(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'purchaseOrders'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useGoodsReceiptList(params: ListParams = {}) {
  return useQuery({
    queryKey: ['procurement', 'goodsReceipts', 'list', params],
    queryFn: () => procurementService.listGoodsReceipts(params),
    placeholderData: (prev) => prev,
  });
}

export function useGoodsReceiptById(id: string | null) {
  return useQuery({
    queryKey: ['procurement', 'goodsReceipts', id],
    queryFn: async () => {
      if (!id) return null;
      return procurementService.goodsReceipts.getById(id);
    },
    enabled: !!id,
  });
}

export function useCreateGoodsReceipt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { data: Parameters<typeof procurementService.createGoodsReceipt>[0]; userId: string; userEmail: string }) =>
      procurementService.createGoodsReceipt(input.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'goodsReceipts'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function usePostGoodsReceipt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      procurementService.postGoodsReceipt(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'goodsReceipts'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'purchaseOrders'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['stockMovements'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function useCancelGoodsReceipt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      procurementService.cancelGoodsReceipt(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'goodsReceipts'] });
      queryClient.invalidateQueries({ queryKey: ['procurement', 'dashboard'] });
    },
  });
}

export function usePurchaseReturnsForNcr(ncrId: string | null) {
  return useQuery({
    queryKey: ['procurement', 'purchaseReturns', 'forNcr', ncrId],
    queryFn: () => procurementService.getPurchaseReturnsForNcr(ncrId!),
    enabled: !!ncrId,
  });
}

export function useProcurementDashboard() {
  return useQuery({
    queryKey: ['procurement', 'dashboard'],
    queryFn: () => procurementService.getDashboardSummary(),
  });
}

export function useCreatePurchaseReturn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof procurementService.createPurchaseReturn>[0]) =>
      procurementService.createPurchaseReturn(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'goodsReceipts'] });
      queryClient.invalidateQueries({ queryKey: ['quality', 'ncrs'] });
    },
  });
}

export function usePostPurchaseReturn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => procurementService.postPurchaseReturn(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'goodsReceipts'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['stockMovements'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['quality', 'ncrs'] });
    },
  });
}
