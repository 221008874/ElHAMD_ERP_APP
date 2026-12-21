import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';

export function useAuth() {
  const navigate = useNavigate();
  const location = useLocation();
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
    // Return to the page the user originally requested (saved by
    // ProtectedRoute), falling back to the dashboard for direct logins.
    const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
    navigate(from && from.startsWith('/') ? from : '/dashboard', { replace: true });
  }, [login, navigate, location.state]);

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
