import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fiscalPeriodService } from '../../../services/FiscalPeriodService';
import { useAuthStore } from '../../../stores/authStore';
import type { FiscalPeriodCreate } from '../../../types/firebase/fiscal_periods';

export function useFiscalPeriods() {
  return useQuery({
    queryKey: ['fiscalPeriods'],
    queryFn: () => fiscalPeriodService.getAll(),
  });
}

export function useCreateFiscalPeriod() {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();

  return useMutation({
    mutationFn: async (data: FiscalPeriodCreate) => {
      return fiscalPeriodService.createPeriod(data, user?.id ?? '', user?.email ?? '');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fiscalPeriods'] });
    },
  });
}

export function useCloseFiscalPeriod() {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();

  return useMutation({
    mutationFn: async (periodId: string) => {
      return fiscalPeriodService.closePeriod(periodId, user?.id ?? '', user?.email ?? '');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fiscalPeriods'] });
    },
  });
}

export function useLockFiscalPeriod() {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();

  return useMutation({
    mutationFn: async (periodId: string) => {
      return fiscalPeriodService.lockPeriod(periodId, user?.id ?? '');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fiscalPeriods'] });
    },
  });
}
