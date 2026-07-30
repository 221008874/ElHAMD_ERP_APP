import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';

export function useAuth() {
  const navigate = useNavigate();
  const {
    user,
    role,
    isLoading,
    isInitialized,
    error,
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    login,
    logout,
    clearError,
  } = useAuthStore();

  const handleLogin = useCallback(async (email: string, password: string) => {
    await login(email, password);
    navigate('/dashboard');
  }, [login, navigate]);

  const handleLogout = useCallback(async () => {
    await logout();
    navigate('/auth/login');
  }, [logout, navigate]);

  return {
    user,
    role,
    isLoading,
    isInitialized,
    error,
    isAuthenticated: !!user,
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    login: handleLogin,
    logout: handleLogout,
    clearError,
  };
}
