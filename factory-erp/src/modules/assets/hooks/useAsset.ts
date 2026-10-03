import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { assetService } from '../../../services/AssetService';
import type { AssetStatus, AssetCategory } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

// Asset status changes are fired fire-and-forget from a confirm dialog, so
// the hook surfaces failures itself. useToast no-ops outside the provider.
function useMutationErrorToast() {
  const { toast } = useToast();
  return (e: unknown) =>
    toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'حدث خطأ غير متوقع' }) });
}

export function useAssetList(filters: {
  status?: AssetStatus;
  category?: AssetCategory;
  warehouseId?: string;
  workCenterId?: string;
  criticality?: number;
  search?: string;
  limit?: number;
} = {}) {
  return useQuery({
    queryKey: ['assets', 'list', filters],
    queryFn: () => assetService.listAssets(filters),
  });
}

export function useAsset(id: string) {
  return useQuery({
    queryKey: ['assets', id],
    queryFn: () => assetService.getAssetById(id),
    enabled: !!id,
  });
}

export function useCreateAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof assetService.createAsset>[0]) => assetService.createAsset(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets'] });
    },
  });
}

export function useUpdateAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; data: Parameters<typeof assetService.updateAsset>[1] }) =>
      assetService.updateAsset(params.id, params.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets'] });
    },
  });
}

export function useUpdateAssetStatus() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: (params: { id: string; status: AssetStatus }) =>
      assetService.updateAssetStatus(params.id, params.status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets'] });
    },
    onError,
  });
}

// ── Spare Parts ───────────────────────────────────────────────────────────────

export function useSparePartList(filters: {
  category?: string;
  search?: string;
  lowStock?: boolean;
  linkedToAsset?: string;
  limit?: number;
} = {}) {
  return useQuery({
    queryKey: ['assets', 'spare-parts', filters],
    queryFn: () => assetService.listSpareParts(filters),
  });
}

export function useSparePart(id: string) {
  return useQuery({
    queryKey: ['assets', 'spare-parts', id],
    queryFn: () => assetService.getSparePartById(id),
    enabled: !!id,
  });
}

export function useCreateSparePart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof assetService.createSparePart>[0]) => assetService.createSparePart(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets', 'spare-parts'] });
    },
  });
}

export function useUpdateSparePart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; data: Parameters<typeof assetService.updateSparePart>[1] }) =>
      assetService.updateSparePart(params.id, params.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets', 'spare-parts'] });
    },
  });
}

export function useLowStockSpareParts() {
  return useQuery({
    queryKey: ['assets', 'spare-parts', 'low-stock'],
    queryFn: () => assetService.getLowStockSpareParts(),
  });
}

// ── Spare Part Usage ──────────────────────────────────────────────────────────

export function useSparePartUsageList(filters: {
  workOrderId?: string;
  sparePartId?: string;
  limit?: number;
} = {}) {
  return useQuery({
    queryKey: ['assets', 'spare-part-usage', filters],
    queryFn: () => assetService.listSparePartUsage(filters),
  });
}

export function useRecordSparePartUsage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof assetService.recordSparePartUsage>[0]) =>
      assetService.recordSparePartUsage(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets', 'spare-part-usage'] });
      qc.invalidateQueries({ queryKey: ['assets', 'spare-parts'] });
    },
  });
}
