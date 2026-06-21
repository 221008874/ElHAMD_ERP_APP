import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { inventoryService, type MovementFilters } from '../../../services/InventoryService';
import type { StockTransferCreate } from '../../../types/firebase/stock_transfers';
import type { TransferStatus } from '../../../types/firebase/common';

export interface ListParams {
  search?: string;
  cursor?: unknown;
  pageSize?: number;
  warehouseId?: string;
  lowStockOnly?: boolean;
}

export function useStockLevelList(params: ListParams = {}) {
  return useQuery({
    queryKey: ['stockLevels', 'list', params],
    queryFn: () => inventoryService.listStockLevels(params),
    placeholderData: (prev) => prev,
  });
}

export function useStockLevel(productId: string | null, warehouseId: string | null) {
  return useQuery({
    queryKey: ['stockLevels', productId, warehouseId],
    queryFn: async () => {
      if (!productId || !warehouseId) return null;
      return inventoryService.getOrCreateStockLevel(productId, warehouseId);
    },
    enabled: !!productId && !!warehouseId,
  });
}

export function useStockSummary() {
  return useQuery({
    queryKey: ['inventory', 'summary'],
    queryFn: () => inventoryService.getStockSummary(),
  });
}

export function useLowStock() {
  return useQuery({
    queryKey: ['inventory', 'lowStock'],
    queryFn: () => inventoryService.getLowStock(),
  });
}

export function useNegativeStock() {
  return useQuery({
    queryKey: ['inventory', 'negativeStock'],
    queryFn: () => inventoryService.getNegativeStock(),
  });
}

export function useMovementList(filters: MovementFilters = {}) {
  return useQuery({
    queryKey: ['stockMovements', 'list', filters],
    queryFn: () => inventoryService.listMovements(filters),
    placeholderData: (prev) => prev,
  });
}

export function useMovementsByProduct(productId: string | null) {
  return useQuery({
    queryKey: ['stockMovements', 'byProduct', productId],
    queryFn: () => {
      if (!productId) return [];
      return inventoryService.getMovementsByProduct(productId);
    },
    enabled: !!productId,
  });
}

export function useTransferList(params: { cursor?: unknown; pageSize?: number; status?: TransferStatus } = {}) {
  return useQuery({
    queryKey: ['stockTransfers', 'list', params],
    queryFn: () => inventoryService.listTransfers(params),
    placeholderData: (prev) => prev,
  });
}

export function useTransferById(id: string | null) {
  return useQuery({
    queryKey: ['stockTransfers', id],
    queryFn: () => {
      if (!id) return null;
      return inventoryService.stockTransfers.getById(id);
    },
    enabled: !!id,
  });
}

export function useCreateMovement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { data: Parameters<typeof inventoryService.createMovement>[0]; userId: string; userEmail: string }) =>
      inventoryService.createMovement(input.data, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockMovements'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useCreateTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { data: StockTransferCreate; userId: string; userEmail: string }) =>
      inventoryService.createTransfer(input.data, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockTransfers'] });
    },
  });
}

export function useApproveTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      inventoryService.approveTransfer(input.id, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockTransfers'] });
    },
  });
}

export function useCompleteTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      inventoryService.completeTransfer(input.id, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockTransfers'] });
      queryClient.invalidateQueries({ queryKey: ['stockMovements'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useCancelTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      inventoryService.cancelTransfer(input.id, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockTransfers'] });
    },
  });
}

export function useCreateAdjustment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      productId: string;
      warehouseId: string;
      newQuantity: number;
      reason: string;
      userId: string;
      userEmail: string;
      notes?: string;
      productName?: string;
      productCode?: string;
    }) => inventoryService.createAdjustment(
      input.productId,
      input.warehouseId,
      input.newQuantity,
      input.reason,
      input.userId,
      input.userEmail,
      input.notes,
      input.productName,
      input.productCode,
    ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['stockMovements'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}
