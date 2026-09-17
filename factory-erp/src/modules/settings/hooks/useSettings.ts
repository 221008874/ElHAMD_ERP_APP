import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authService } from '../../../services/AuthService';
import { settingsService } from '../../../services/SettingsService';
import { accountingSettingsService } from '../../../services/AccountingService';
import { useAuthStore } from '../../../stores/authStore';
import type { GeneralSettingsUpdate } from '../../../types/firebase';

export function useGeneralSettings() {
  return useQuery({
    queryKey: ['settings', 'general'],
    queryFn: () => settingsService.getGeneralSettings(),
  });
}

export function useUpdateGeneralSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: GeneralSettingsUpdate) => settingsService.saveGeneralSettings(data),
    onSuccess: async (_saved, variables) => {
      qc.invalidateQueries({ queryKey: ['settings', 'general'] });
      // Sync currency to accounting settings so all operations use the same currency
      if (variables.currency) {
        try {
          await accountingSettingsService.saveSettings({ currency: variables.currency });
          qc.invalidateQueries({ queryKey: ['accounting-settings'] });
        } catch {
          // Non-fatal: accounting settings may not be initialized yet
        }
      }
    },
  });
}

export function useUpdateProfile() {
  const { setUser } = useAuthStore();

  return useMutation({
    mutationFn: async (data: { displayName?: string; phone?: string }) => {
      await authService.updateProfile(data);
      const updated = await authService.getCurrentUser();
      if (updated) setUser(updated);
    },
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: async (data: { currentPassword: string; newPassword: string }) => {
      await authService.changePassword(data.currentPassword, data.newPassword);
    },
  });
}
