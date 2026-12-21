import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { accountingService, accountingSettingsService } from '../../../services/AccountingService';
import { useAuthStore } from '../../../stores/authStore';
import type {
  AccountCreate,
  AccountUpdate,
  AccountingSettingsUpdate,
} from '../../../types/firebase';

export function useChartOfAccounts() {
  return useQuery({
    queryKey: ['accounts', 'chart'],
    queryFn: () => accountingService.getChart(),
  });
}

export function usePostingAccounts() {
  return useQuery({
    queryKey: ['accounts', 'posting'],
    queryFn: () => accountingService.getPostingAccounts(),
  });
}

function useActor() {
  const { user } = useAuthStore();
  return {
    userId: user?.id ?? '',
    userEmail: user?.email ?? '',
  };
}

export function useCreateAccount() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (data: AccountCreate) =>
      accountingService.createAccount(data, actor.userId, actor.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
}

export function useUpdateAccount() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: AccountUpdate }) =>
      accountingService.updateAccount(id, data, actor.userId, actor.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
}

export function useDeleteAccount() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (id: string) => accountingService.deleteAccount(id, actor.userId, actor.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
}

export function useSeedDefaultChart() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: () => accountingService.seedDefaultChart(actor.userId, actor.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['accounts'] });
    },
  });
}

export function useAccountingSettings() {
  return useQuery({
    queryKey: ['accounting', 'settings'],
    queryFn: () => accountingSettingsService.getSettings(),
  });
}

export function useSaveAccountingSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: AccountingSettingsUpdate) => accountingSettingsService.saveSettings(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['accounting', 'settings'] });
    },
  });
}
