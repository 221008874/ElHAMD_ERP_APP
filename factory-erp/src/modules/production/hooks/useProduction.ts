import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { productionService } from '../../../services/ProductionService';
import type { BomCreate } from '../../../types/firebase/boms';
import type { ProductionOrderCreate } from '../../../types/firebase/production_orders';
import type { ListParams } from '../../../services/ProductionService';

export function useBomList(params: ListParams = {}) {
  return useQuery({
    queryKey: ['production', 'boms', 'list', params],
    queryFn: () => productionService.listBoms(params),
    placeholderData: (prev) => prev,
  });
}

export function useActiveBoms() {
  return useQuery({
    queryKey: ['production', 'boms', 'active'],
    queryFn: () => productionService.getActiveBoms(),
  });
}

export function useProductionOrderList(params: ListParams = {}) {
  return useQuery({
    queryKey: ['production', 'orders', 'list', params],
    queryFn: () => productionService.listProductionOrders(params),
    placeholderData: (prev) => prev,
  });
}

export function useOrdersByStatus(status: string) {
  return useQuery({
    queryKey: ['production', 'orders', 'status', status],
    queryFn: () => productionService.getOrdersByStatus(status),
  });
}

export function useCreateBom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { data: BomCreate; userId: string; userEmail: string }) =>
      productionService.createBom(input.data, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'boms'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useCreateProductionOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { data: ProductionOrderCreate; userId: string; userEmail: string }) =>
      productionService.createProductionOrder(input.data, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useActivateBom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      productionService.activateBom(input.id, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'boms'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useArchiveBom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      productionService.archiveBom(input.id, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'boms'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useApproveProductionOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      productionService.approveProductionOrder(input.id, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useStartProduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      productionService.startProduction(input.id, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useCompleteProduction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      id: string;
      producedQuantity: number;
      warehouseId: string;
      userId: string;
      userEmail: string;
    }) => productionService.completeProduction(
      input.id,
      input.producedQuantity,
      input.warehouseId,
      input.userId,
      input.userEmail,
    ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['stockMovements'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useCancelProductionOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      productionService.cancelProductionOrder(input.id, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useProductionDashboard() {
  return useQuery({
    queryKey: ['production', 'dashboard'],
    queryFn: () => productionService.getDashboardSummary(),
  });
}
