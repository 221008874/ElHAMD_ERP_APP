import { useQuery } from '@tanstack/react-query';
import { accountingSettingsService } from '../services/AccountingService';

export function useAccountingSettings() {
  return useQuery({
    // Same cache key as the settings page / useBaseCurrency / useCurrencySymbol,
    // so saving Accounting Settings invalidates THIS hook too. It used to have
    // its own key, which left posting gates and smart defaults on stale
    // accounts/currency for the 5-minute staleTime after every save.
    queryKey: ['accounting', 'settings'],
    queryFn: () => accountingSettingsService.getSettings(),
    staleTime: 5 * 60 * 1000, // 5 minutes
    gcTime: 10 * 60 * 1000, // 10 minutes
  });
}