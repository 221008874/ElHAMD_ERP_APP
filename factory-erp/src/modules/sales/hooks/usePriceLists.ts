import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { priceListService } from '../../../services/PriceListService';
import type { PriceListEntryCreate } from '../../../types/firebase/price_lists';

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
  // No onError toast here: the page that fires this owns the message (and it
  // would otherwise show the same failure twice).
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => priceListService.setActive(id, isActive),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sales', 'priceLists'] }),
  });
}
