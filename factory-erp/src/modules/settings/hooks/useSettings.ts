import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authService } from '../../../services/AuthService';
import { settingsService } from '../../../services/SettingsService';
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings', 'general'] });
    },
  });
}

export function useUpdateProfile() {
  const { setUser } = useAuthStore();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (data: { displayName?: string; phone?: string }) => {
      await authService.updateProfile(data);
      const updated = await authService.getCurrentUser();
      if (updated) setUser(updated);
    },
    onSuccess: () => {
      // The profile edit writes the same `users` document the admin grid and
      // every actor-name map read. Without this, they keep serving the old
      // name/phone for the whole staleTime (5 minutes).
      qc.invalidateQueries({ queryKey: ['users'] });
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
