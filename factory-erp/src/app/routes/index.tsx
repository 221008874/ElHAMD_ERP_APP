import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom';
import { AppLayout } from '../layouts/AppLayout';
import { AuthLayout } from '../layouts/AuthLayout';
import { ProtectedRoute } from '../components/ProtectedRoute';
import { RouteError } from '../components/RouteError';
import { PageTransition } from '../../components/motion/PageTransition';
import { useAuthStore } from '../../stores/authStore';
import { Permissions } from '../../constants/permissions';
import type { Permission } from '../../types/firebase/roles';

const DashboardPage = lazy(() => import('../pages/DashboardPage'));
const ApprovalsPage = lazy(() => import('../pages/ApprovalsPage'));
const NotFoundPage = lazy(() => import('../pages/NotFoundPage'));
const LoginPage = lazy(() => import('../../modules/auth/pages/LoginPage'));
const CategoriesPage = lazy(() => import('../../modules/master-data/pages/CategoriesPage'));
const ProductsPage = lazy(() => import('../../modules/master-data/pages/ProductsPage'));
const SuppliersPage = lazy(() => import('../../modules/master-data/pages/SuppliersPage'));
const CustomersPage = lazy(() => import('../../modules/master-data/pages/CustomersPage'));
const WarehousesPage = lazy(() => import('../../modules/master-data/pages/WarehousesPage'));
const LocationsPage = lazy(() => import('../../modules/master-data/pages/LocationsPage'));
const EmployeesPage = lazy(() => import('../../modules/hr/pages/EmployeesPage'));
const AttendancePage = lazy(() => import('../../modules/hr/pages/AttendancePage'));
const PayrollPage = lazy(() => import('../../modules/hr/pages/PayrollPage'));
const InventoryDashboardPage = lazy(() => import('../../modules/inventory/pages/InventoryDashboardPage'));
const StockLevelsPage = lazy(() => import('../../modules/inventory/pages/StockLevelsPage'));
const StockMovementsPage = lazy(() => import('../../modules/inventory/pages/StockMovementsPage'));
const StockTransfersPage = lazy(() => import('../../modules/inventory/pages/StockTransfersPage'));
const StockAdjustmentsPage = lazy(() => import('../../modules/inventory/pages/StockAdjustmentsPage'));
const LotsPage = lazy(() => import('../../modules/inventory/pages/LotsPage'));
const SerialNumbersPage = lazy(() => import('../../modules/inventory/pages/SerialNumbersPage'));
const WarehouseLayoutPage = lazy(() => import('../../modules/inventory/pages/WarehouseLayoutPage'));
const StocktakesPage = lazy(() => import('../../modules/inventory/pages/StocktakesPage'));
const ProcurementDashboardPage = lazy(() => import('../../modules/procurement/pages/ProcurementDashboardPage'));
const RequisitionsPage = lazy(() => import('../../modules/procurement/pages/RequisitionsPage'));
const PurchaseOrdersPage = lazy(() => import('../../modules/procurement/pages/PurchaseOrdersPage'));
const PurchaseOrderDetailPage = lazy(() => import('../../modules/procurement/pages/PurchaseOrderDetailPage'));
const GoodsReceiptsPage = lazy(() => import('../../modules/procurement/pages/GoodsReceiptsPage'));
const ProductionDashboardPage = lazy(() => import('../../modules/production/pages/ProductionDashboardPage'));
const ProductionOverviewPage = lazy(() => import('../../modules/production/pages/ProductionOverviewPage'));
const BomsPage = lazy(() => import('../../modules/production/pages/BomsPage'));
const ProductionOrdersPage = lazy(() => import('../../modules/production/pages/ProductionOrdersPage'));
const WorkCentersPage = lazy(() => import('../../modules/production/pages/WorkCentersPage'));
const RoutingsPage = lazy(() => import('../../modules/production/pages/RoutingsPage'));
const ProductionOrderDetailPage = lazy(() => import('../../modules/production/pages/ProductionOrderDetailPage'));
const ProductionLotsPage = lazy(() => import('../../modules/production/pages/ProductionLotsPage'));
const MrpDashboardPage = lazy(() => import('../../modules/production/pages/MrpDashboardPage'));
const CapacityPlanningPage = lazy(() => import('../../modules/production/pages/CapacityPlanningPage'));
const QualityDashboardPage = lazy(() => import('../../modules/quality/pages/QualityDashboardPage'));
const InspectionsPage = lazy(() => import('../../modules/quality/pages/InspectionsPage'));
const NcrsPage = lazy(() => import('../../modules/quality/pages/NcrsPage'));
const CapasPage = lazy(() => import('../../modules/quality/pages/CapasPage'));
const MaintenanceDashboardPage = lazy(() => import('../../modules/assets/pages/MaintenanceDashboardPage'));
const AssetsPage = lazy(() => import('../../modules/assets/pages/AssetsPage'));
const WorkOrdersPage = lazy(() => import('../../modules/assets/pages/WorkOrdersPage'));
const MaintenancePlansPage = lazy(() => import('../../modules/assets/pages/MaintenancePlansPage'));
const SparePartsPage = lazy(() => import('../../modules/assets/pages/SparePartsPage'));
const SalesDashboardPage = lazy(() => import('../../modules/sales/pages/SalesDashboardPage'));
const QuotationsPage = lazy(() => import('../../modules/sales/pages/QuotationsPage'));
const SalesOrdersPage = lazy(() => import('../../modules/sales/pages/SalesOrdersPage'));
const DeliveriesPage = lazy(() => import('../../modules/sales/pages/DeliveriesPage'));
const DeliveryPickListPage = lazy(() => import('../../modules/sales/pages/DeliveryPickListPage'));
const PriceListsPage = lazy(() => import('../../modules/sales/pages/PriceListsPage'));
const CrmLeadsPage = lazy(() => import('../../modules/sales/pages/CrmLeadsPage'));
const ReportsPage = lazy(() => import('../../modules/reports/pages/ReportsPage'));
const VerifyDocumentPage = lazy(() => import('../../modules/documents/pages/VerifyDocumentPage'));
const DocumentScanPage = lazy(() => import('../../modules/documents/pages/DocumentScanPage'));
const ProfilePage = lazy(() => import('../../modules/settings/pages/ProfilePage'));
const GeneralSettingsPage = lazy(() => import('../../modules/settings/pages/GeneralSettingsPage'));
const ChangePasswordPage = lazy(() => import('../../modules/settings/pages/ChangePasswordPage'));
const NotificationsPage = lazy(() => import('../../modules/settings/pages/NotificationsPage'));
const AuditLogsPage = lazy(() => import('../../modules/admin/pages/AuditLogsPage'));
const RolesPage = lazy(() => import('../../modules/admin/pages/RolesPage'));
const ChartOfAccountsPage = lazy(() => import('../../modules/accounting/pages/ChartOfAccountsPage'));
const AccountingSettingsPage = lazy(() => import('../../modules/accounting/pages/AccountingSettingsPage'));
const SupplierInvoicesPage = lazy(() => import('../../modules/accounting/pages/SupplierInvoicesPage'));
const PaymentsPage = lazy(() => import('../../modules/accounting/pages/PaymentsPage'));
const JournalEntriesPage = lazy(() => import('../../modules/accounting/pages/JournalEntriesPage'));
const JournalEntryDetailPage = lazy(() => import('../../modules/accounting/pages/JournalEntryDetailPage'));
const FiscalPeriodsPage = lazy(() => import('../../modules/accounting/pages/FiscalPeriodsPage'));
const OpeningEntriesPage = lazy(() => import('../../modules/accounting/pages/OpeningEntriesPage'));
const CustomerInvoicesPage = lazy(() => import('../../modules/accounting/pages/CustomerInvoicesPage'));
const CreditNotesPage = lazy(() => import('../../modules/accounting/pages/CreditNotesPage'));
const FinancialMastersPage = lazy(() => import('../../modules/accounting/pages/FinancialMastersPage'));
const AccountingReportsPage = lazy(() => import('../../modules/accounting/pages/AccountingReportsPage'));
const DepreciationSchedulePage = lazy(() => import('../../modules/assets/pages/DepreciationSchedulePage'));
const DocumentsPage = lazy(() => import('../../modules/documents/pages/DocumentsPage'));
const DataImportPage = lazy(() => import('../../modules/master-data/pages/DataImportPage'));
const UsersPage = lazy(() => import('../../modules/admin/pages/UsersPage'));
const UserManualPage = lazy(() => import('../../modules/help/pages/UserManualPage'));

function LazyLoad({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      }
    >
      <PageTransition>{children}</PageTransition>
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

/**
 * Master-data landing: send the user to the first master-data page they are
 * allowed to see instead of bouncing through /categories (which needs
 * categories:read). Users with no master-data access fall to the dashboard,
 * where the permission notice explains what happened.
 */
const MASTER_DATA_FALLBACK: Array<{ to: string; permission: Permission }> = [
  { to: '/master-data/categories', permission: 'categories:read' },
  { to: '/master-data/products', permission: 'products:read' },
  { to: '/master-data/suppliers', permission: 'suppliers:read' },
  { to: '/master-data/customers', permission: 'customers:read' },
  { to: '/master-data/warehouses', permission: 'warehouses:read' },
  { to: '/master-data/locations', permission: 'locations:read' },
];

function MasterDataIndex() {
  const { hasPermission } = useAuthStore();
  const first = MASTER_DATA_FALLBACK.find((entry) => hasPermission(entry.permission));
  return <Navigate to={first ? first.to : '/dashboard'} replace />;
}

export const router = createBrowserRouter([
  {
    path: '/auth',
    element: <AuthOutlet />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Navigate to="/auth/login" replace /> },
      { path: 'login', element: <LoginPage /> },
    ],
  },
  {
    // PUBLIC on purpose: the QR printed on a document links here, and the
    // person holding the paper (customer, auditor, driver) has no account.
    // The scanner is its own route because the camera is a phone experience.
    path: '/verify',
    errorElement: <RouteError />,
    children: [
      { index: true, element: <LazyLoad><VerifyDocumentPage /></LazyLoad> },
      { path: 'scan', element: <LazyLoad><DocumentScanPage /></LazyLoad> },
    ],
  },
  {
    path: '/',
    element: <AppOutlet />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Navigate to="/dashboard" replace /> },
      { path: 'dashboard', element: <DashboardPage /> },
      { path: 'approvals', element: <ProtectedRouteConfig requiredPermissions={['procurement:read']}><ApprovalsPage /></ProtectedRouteConfig> },
      {
        path: 'master-data',
        children: [
          { index: true, element: <MasterDataIndex /> },
          { path: 'categories', element: <ProtectedRouteConfig requiredPermissions={['categories:read']}><CategoriesPage /></ProtectedRouteConfig> },
          { path: 'products', element: <ProtectedRouteConfig requiredPermissions={['products:read']}><ProductsPage /></ProtectedRouteConfig> },
          { path: 'suppliers', element: <ProtectedRouteConfig requiredPermissions={['suppliers:read']}><SuppliersPage /></ProtectedRouteConfig> },
          { path: 'customers', element: <ProtectedRouteConfig requiredPermissions={['customers:read']}><CustomersPage /></ProtectedRouteConfig> },
          { path: 'warehouses', element: <ProtectedRouteConfig requiredPermissions={['warehouses:read']}><WarehousesPage /></ProtectedRouteConfig> },
          { path: 'locations', element: <ProtectedRouteConfig requiredPermissions={['locations:read']}><LocationsPage /></ProtectedRouteConfig> },
          {
            path: 'import',
            // Any one of the importable targets' read permissions is enough to
            // OPEN the screen; each write is still gated by the owning service's
            // own write permission at import time.
            element: (
              <ProtectedRouteConfig
                requiredPermissions={['products:read', 'customers:read', 'suppliers:read', 'warehouses:read']}
                requireAll={false}
              >
                <DataImportPage />
              </ProtectedRouteConfig>
            ),
          },
        ],
      },
      {
        path: 'hr',
        element: <ProtectedRouteConfig requiredPermissions={['hr:read']}>
          <LazyLoad><Outlet /></LazyLoad>
        </ProtectedRouteConfig>,
        children: [
          { index: true, element: <Navigate to="/hr/employees" replace /> },
          { path: 'employees', element: <EmployeesPage /> },
          { path: 'attendance', element: <AttendancePage /> },
          { path: 'payroll', element: <PayrollPage /> },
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
          { path: 'lots', element: <LotsPage /> },
          { path: 'serial-numbers', element: <SerialNumbersPage /> },
          { path: 'warehouse-layout', element: <WarehouseLayoutPage /> },
          { path: 'stocktakes', element: <StocktakesPage /> },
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
          { path: 'purchase-orders/:id', element: <PurchaseOrderDetailPage /> },
          { path: 'goods-receipts', element: <GoodsReceiptsPage /> },
        ],
      },
      {
        path: 'production',
        element: <ProtectedRouteConfig requiredPermissions={['production:read']}>
          <LazyLoad><Outlet /></LazyLoad>
        </ProtectedRouteConfig>,
        children: [
          { index: true, element: <Navigate to="/production/overview" replace /> },
          { path: 'overview', element: <ProductionOverviewPage /> },
          { path: 'dashboard', element: <ProductionDashboardPage /> },
          { path: 'boms', element: <BomsPage /> },
          { path: 'orders', element: <ProductionOrdersPage /> },
          { path: 'orders/:id', element: <ProtectedRouteConfig requiredPermissions={['production:read']}><ProductionOrderDetailPage /></ProtectedRouteConfig> },
          { path: 'lots', element: <ProductionLotsPage /> },
          { path: 'work-centers', element: <WorkCentersPage /> },
          { path: 'routings', element: <RoutingsPage /> },
          { path: 'mrp', element: <MrpDashboardPage /> },
          { path: 'capacity', element: <CapacityPlanningPage /> },
        ],
      },
      {
        path: 'sales',
        element: <ProtectedRouteConfig requiredPermissions={['sales:read']}>
          <LazyLoad><Outlet /></LazyLoad>
        </ProtectedRouteConfig>,
        children: [
          { index: true, element: <Navigate to="/sales/dashboard" replace /> },
          { path: 'dashboard', element: <SalesDashboardPage /> },
          { path: 'quotations', element: <QuotationsPage /> },
          { path: 'orders', element: <SalesOrdersPage /> },
          { path: 'deliveries', element: <DeliveriesPage /> },
          { path: 'deliveries/:deliveryId/pick-list', element: <DeliveryPickListPage /> },
          { path: 'price-lists', element: <PriceListsPage /> },
          { path: 'leads', element: <CrmLeadsPage /> },
        ],
      },
      {
        path: 'quality',
        element: <ProtectedRouteConfig requiredPermissions={['quality:read']}>
          <LazyLoad><Outlet /></LazyLoad>
        </ProtectedRouteConfig>,
        children: [
          { index: true, element: <Navigate to="/quality/dashboard" replace /> },
          { path: 'dashboard', element: <QualityDashboardPage /> },
          { path: 'inspections', element: <InspectionsPage /> },
          { path: 'ncrs', element: <NcrsPage /> },
          { path: 'capas', element: <CapasPage /> },
        ],
      },
      {
        path: 'assets',
        element: <ProtectedRouteConfig requiredPermissions={['assets:read']}>
          <LazyLoad><Outlet /></LazyLoad>
        </ProtectedRouteConfig>,
        children: [
          { index: true, element: <Navigate to="/assets/dashboard" replace /> },
          { path: 'dashboard', element: <MaintenanceDashboardPage /> },
          { path: 'list', element: <AssetsPage /> },
          { path: 'work-orders', element: <WorkOrdersPage /> },
          { path: 'maintenance-plans', element: <MaintenancePlansPage /> },
          { path: 'spare-parts', element: <SparePartsPage /> },
          { path: 'depreciation', element: <ProtectedRouteConfig requiredPermissions={[Permissions.ACCOUNTING_READ]}><DepreciationSchedulePage /></ProtectedRouteConfig> },
        ],
      },
      { path: 'reports', element: <ProtectedRouteConfig requiredPermissions={['reports:read']}><ReportsPage /></ProtectedRouteConfig> },
      {
        path: 'accounting',
        element: <ProtectedRouteConfig requiredPermissions={[Permissions.ACCOUNTING_READ]}>
          <LazyLoad><Outlet /></LazyLoad>
        </ProtectedRouteConfig>,
        children: [
          { index: true, element: <Navigate to="/accounting/chart-of-accounts" replace /> },
          { path: 'chart-of-accounts', element: <ChartOfAccountsPage /> },
          { path: 'fiscal-periods', element: <FiscalPeriodsPage /> },
          { path: 'opening-entries', element: <OpeningEntriesPage /> },
          { path: 'settings', element: <AccountingSettingsPage /> },
          { path: 'supplier-invoices', element: <ProtectedRouteConfig requiredPermissions={[Permissions.PROCUREMENT_READ]}><SupplierInvoicesPage /></ProtectedRouteConfig> },
          // `firestore.rules` reads `customer_invoices` on `accounting:read` OR
          // `sales:read`, and the page's own actions are already gated on
          // `sales:write` / `accounting:write+post` inside the component. Demanding
          // `sales:write` at the ROUTE locked a `sales:read`-only account out of a
          // list page it is entitled to read — the same over-restriction the sibling
          // `supplier-invoices` route avoided by gating on `procurement:read`.
          { path: 'customer-invoices', element: <ProtectedRouteConfig requiredPermissions={[Permissions.SALES_READ]}><CustomerInvoicesPage /></ProtectedRouteConfig> },
          { path: 'credit-notes', element: <ProtectedRouteConfig requiredPermissions={[Permissions.ACCOUNTING_READ]}><CreditNotesPage /></ProtectedRouteConfig> },
          { path: 'masters', element: <ProtectedRouteConfig requiredPermissions={[Permissions.ACCOUNTING_READ]}><FinancialMastersPage /></ProtectedRouteConfig> },
          { path: 'payments', element: <ProtectedRouteConfig requiredPermissions={[Permissions.PROCUREMENT_WRITE, Permissions.SALES_WRITE]} requireAll={false}><PaymentsPage /></ProtectedRouteConfig> },
          { path: 'journal-entries', element: <JournalEntriesPage /> },
          { path: 'journal-entries/:id', element: <JournalEntryDetailPage /> },
          { path: 'reports', element: <AccountingReportsPage /> },
        ],
      },
      { path: 'user-manual', element: <UserManualPage /> },
      { path: 'documents', element: <ProtectedRouteConfig requiredPermissions={['documents:read']}><DocumentsPage /></ProtectedRouteConfig> },
      { path: 'users', element: <ProtectedRouteConfig requiredPermissions={['users:read']}><UsersPage /></ProtectedRouteConfig> },
      { path: 'audit-logs', element: <ProtectedRouteConfig requiredPermissions={['audit:read']}><AuditLogsPage /></ProtectedRouteConfig> },
      { path: 'roles', element: <ProtectedRouteConfig requiredPermissions={['roles:read']}><RolesPage /></ProtectedRouteConfig> },
      {
        path: 'settings',
        children: [
          { index: true, element: <Navigate to="/settings/profile" replace /> },
          { path: 'profile', element: <ProfilePage /> },
          { path: 'password', element: <ChangePasswordPage /> },
          { path: 'notifications', element: <NotificationsPage /> },
          { path: 'general', element: (
            <ProtectedRouteConfig requiredPermissions={['settings:read']}>
              <GeneralSettingsPage />
            </ProtectedRouteConfig>
          ) },
        ],
      },
      // Unknown app paths keep the shell (sidebar/header) so the user never
      // loses navigation context; the page itself offers Back + Dashboard.
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    path: '*',
    element: <Navigate to="/dashboard" replace />,
  },
]);
