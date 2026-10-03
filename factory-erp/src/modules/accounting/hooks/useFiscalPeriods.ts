import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fiscalPeriodService } from '../../../services/FiscalPeriodService';
import { useAuthStore } from '../../../stores/authStore';
import type { FiscalPeriodCreate } from '../../../types/firebase/fiscal_periods';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

// Period close/lock are fired fire-and-forget from a confirm dialog, so the
// hook surfaces failures itself. useToast no-ops outside the provider.
function useMutationErrorToast() {
  const { toast } = useToast();
  return (e: unknown) =>
    toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'حدث خطأ غير متوقع' }) });
}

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
  const onError = useMutationErrorToast();

  return useMutation({
    mutationFn: async (periodId: string) => {
      return fiscalPeriodService.closePeriod(periodId, user?.id ?? '', user?.email ?? '');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fiscalPeriods'] });
    },
    onError,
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
