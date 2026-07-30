import { useMutation } from '@tanstack/react-query';
import { authService } from '../../../services/AuthService';
import { useAuthStore } from '../../../stores/authStore';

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
