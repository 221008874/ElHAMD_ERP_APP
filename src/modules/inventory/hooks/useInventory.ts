import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { inventoryService, type MovementFilters } from '../../../services/InventoryService';
import { lotService } from '../../../services/LotService';
import { serialNumberService } from '../../../services/SerialNumberService';
import { warehouseZoneService, warehouseBinService } from '../../../services/WarehouseLayoutService';
import type { TransferStatus } from '../../../types/firebase/common';
import type { Stocktake } from '../../../types/firebase/stocktakes';
import { useToast } from '../../../components/feedback/toast/Toast';

// Stock-level mutations are fired fire-and-forget from dialogs, so the hook
// surfaces failures itself. useToast no-ops outside the provider.
function useMutationErrorToast() {
  const { toast } = useToast();
  return (e: unknown) =>
    toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'حدث خطأ غير متوقع' }) });
}
import type { StockLotListParams, SerialNumberListParams, WarehouseZoneListParams, WarehouseBinListParams } from '../../../types/firebase';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { toUserMessage } from '../../../lib/errorMessages';

export interface ListParams {
  search?: string;
  cursor?: unknown;
  pageSize?: number;
  warehouseId?: string;
  lowStockOnly?: boolean;
}

export function useStockLevelList(params: ListParams = {}) {
  const debouncedSearch = useDebouncedValue(params.search, 300);
  const queryParams: ListParams = { ...params, search: debouncedSearch };
  return useQuery({
    queryKey: ['stockLevels', 'list', queryParams],
    queryFn: () => inventoryService.listStockLevels(queryParams),
    placeholderData: (prev) => prev,
  });
}

export function useStockLevel(productId: string | null, warehouseId: string | null) {
  return useQuery({
    queryKey: ['stockLevels', productId, warehouseId],
    queryFn: async () => {
      if (!productId || !warehouseId) return null;
      const levels = await inventoryService.getStockLevelsByProduct(productId);
      return levels.find((l) => l.warehouseId === warehouseId) ?? null;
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

export function useTransferList(params: { cursor?: unknown; pageSize?: number; status?: TransferStatus; search?: string } = {}) {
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
      inventoryService.createMovement(input.data),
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
    mutationFn: (input: { data: Parameters<typeof inventoryService.createTransfer>[0]; userId: string; userEmail: string }) =>
      inventoryService.createTransfer(input.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockTransfers'] });
    },
  });
}

export function useApproveTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      inventoryService.approveTransfer(input.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockTransfers'] });
    },
  });
}

export function useCompleteTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      inventoryService.completeTransfer(input.id),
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
      inventoryService.cancelTransfer(input.id),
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

export function useUpdateStockMinimum() {
  const queryClient = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (input: { id: string; minimum: number }) =>
      inventoryService.setMinimumStockLevel(input.id, input.minimum),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError,
  });
}

export function useLotList(params: StockLotListParams = {}) {
  const debouncedSearch = useDebouncedValue(params.search, 300);
  const queryParams: StockLotListParams = { ...params, search: debouncedSearch };
  return useQuery({
    queryKey: ['stockLots', 'list', queryParams],
    queryFn: () => lotService.listLots(queryParams),
    placeholderData: (prev) => prev,
  });
}

export function useLotById(id: string | null) {
  return useQuery({
    queryKey: ['stockLots', id],
    queryFn: () => {
      if (!id) return null;
      return lotService.getById(id);
    },
    enabled: !!id,
  });
}

export function useLotByNumber(lotNumber: string | null) {
  return useQuery({
    queryKey: ['stockLots', 'number', lotNumber],
    queryFn: () => {
      if (!lotNumber) return null;
      return lotService.getLotByNumber(lotNumber);
    },
    enabled: !!lotNumber,
  });
}

export function useExpiringLots(daysAhead: number = 30) {
  return useQuery({
    queryKey: ['stockLots', 'expiring', daysAhead],
    queryFn: () => lotService.getExpiringLots(daysAhead),
  });
}

export function useCreateLot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof lotService.createLot>[0]) =>
      lotService.createLot(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockLots'] });
      // createLot also raises stock_levels, so the stock pages/dashboard would
      // otherwise serve a stale quantity for the 5-minute staleTime.
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useUpdateLot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof lotService.updateLot>[1] }) =>
      lotService.updateLot(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stockLots'] });
      // A quarantine/release moves held quantity on the stock level.
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useSerialNumberList(params: SerialNumberListParams = {}) {
  const debouncedSearch = useDebouncedValue(params.search, 300);
  const queryParams: SerialNumberListParams = { ...params, search: debouncedSearch };
  return useQuery({
    queryKey: ['serialNumbers', 'list', queryParams],
    queryFn: () => serialNumberService.listSerialNumbers(queryParams),
    placeholderData: (prev) => prev,
  });
}

export function useSerialNumberById(id: string | null) {
  return useQuery({
    queryKey: ['serialNumbers', id],
    queryFn: () => {
      if (!id) return null;
      return serialNumberService.getById(id);
    },
    enabled: !!id,
  });
}

export function useSerialNumberScan(serialNumber: string | null) {
  return useQuery({
    queryKey: ['serialNumbers', 'scan', serialNumber],
    queryFn: () => {
      if (!serialNumber) return null;
      return serialNumberService.scanSerialNumber(serialNumber);
    },
    enabled: !!serialNumber,
  });
}

export function useCreateSerialNumber() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof serialNumberService.createSerialNumber>[0]) =>
      serialNumberService.createSerialNumber(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['serialNumbers'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useUpdateSerialNumber() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof serialNumberService.updateSerialNumber>[1] }) =>
      serialNumberService.updateSerialNumber(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['serialNumbers'] });
    },
  });
}

export function useMoveSerialNumber() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (movement: Parameters<typeof serialNumberService.moveSerialNumber>[0]) =>
      serialNumberService.moveSerialNumber(movement),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['serialNumbers'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useWarehouseZoneList(params: WarehouseZoneListParams = {}) {
  const debouncedSearch = useDebouncedValue(params.search, 300);
  const queryParams: WarehouseZoneListParams = { ...params, search: debouncedSearch };
  return useQuery({
    queryKey: ['warehouseZones', 'list', queryParams],
    queryFn: () => warehouseZoneService.listZones(queryParams),
    placeholderData: (prev) => prev,
  });
}

export function useWarehouseZoneById(id: string | null) {
  return useQuery({
    queryKey: ['warehouseZones', id],
    queryFn: () => {
      if (!id) return null;
      return warehouseZoneService.getById(id);
    },
    enabled: !!id,
  });
}

export function useCreateWarehouseZone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof warehouseZoneService.createZone>[0]) =>
      warehouseZoneService.createZone(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['warehouseZones'] });
    },
  });
}

export function useUpdateWarehouseZone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof warehouseZoneService.updateZone>[1] }) =>
      warehouseZoneService.updateZone(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['warehouseZones'] });
    },
  });
}

export function usePutawayToBin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { productId: string; warehouseId: string; binId: string; quantity: number }) =>
      inventoryService.putawayToBin(input.productId, input.warehouseId, input.binId, input.quantity),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['warehouseBins'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function usePutawayGoodsReceiptItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { grId: string; productId: string; binId: string; quantity: number }) =>
      inventoryService.putawayGoodsReceiptItem(input.grId, input.productId, input.binId, input.quantity),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['procurement', 'goodsReceipts'] });
      queryClient.invalidateQueries({ queryKey: ['warehouseBins'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useWarehouseBinList(params: WarehouseBinListParams = {}) {
  const debouncedSearch = useDebouncedValue(params.search, 300);
  const queryParams: WarehouseBinListParams = { ...params, search: debouncedSearch };
  return useQuery({
    queryKey: ['warehouseBins', 'list', queryParams],
    queryFn: () => warehouseBinService.listBins(queryParams),
    placeholderData: (prev) => prev,
  });
}

export function useWarehouseBinById(id: string | null) {
  return useQuery({
    queryKey: ['warehouseBins', id],
    queryFn: () => {
      if (!id) return null;
      return warehouseBinService.getById(id);
    },
    enabled: !!id,
  });
}

export function useCreateWarehouseBin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof warehouseBinService.createBin>[0]) =>
      warehouseBinService.createBin(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['warehouseBins'] });
    },
  });
}

export function useUpdateWarehouseBin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof warehouseBinService.updateBin>[1] }) =>
      warehouseBinService.updateBin(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['warehouseBins'] });
    },
  });
}

// ── Stocktakes (physical count) ─────────────────────────────────────

export function useStocktakeList(params: { cursor?: unknown; pageSize?: number; status?: Stocktake['status'] } = {}) {
  return useQuery({
    queryKey: ['stocktakes', 'list', params],
    queryFn: () => inventoryService.listStocktakes(params),
    placeholderData: (prev) => prev,
  });
}

export function useCreateStocktake() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (input: { data: Parameters<typeof inventoryService.createStocktake>[0] }) =>
      inventoryService.createStocktake(input.data),
    onSuccess: (take) => {
      queryClient.invalidateQueries({ queryKey: ['stocktakes'] });
      toast({ type: 'success', title: 'تم إنشاء الجرد', description: `أُنشئ الجرد ${take.takeNumber} كمسودة — جمّد ثم سجّل العدّ.` });
    },
    onError: (e) => {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء الجرد' }) });
    },
  });
}

export function useFreezeStocktake() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (id: string) => inventoryService.freezeStocktake(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stocktakes'] });
      toast({ type: 'success', title: 'تم التجميد', description: 'تم تثبيت الكميات وقت التجميد كخط أساس للعد.' });
    },
    onError: (e) => {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تجميد الجرد' }) });
    },
  });
}

export function useRecordStocktakeCounts() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (input: { id: string; counts: Parameters<typeof inventoryService.recordStocktakeCounts>[1] }) =>
      inventoryService.recordStocktakeCounts(input.id, input.counts),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stocktakes'] });
      toast({ type: 'success', title: 'تم تسجيل العدّ', description: 'حُسبت الفروقات مقابل الكميات المجمّدة.' });
    },
    onError: (e) => {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تسجيل العدّ' }) });
    },
  });
}

export function useApproveStocktake() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (id: string) => inventoryService.approveStocktake(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stocktakes'] });
      queryClient.invalidateQueries({ queryKey: ['stockLevels'] });
      queryClient.invalidateQueries({ queryKey: ['stockMovements'] });
      toast({ type: 'success', title: 'تم اعتماد الجرد', description: 'رُحّلت الفروقات كتسويات مخزون.' });
    },
    onError: (e) => {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل اعتماد الجرد' }) });
    },
  });
}

export function useCancelStocktake() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (id: string) => inventoryService.cancelStocktake(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stocktakes'] });
      toast({ type: 'info', title: 'تم إلغاء الجرد' });
    },
    onError: (e) => {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إلغاء الجرد' }) });
    },
  });
}
