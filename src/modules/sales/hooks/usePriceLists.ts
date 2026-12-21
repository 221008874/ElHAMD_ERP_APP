import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { priceListService } from '../../../services/PriceListService';
import type { PriceListEntryCreate } from '../../../types/firebase/price_lists';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

// Fired fire-and-forget from an inline action button, so the hook surfaces
// failures itself. useToast no-ops outside the provider.
function useMutationErrorToast() {
  const { toast } = useToast();
  return (e: unknown) =>
    toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'حدث خطأ غير متوقع' }) });
}

export function usePriceLists() {
  return useQuery({
    queryKey: ['sales', 'priceLists'],
    queryFn: () => priceListService.getAll(),
  });
}

export function useCreatePriceEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: PriceListEntryCreate) => priceListService.createEntry(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sales', 'priceLists'] }),
  });
}

export function useSetPriceActive() {
  const qc = useQueryClient();
  const onError = useMutationErrorToast();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => priceListService.setActive(id, isActive),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sales', 'priceLists'] }),
    onError,
  });
}
