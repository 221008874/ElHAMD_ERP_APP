import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../../stores/authStore';
import type { Permission } from '../../types/firebase/roles';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredPermissions?: Permission[];
  requireAll?: boolean;
}

export function ProtectedRoute({ children, requiredPermissions, requireAll = true }: ProtectedRouteProps) {
  const { user, isLoading, isInitialized, hasAllPermissions, hasAnyPermission } = useAuthStore();
  const location = useLocation();

  if (!isInitialized || isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/auth/login" state={{ from: location }} replace />;
  }

  if (requiredPermissions && requiredPermissions.length > 0) {
    const authorized = requireAll
      ? hasAllPermissions(requiredPermissions)
      : hasAnyPermission(requiredPermissions);

    if (!authorized) {
      // Send the user to the dashboard WITH the reason instead of dropping
      // them silently — DashboardPage surfaces it as an explanatory toast.
      return <Navigate to="/dashboard" state={{ accessDenied: location.pathname }} replace />;
    }
  }

  return <>{children}</>;
}
