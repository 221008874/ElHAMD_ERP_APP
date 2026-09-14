import { useQuery } from '@tanstack/react-query';
import { accountingSettingsService } from '../services/AccountingService';

export function useAccountingSettings() {
  return useQuery({
    queryKey: ['accountingSettings'],
    queryFn: () => accountingSettingsService.getSettings(),
    staleTime: 5 * 60 * 1000, // 5 minutes
    gcTime: 10 * 60 * 1000, // 10 minutes
  });
}