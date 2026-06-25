import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom';
import { AppLayout } from '../layouts/AppLayout';
import { AuthLayout } from '../layouts/AuthLayout';
import { ProtectedRoute } from '../components/ProtectedRoute';
import type { Permission } from '../../types/firebase/roles';

const DashboardPage = lazy(() => import('../pages/DashboardPage'));
const NotFoundPage = lazy(() => import('../pages/NotFoundPage'));
const LoginPage = lazy(() => import('../../modules/auth/pages/LoginPage'));
const CategoriesPage = lazy(() => import('../../modules/master-data/pages/CategoriesPage'));
const ProductsPage = lazy(() => import('../../modules/master-data/pages/ProductsPage'));
const SuppliersPage = lazy(() => import('../../modules/master-data/pages/SuppliersPage'));
const CustomersPage = lazy(() => import('../../modules/master-data/pages/CustomersPage'));
const WarehousesPage = lazy(() => import('../../modules/master-data/pages/WarehousesPage'));
const LocationsPage = lazy(() => import('../../modules/master-data/pages/LocationsPage'));
const InventoryDashboardPage = lazy(() => import('../../modules/inventory/pages/InventoryDashboardPage'));
const StockLevelsPage = lazy(() => import('../../modules/inventory/pages/StockLevelsPage'));
const StockMovementsPage = lazy(() => import('../../modules/inventory/pages/StockMovementsPage'));
const StockTransfersPage = lazy(() => import('../../modules/inventory/pages/StockTransfersPage'));
const StockAdjustmentsPage = lazy(() => import('../../modules/inventory/pages/StockAdjustmentsPage'));
const ProcurementDashboardPage = lazy(() => import('../../modules/procurement/pages/ProcurementDashboardPage'));
const RequisitionsPage = lazy(() => import('../../modules/procurement/pages/RequisitionsPage'));
const PurchaseOrdersPage = lazy(() => import('../../modules/procurement/pages/PurchaseOrdersPage'));
const GoodsReceiptsPage = lazy(() => import('../../modules/procurement/pages/GoodsReceiptsPage'));
const ProductionDashboardPage = lazy(() => import('../../modules/production/pages/ProductionDashboardPage'));
const BomsPage = lazy(() => import('../../modules/production/pages/BomsPage'));
const ProductionOrdersPage = lazy(() => import('../../modules/production/pages/ProductionOrdersPage'));
const SalesPage = lazy(() => import('../../modules/sales/pages/SalesPage'));
const ReportsPage = lazy(() => import('../../modules/reports/pages/ReportsPage'));
const ProfilePage = lazy(() => import('../../modules/settings/pages/ProfilePage'));
const ChangePasswordPage = lazy(() => import('../../modules/settings/pages/ChangePasswordPage'));
const DocumentsPage = lazy(() => import('../../modules/documents/pages/DocumentsPage'));
const UsersPage = lazy(() => import('../../modules/admin/pages/UsersPage'));

function LazyLoad({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

interface ProtectedRouteConfigProps {
  children: ReactNode;
  requiredPermissions?: Permission[];
  requireAll?: boolean;
}

function ProtectedRouteConfig({ children, requiredPermissions, requireAll }: ProtectedRouteConfigProps) {
  return (
    <ProtectedRoute requiredPermissions={requiredPermissions} requireAll={requireAll}>
      {children}
    </ProtectedRoute>
  );
}

const AuthOutlet = () => (
  <AuthLayout>
    <LazyLoad><Outlet /></LazyLoad>
  </AuthLayout>
);

const AppOutlet = () => (
  <ProtectedRoute>
    <AppLayout />
  </ProtectedRoute>
);

export const router = createBrowserRouter([
  {
    path: '/auth',
    element: <AuthOutlet />,
    children: [
      { index: true, element: <Navigate to="/auth/login" replace /> },
      { path: 'login', element: <LoginPage /> },
    ],
  },
  {
    path: '/',
    element: <AppOutlet />,
    children: [
      { index: true, element: <Navigate to="/dashboard" replace /> },
      { path: 'dashboard', element: <DashboardPage /> },
      {
        path: 'master-data',
        children: [
          { index: true, element: <Navigate to="/master-data/categories" replace /> },
          { path: 'categories', element: <ProtectedRouteConfig requiredPermissions={['categories:read']}><CategoriesPage /></ProtectedRouteConfig> },
          { path: 'products', element: <ProtectedRouteConfig requiredPermissions={['products:read']}><ProductsPage /></ProtectedRouteConfig> },
          { path: 'suppliers', element: <ProtectedRouteConfig requiredPermissions={['suppliers:read']}><SuppliersPage /></ProtectedRouteConfig> },
          { path: 'customers', element: <ProtectedRouteConfig requiredPermissions={['customers:read']}><CustomersPage /></ProtectedRouteConfig> },
          { path: 'warehouses', element: <ProtectedRouteConfig requiredPermissions={['warehouses:read']}><WarehousesPage /></ProtectedRouteConfig> },
          { path: 'locations', element: <ProtectedRouteConfig requiredPermissions={['locations:read']}><LocationsPage /></ProtectedRouteConfig> },
        ],
      },
      {
        path: 'inventory',
        element: <ProtectedRouteConfig requiredPermissions={['inventory:read']}>
          <LazyLoad><Outlet /></LazyLoad>
        </ProtectedRouteConfig>,
        children: [
          { index: true, element: <Navigate to="/inventory/dashboard" replace /> },
          { path: 'dashboard', element: <InventoryDashboardPage /> },
          { path: 'stock-levels', element: <StockLevelsPage /> },
          { path: 'movements', element: <StockMovementsPage /> },
          { path: 'transfers', element: <StockTransfersPage /> },
          { path: 'adjustments', element: <StockAdjustmentsPage /> },
        ],
      },
      {
        path: 'procurement',
        element: <ProtectedRouteConfig requiredPermissions={['procurement:read']}>
          <LazyLoad><Outlet /></LazyLoad>
        </ProtectedRouteConfig>,
        children: [
          { index: true, element: <Navigate to="/procurement/dashboard" replace /> },
          { path: 'dashboard', element: <ProcurementDashboardPage /> },
          { path: 'requisitions', element: <RequisitionsPage /> },
          { path: 'purchase-orders', element: <PurchaseOrdersPage /> },
          { path: 'goods-receipts', element: <GoodsReceiptsPage /> },
        ],
      },
      {
        path: 'production',
        element: <ProtectedRouteConfig requiredPermissions={['production:read']}>
          <LazyLoad><Outlet /></LazyLoad>
        </ProtectedRouteConfig>,
        children: [
          { index: true, element: <Navigate to="/production/dashboard" replace /> },
          { path: 'dashboard', element: <ProductionDashboardPage /> },
          { path: 'boms', element: <BomsPage /> },
          { path: 'orders', element: <ProductionOrdersPage /> },
        ],
      },
      { path: 'sales', element: <SalesPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'documents', element: <ProtectedRouteConfig requiredPermissions={['documents:read']}><DocumentsPage /></ProtectedRouteConfig> },
      { path: 'users', element: <ProtectedRouteConfig requiredPermissions={['users:read']}><UsersPage /></ProtectedRouteConfig> },
      {
        path: 'settings',
        children: [
          { index: true, element: <Navigate to="/settings/profile" replace /> },
          { path: 'profile', element: <ProfilePage /> },
          { path: 'password', element: <ChangePasswordPage /> },
        ],
      },
    ],
  },
  {
    path: '*',
    element: <NotFoundPage />,
  },
]);
