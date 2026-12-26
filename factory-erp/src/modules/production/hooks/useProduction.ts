import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { productionService } from '../../../services/ProductionService';
import { productionLotService } from '../../../services/ProductionLotService';
import { workCenterService } from '../../../services/WorkCenterService';
import { routingService } from '../../../services/RoutingService';
import { bomRevisionService } from '../../../services/BomRevisionService';
import { productionStageService } from '../../../services/ProductionStageService';
import { productionCostSummaryService } from '../../../services/ProductionCostSummaryService';
import { capacityPlanningService } from '../../../services/CapacityPlanningService';
import type { CapacityPlanningSettings } from '../../../services/CapacityPlanning';
import type { ListParams } from '../../../services/ProductionService';
import type { WorkCenterListParams, ProductionRoutingListParams, BomRevisionListParams, ProductionStageListParams } from '../../../types/firebase';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';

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

export function useProductionOrderList(params: ListParams & { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['production', 'orders', 'list', params],
    queryFn: () => productionService.listProductionOrders(params),
    enabled: params.enabled ?? true,
    placeholderData: (prev) => prev,
  });
}

export function useOrdersByStatus(status: string) {
  return useQuery({
    queryKey: ['production', 'orders', 'status', status],
    queryFn: () => productionService.getOrdersByStatus(status),
  });
}

export function useOpenOrdersByBom(bomId: string | null) {
  return useQuery({
    queryKey: ['production', 'orders', 'openByBom', bomId],
    queryFn: () => productionService.getOpenOrdersByBom(bomId!),
    enabled: !!bomId,
  });
}

// ── تشغيلة (production lots) ─────────────────────────────────────────────────

export interface LotListParams {
  cursor?: unknown;
  pageSize?: number;
  status?: string;
  search?: string;
  /** Field the search term matches; defaults to the lot number. */
  searchField?: 'lotNumber' | 'name';
  enabled?: boolean;
}

export function useLotList(params: LotListParams = {}) {
  const { enabled, ...rest } = params;
  return useQuery({
    queryKey: ['production', 'lots', 'list', rest],
    queryFn: () => productionLotService.listLots(rest),
    enabled: enabled ?? true,
    placeholderData: (prev) => prev,
  });
}

/** Open (planned | in_progress) lots for the order-form picker. */
export function useOpenLots() {
  return useQuery({
    queryKey: ['production', 'lots', 'open'],
    queryFn: async () => {
      const planned = await productionLotService.listLots({ status: 'planned', pageSize: 100 });
      const running = await productionLotService.listLots({ status: 'in_progress', pageSize: 100 });
      return [...planned.data, ...running.data];
    },
  });
}

export function useLotById(lotId: string | null) {
  return useQuery({
    queryKey: ['production', 'lots', 'detail', lotId],
    queryFn: () => productionLotService.getLotById(lotId!),
    enabled: !!lotId,
  });
}

export function useOrdersByLot(lotId: string | null) {
  return useQuery({
    queryKey: ['production', 'orders', 'byLot', lotId],
    queryFn: () => productionLotService.getOrdersByLot(lotId!),
    enabled: !!lotId,
  });
}

function invalidateLotsAndOrders(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ['production', 'lots'] });
  queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
  queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
}

/**
 * Stock-affecting production transitions (start reserves components,
 * short-close/cancel release them, completion consumes and receives) must
 * refresh the inventory screens too, or they show a stale availability for the
 * whole staleTime window.
 */
function invalidateStock(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
  queryClient.invalidateQueries({ queryKey: ['stockMovements'] });
  queryClient.invalidateQueries({ queryKey: ['inventory'] });
}

export function useCreateLot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof productionLotService.createLot>[0]) =>
      productionLotService.createLot(data),
    onSuccess: () => invalidateLotsAndOrders(queryClient),
  });
}

export function useStartLot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; issuedQuantities?: Parameters<typeof productionLotService.startLot>[1]; notes?: string }) =>
      productionLotService.startLot(input.id, input.issuedQuantities, input.notes),
    onSuccess: () => invalidateLotsAndOrders(queryClient),
  });
}

/** Correct a running lot's recorded machine-load weights (reason required). */
export function useUpdateLotWeights() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      id: string;
      issuedQuantities: Parameters<typeof productionLotService.updateIssuedQuantities>[1];
      reason: string;
    }) => productionLotService.updateIssuedQuantities(input.id, input.issuedQuantities, input.reason),
    onSuccess: () => invalidateLotsAndOrders(queryClient),
  });
}

export function useCompleteLot() {  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => productionLotService.completeLot(id),
    onSuccess: () => invalidateLotsAndOrders(queryClient),
  });
}

export function useCancelLot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; reason?: string }) => productionLotService.cancelLot(input.id, input.reason),
    onSuccess: () => invalidateLotsAndOrders(queryClient),
  });
}

export function useCreateBom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { data: Parameters<typeof productionService.createBom>[0]; userId: string; userEmail: string }) =>
      productionService.createBom(input.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'boms'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useUpdateBom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; data: Parameters<typeof productionService.updateBom>[1] }) =>
      productionService.updateBom(input.id, input.data),
    onSuccess: () => {
      // The dashboard shows BOM counts/active versions, so it is affected too.
      queryClient.invalidateQueries({ queryKey: ['production', 'boms'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useCreateProductionOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { data: Parameters<typeof productionService.createProductionOrder>[0]; userId: string; userEmail: string }) =>
      productionService.createProductionOrder(input.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useCreateProductionBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof productionService.createProductionBatch>[0]) =>
      productionService.createProductionBatch(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'lots'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
    },
  });
}

export function useActivateBom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      productionService.activateBom(input.id),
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
      productionService.archiveBom(input.id),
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
      productionService.approveProductionOrder(input.id),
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
      productionService.startProduction(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
      // Starting takes the material hold (reservedQuantity on stock levels).
      invalidateStock(queryClient);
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
      scrapQuantity?: number;
      scrapReason?: string;
      reworkQuantity?: number;
      reworkNotes?: string;
      /** Reason for exceeding the order quantity (requires production:approve). */
      overproductionReason?: string;
      /** Per-submission idempotency key: a retry of the same submit is a no-op. */
      completionKey?: string;
    }) => productionService.completeProduction(
      input.id,
      input.producedQuantity,
      input.warehouseId,
      {
        scrapQuantity: input.scrapQuantity,
        scrapReason: input.scrapReason,
        reworkQuantity: input.reworkQuantity,
        reworkNotes: input.reworkNotes,
        overproductionOverride: input.overproductionReason
          ? { reason: input.overproductionReason }
          : undefined,
        completionKey: input.completionKey,
      },
    ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['stockMovements'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      // A gated completion creates an inspection and moves stock into
      // quarantine, so the quality screens are stale too.
      queryClient.invalidateQueries({ queryKey: ['quality'] });
    },
  });
}

export function useShortCloseProductionOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; reason: string; userId: string; userEmail: string }) =>
      productionService.shortCloseProductionOrder(input.id, input.reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
      // Short-close gives the abandoned remainder of the hold back.
      invalidateStock(queryClient);
    },
  });
}

export function useCancelProductionOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; reason?: string; userId: string; userEmail: string }) =>
      productionService.cancelProductionOrder(input.id, input.reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['production', 'dashboard'] });
      // Cancel returns the whole material hold to the pool.
      invalidateStock(queryClient);
    },
  });
}

export function useProductionDashboard() {
  return useQuery({
    queryKey: ['production', 'dashboard'],
    queryFn: () => productionService.getDashboardSummary(),
  });
}

export function useWorkCenterList(params: WorkCenterListParams = {}) {
  const debouncedSearch = useDebouncedValue(params.search, 300);
  const queryParams: WorkCenterListParams = { ...params, search: debouncedSearch };
  return useQuery({
    queryKey: ['production', 'workCenters', 'list', queryParams],
    queryFn: () => workCenterService.listWorkCenters(queryParams),
    placeholderData: (prev) => prev,
  });
}

export function useCapacityPlan(settings: CapacityPlanningSettings | null) {
  return useQuery({
    queryKey: ['production', 'capacity', 'plan', settings],
    queryFn: () => capacityPlanningService.getCapacityPlan(settings!),
    enabled: !!settings?.startDate && !!settings?.endDate,
    placeholderData: (prev) => prev,
  });
}

export function useWorkCenterById(id: string | null) {
  return useQuery({
    queryKey: ['production', 'workCenters', id],
    queryFn: () => {
      if (!id) return null;
      return workCenterService.getById(id);
    },
    enabled: !!id,
  });
}

export function useAvailableWorkCenters() {
  return useQuery({
    queryKey: ['production', 'workCenters', 'available'],
    queryFn: () => workCenterService.getAvailableWorkCenters(),
  });
}

export function useSuggestedWorkCenterCode() {
  return useQuery({
    queryKey: ['production', 'workCenters', 'suggestedCode'],
    queryFn: () => workCenterService.suggestNextCode(),
    staleTime: 0,
  });
}

export function useCreateWorkCenter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof workCenterService.createWorkCenter>[0]) =>
      workCenterService.createWorkCenter(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'workCenters'] });
    },
  });
}

export function useUpdateWorkCenter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof workCenterService.updateWorkCenter>[1] }) =>
      workCenterService.updateWorkCenter(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'workCenters'] });
    },
  });
}

export function useRoutingList(params: ProductionRoutingListParams = {}) {
  const debouncedSearch = useDebouncedValue(params.search, 300);
  const queryParams: ProductionRoutingListParams = { ...params, search: debouncedSearch };
  return useQuery({
    queryKey: ['production', 'routings', 'list', queryParams],
    queryFn: () => routingService.listRoutings(queryParams),
    placeholderData: (prev) => prev,
  });
}

export function useRoutingById(id: string | null) {
  return useQuery({
    queryKey: ['production', 'routings', id],
    queryFn: () => {
      if (!id) return null;
      return routingService.getById(id);
    },
    enabled: !!id,
  });
}

export function useRoutingsByProduct(productId: string | null) {
  return useQuery({
    queryKey: ['production', 'routings', 'product', productId],
    queryFn: () => {
      if (!productId) return [];
      return routingService.getRoutingsByProduct(productId);
    },
    enabled: !!productId,
  });
}

export function useCreateRouting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof routingService.createRouting>[0]) =>
      routingService.createRouting(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'routings'] });
    },
  });
}

export function useUpdateRouting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof routingService.updateRouting>[1] }) =>
      routingService.updateRouting(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'routings'] });
    },
  });
}

export function useActivateRouting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => routingService.activateRouting(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'routings'] });
    },
  });
}

export function useBomRevisionList(params: BomRevisionListParams = {}) {
  return useQuery({
    queryKey: ['production', 'bomRevisions', 'list', params],
    queryFn: () => bomRevisionService.listRevisions(params),
    placeholderData: (prev) => prev,
  });
}

export function useRevisionsByBom(bomId: string | null) {
  return useQuery({
    queryKey: ['production', 'bomRevisions', 'bom', bomId],
    queryFn: () => {
      if (!bomId) return [];
      return bomRevisionService.getRevisionsByBom(bomId);
    },
    enabled: !!bomId,
  });
}

export function useCreateBomRevision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof bomRevisionService.createRevision>[0]) =>
      bomRevisionService.createRevision(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'bomRevisions'] });
    },
  });
}

export function useApproveBomRevision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bomRevisionService.approveRevision(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'bomRevisions'] });
    },
  });
}

export function useSupersedeBomRevision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bomRevisionService.supersedeRevision(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'bomRevisions'] });
    },
  });
}

export function useProductionStageList(params: ProductionStageListParams = {}) {
  return useQuery({
    queryKey: ['production', 'stages', 'list', params],
    queryFn: () => productionStageService.listStages(params),
    placeholderData: (prev) => prev,
  });
}

export function useStagesByOrder(productionOrderId: string | null) {
  return useQuery({
    queryKey: ['production', 'stages', 'order', productionOrderId],
    queryFn: () => {
      if (!productionOrderId) return [];
      return productionStageService.getStagesByOrder(productionOrderId);
    },
    enabled: !!productionOrderId,
  });
}

export function useOrderProgress(productionOrderId: string | null) {
  return useQuery({
    queryKey: ['production', 'stages', 'progress', productionOrderId],
    queryFn: () => {
      if (!productionOrderId) return null;
      return productionStageService.getOrderProgress(productionOrderId);
    },
    enabled: !!productionOrderId,
  });
}

export function useStartStage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, assignedTo, assignedToName, quantityStarted }: {
      id: string;
      assignedTo?: string;
      assignedToName?: string;
      quantityStarted?: number;
    }) => productionStageService.startStage(id, assignedTo, assignedToName, quantityStarted),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'stages'] });
    },
  });
}

export function useCompleteStage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, quantityCompleted, quantityScrapped }: {
      id: string;
      quantityCompleted: number;
      quantityScrapped?: number;
    }) => productionStageService.completeStage(id, quantityCompleted, quantityScrapped),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['production', 'stages'] });
    },
  });
}

export function useProductionOrderById(id: string | null) {
  return useQuery({
    queryKey: ['production', 'orders', id],
    queryFn: () => {
      if (!id) return null;
      return productionService.productionOrders.getById(id);
    },
    enabled: !!id,
  });
}

export function useProductionCostSummary() {
  return useQuery({
    queryKey: ['production', 'costSummary'],
    queryFn: () => productionCostSummaryService.getCompletedOrdersCostSummary(),
  });
}

export function useProductionCostTrend(months: number = 6) {
  return useQuery({
    queryKey: ['production', 'costTrend', months],
    queryFn: () => productionCostSummaryService.getCostTrend(months),
  });
}
