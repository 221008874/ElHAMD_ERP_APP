import { Fragment, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/authStore';
import { useTranslation } from '../../i18n';
import { cn } from '../../lib/utils';
import { Permissions } from '../../constants/permissions';
import type { Permission } from '../../types/firebase/roles';

interface NavChild {
  labelKey: string;
  to: string;
  permission?: Permission;
  /** Extra permissions when one is not enough (all required unless requireAll === false). */
  permissions?: Permission[];
  requireAll?: boolean;
}

interface NavItem {
  labelKey: string;
  to: string;
  icon: string;
  permission?: Permission;
  /** Extra permissions when one is not enough (all required unless requireAll === false). */
  permissions?: Permission[];
  requireAll?: boolean;
  children?: NavChild[];
  /** Optional group caption rendered above this row (Stitch sidebar groups). */
  groupLabel?: string;
}

const navItems: NavItem[] = [
  { labelKey: 'nav.dashboard', to: '/dashboard', icon: 'layout-dashboard' },
  {
    labelKey: 'nav.products',
    to: '/master-data/products',
    icon: 'package',
    permission: 'products:read',
    groupLabel: 'البيانات الأساسية',
  },
  { labelKey: 'nav.categories', to: '/master-data/categories', icon: 'folder', permission: 'categories:read' },
  { labelKey: 'nav.suppliers', to: '/master-data/suppliers', icon: 'truck', permission: 'suppliers:read' },
  { labelKey: 'nav.customers', to: '/master-data/customers', icon: 'users', permission: 'customers:read' },
  { labelKey: 'nav.warehouses', to: '/master-data/warehouses', icon: 'building', permission: 'warehouses:read' },
  { labelKey: 'nav.locations', to: '/master-data/locations', icon: 'map-pin', permission: 'locations:read' },
  { labelKey: 'nav.dataImport', to: '/master-data/import', icon: 'upload', permissions: ['products:read', 'customers:read', 'suppliers:read', 'warehouses:read'], requireAll: false },
  {
    labelKey: 'nav.inventory',
    to: '/inventory/dashboard',
    icon: 'archive',
    permission: 'inventory:read',
    groupLabel: 'العمليات والتصنيع',
    children: [
      { labelKey: 'sidebar.inventoryDashboard', to: '/inventory/dashboard' },
      { labelKey: 'sidebar.stockLevels', to: '/inventory/stock-levels' },
      { labelKey: 'sidebar.movements', to: '/inventory/movements' },
      { labelKey: 'sidebar.transfers', to: '/inventory/transfers' },
      { labelKey: 'sidebar.adjustments', to: '/inventory/adjustments' },
      { labelKey: 'sidebar.lots', to: '/inventory/lots' },
      { labelKey: 'sidebar.serialNumbers', to: '/inventory/serial-numbers' },
      { labelKey: 'sidebar.warehouseLayout', to: '/inventory/warehouse-layout' },
      { labelKey: 'sidebar.stocktakes', to: '/inventory/stocktakes' },
    ],
  },
  {
    labelKey: 'nav.procurement',
    to: '/procurement/dashboard',
    icon: 'shopping-cart',
    permission: 'procurement:read',
    children: [
      { labelKey: 'sidebar.procurementDashboard', to: '/procurement/dashboard' },
      { labelKey: 'sidebar.requisitions', to: '/procurement/requisitions' },
      { labelKey: 'sidebar.purchaseOrders', to: '/procurement/purchase-orders' },
      { labelKey: 'sidebar.goodsReceipts', to: '/procurement/goods-receipts' },
      { labelKey: 'sidebar.approvals', to: '/approvals' },
    ],
  },
  {
    labelKey: 'nav.production',
    to: '/production/dashboard',
    icon: 'factory',
    permission: 'production:read',
    children: [
      { labelKey: 'sidebar.productionDashboard', to: '/production/dashboard' },
      { labelKey: 'sidebar.boms', to: '/production/boms' },
      { labelKey: 'sidebar.orders', to: '/production/orders' },
      { labelKey: 'sidebar.productionLots', to: '/production/lots' },
      { labelKey: 'sidebar.workCenters', to: '/production/work-centers' },
      { labelKey: 'sidebar.routings', to: '/production/routings' },
      { labelKey: 'sidebar.mrp', to: '/production/mrp' },
    ],
  },
  {
    labelKey: 'nav.sales',
    to: '/sales/dashboard',
    icon: 'receipt',
    permission: 'sales:read',
    children: [
      { labelKey: 'sidebar.salesDashboard', to: '/sales/dashboard' },
      { labelKey: 'sidebar.quotations', to: '/sales/quotations' },
      { labelKey: 'sidebar.salesOrders', to: '/sales/orders' },
      { labelKey: 'sidebar.deliveries', to: '/sales/deliveries' },
      { labelKey: 'sidebar.priceLists', to: '/sales/price-lists' },
      { labelKey: 'sidebar.crm', to: '/sales/leads' },
    ],
  },
  {
    labelKey: 'nav.quality',
    to: '/quality/dashboard',
    icon: 'shield',
    permission: 'quality:read',
    children: [
      { labelKey: 'sidebar.qualityDashboard', to: '/quality/dashboard' },
      { labelKey: 'sidebar.inspections', to: '/quality/inspections' },
      { labelKey: 'sidebar.ncrs', to: '/quality/ncrs' },
      { labelKey: 'sidebar.capas', to: '/quality/capas' },
    ],
  },
  {
    labelKey: 'nav.assets',
    to: '/assets/dashboard',
    icon: 'wrench',
    permission: 'assets:read',
    children: [
      { labelKey: 'sidebar.assetsDashboard', to: '/assets/dashboard' },
      { labelKey: 'sidebar.assetsList', to: '/assets/list' },
      { labelKey: 'sidebar.workOrders', to: '/assets/work-orders' },
      { labelKey: 'sidebar.maintenancePlans', to: '/assets/maintenance-plans' },
      { labelKey: 'sidebar.spareParts', to: '/assets/spare-parts' },
      { labelKey: 'sidebar.depreciationSchedule', to: '/assets/depreciation', permission: Permissions.ACCOUNTING_READ },
    ],
  },
  {
    labelKey: 'nav.hr',
    to: '/hr/employees',
    icon: 'users',
    permission: 'hr:read',
    groupLabel: 'المالية والموارد',
    children: [
      { labelKey: 'sidebar.hrEmployees', to: '/hr/employees' },
      { labelKey: 'sidebar.hrAttendance', to: '/hr/attendance' },
      { labelKey: 'sidebar.hrPayroll', to: '/hr/payroll' },
    ],
  },
  {
    labelKey: 'nav.accounting',
    to: '/accounting/chart-of-accounts',
    icon: 'book-open',
    permission: Permissions.ACCOUNTING_READ,
    children: [
      { labelKey: 'sidebar.chartOfAccounts', to: '/accounting/chart-of-accounts' },
      { labelKey: 'sidebar.fiscalPeriods', to: '/accounting/fiscal-periods' },
      { labelKey: 'sidebar.openingEntries', to: '/accounting/opening-entries' },
      { labelKey: 'sidebar.accountingSettings', to: '/accounting/settings' },
      { labelKey: 'sidebar.supplierInvoices', to: '/accounting/supplier-invoices', permission: 'procurement:read' },
      { labelKey: 'sidebar.payments', to: '/accounting/payments', permissions: ['procurement:write', 'sales:write'], requireAll: false },
      { labelKey: 'sidebar.journalEntries', to: '/accounting/journal-entries' },
      { labelKey: 'sidebar.customerInvoices', to: '/accounting/customer-invoices', permission: 'sales:read' },
      { labelKey: 'sidebar.creditNotes', to: '/accounting/credit-notes' },
      { labelKey: 'sidebar.financialMasters', to: '/accounting/masters' },
      { labelKey: 'sidebar.accountingReports', to: '/accounting/reports' },
    ],
  },
  { labelKey: 'nav.reports', to: '/reports', icon: 'bar-chart-3', permission: 'reports:read', groupLabel: 'المعرفة والإدارة' },
  { labelKey: 'nav.documents', to: '/documents', icon: 'file-text', permission: 'documents:read' },
  { labelKey: 'nav.users', to: '/users', icon: 'users-group', permission: 'users:read' },
  { labelKey: 'nav.roles', to: '/roles', icon: 'lock', permission: 'roles:read' },
  { labelKey: 'nav.auditLogs', to: '/audit-logs', icon: 'shield', permission: 'audit:read' },
  { labelKey: 'nav.userManual', to: '/user-manual', icon: 'help-circle' },
  {
    labelKey: 'nav.settings',
    to: '/settings/profile',
    icon: 'settings',
    children: [
      { labelKey: 'nav.profile', to: '/settings/profile' },
      { labelKey: 'nav.changePassword', to: '/settings/password' },
      { labelKey: 'nav.notifications', to: '/settings/notifications' },
      { labelKey: 'nav.generalSettings', to: '/settings/general', permission: 'settings:read' },
    ],
  },
];

const iconMap: Record<string, string> = {
  'layout-dashboard': 'M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  'folder': 'M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2z',
  'package': 'M16.5 9.4l-9-5.19M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 002 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16zM3.27 6.96L12 12.01l8.73-5.05M12 22.08V12',
  'truck': 'M10 14h6V6h-6v8zm0 0L5 9m0 5h.01M17 19a2 2 0 100-4 2 2 0 000 4zm-8 0a2 2 0 100-4 2 2 0 000 4z',
  'users': 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
  'users-group': 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 7a4 4 0 100 8 4 4 0 000-8zm14 14v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75',
  'building': 'M3 21h18M3 7V3h18v4M3 21V7m0 14h6v-6h6v6h6V7M7 11h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2z',
  'map-pin': 'M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0zM12 7a3 3 0 100 6 3 3 0 000-6z',
  'upload': 'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12',
  'file-text': 'M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8',
  'archive': 'M21 8v10a2 2 0 01-2 2H5a2 2 0 01-2-2V8m18 0l-2-4H7L5 8m16 0H3M10 12h4',
  'shopping-cart': 'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 100 4 2 2 0 000-4z',
  'factory': 'M2 22V4l6 4v4l6-4v4l6-4v12H2zM6 14h4v4H6z',
  'receipt': 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01',
  'bar-chart-3': 'M18 20V10M12 20V4M6 20v-6',
  'help-circle': 'M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9 5.25h.008v.008H12v-.008z',
  'settings': 'M12 15a3 3 0 100-6 3 3 0 000 6zm0 0l.01 0M3.75 12.75l1.5-.25a8.7 8.7 0 00.36-1.5l-1.2-1a.75.75 0 01-.18-1.01l.77-1.33a.75.75 0 011.02-.28l1.2.6c.47-.28.97-.5 1.5-.65l.3-1.5a.75.75 0 01.74-.58h1.54a.75.75 0 01.74.58l.3 1.5c.53.15 1.03.37 1.5.65l1.2-.6a.75.75 0 011.02.28l.77 1.33a.75.75 0 01-.18 1.01l-1.2.99c.14.5.27 1 .36 1.5l1.5.25a.75.75 0 01.58.74v1.54a.75.75 0 01-.58.74l-1.5.25a8.7 8.7 0 01-.36 1.5l1.2 1a.75.75 0 01.18 1.01l-.77 1.33a.75.75 0 01-1.02.28l-1.2-.6c-.47.28-.97.5-1.5.65l-.3 1.5a.75.75 0 01-.74.58H8.83a.75.75 0 01-.74-.58l-.3-1.5a8.7 8.7 0 01-1.5-.65l-1.2.6a.75.75 0 01-1.02-.28l-.77-1.33a.75.75 0 01.18-1.01l1.2-.99c-.14-.5-.27-1-.36-1.5l-1.5-.25a.75.75 0 01-.58-.74v-1.54a.75.75 0 01.58-.74z',
  'shield': 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  'lock': 'M17 11V7a5 5 0 00-10 0v4M5 11h14v11H5zM12 15v3',
  'wrench': 'M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z',
  'book-open': 'M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253',
  'chevron-down': 'M19 9l-7 7-7-7',
};

function NavIcon({ path, size = 18 }: { path?: string; size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d={path} />
    </svg>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user, hasPermission, hasAnyPermission, hasAllPermissions, logout } = useAuthStore();
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>(
    () => ({
      ...(location.pathname.startsWith('/inventory') ? { '/inventory/dashboard': true } : {}),
      ...(location.pathname.startsWith('/procurement') ? { '/procurement/dashboard': true } : {}),
      ...(location.pathname.startsWith('/production') ? { '/production/dashboard': true } : {}),
      ...(location.pathname.startsWith('/sales') ? { '/sales/dashboard': true } : {}),
      ...(location.pathname.startsWith('/quality') ? { '/quality/dashboard': true } : {}),
      ...(location.pathname.startsWith('/assets') ? { '/assets/dashboard': true } : {}),
      ...(location.pathname.startsWith('/hr') ? { '/hr/employees': true } : {}),
      ...(location.pathname.startsWith('/accounting') ? { '/accounting/chart-of-accounts': true } : {}),
      ...(location.pathname.startsWith('/settings') ? { '/settings/profile': true } : {}),
    }),
  );

  const toggleSection = (key: string) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const visibleItems = navItems.filter((item) => {
    if (item.permissions && item.permissions.length > 0) {
      // `hasPermission` only: the any/all helpers are convenience wrappers over
      // it, and the sidebar is rendered by tests that provide just this one.
      return item.requireAll === false
        ? item.permissions.some((p) => hasPermission(p))
        : item.permissions.every((p) => hasPermission(p));
    }
    if (!item.permission) return true;
    return hasPermission(item.permission);
  });

  return (
    <aside
      aria-label="الشريط الجانبي"
      className="relative flex h-full w-64 flex-col overflow-hidden border-e border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface"
    >
      {/* Brand block */}
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-light-outline-variant px-4 dark:border-dark-outline-variant">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-warm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary">
          {/* The mark is duplicated by the adjacent name span, so it must not
              be announced twice. */}
          <span aria-hidden="true" className="font-warm-headline text-warm-title-md">ح</span>
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <span
            className="block truncate font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface"
            title={t('appName')}
          >
            نظام الحمد
          </span>
        </div>
      </div>

      <nav aria-label="التنقل الرئيسي" className="flex-1 overflow-y-auto px-3 py-3">
        {visibleItems.map((item) => {
          const groupCaption = item.groupLabel ? (
            <p className="px-3 pb-1 pt-4 font-warm-label text-warm-label-sm text-light-on-surface-variant first:pt-1 dark:text-dark-on-surface-variant">
              {item.groupLabel}
            </p>
          ) : null;

          if (item.children) {
            const isExpanded = expandedSections[item.to] ?? false;
            const sectionId = `sidebar-section-${item.to.replace(/\//g, '-')}`;
            return (
              <div key={item.to}>
                {groupCaption}
                <button
                  onClick={() => toggleSection(item.to)}
                  aria-expanded={isExpanded}
                  aria-controls={sectionId}
                  className={cn(
                    'flex min-h-[44px] w-full items-center gap-3 rounded-warm px-3 py-2.5 font-warm-label text-warm-label-md transition-colors',
                    isExpanded
                      ? 'bg-light-primary/10 text-light-primary dark:bg-dark-primary/10 dark:text-dark-primary'
                      : 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high',
                  )}
                >
                  <NavIcon path={iconMap[item.icon]} />
                  <span className="flex-1 text-start">{t(item.labelKey)}</span>
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`}>
                    <path d={iconMap['chevron-down']} />
                  </svg>
                </button>
                {isExpanded && (
                  <div id={sectionId} className="ms-4 mt-1 space-y-0.5 border-s border-light-outline-variant ps-2 dark:border-dark-outline-variant">
                    {item.children
                      .filter((child) => {
                        if (child.permissions && child.permissions.length > 0) {
                          return child.requireAll === false
                            ? hasAnyPermission(child.permissions)
                            : hasAllPermissions(child.permissions);
                        }
                        return !child.permission || hasPermission(child.permission);
                      })
                      .map((child) => (
                      <NavLink
                        key={child.to}
                        to={child.to}
                        onClick={onNavigate}
                        className={({ isActive }) =>
                          // `min-h-[44px]`: every nav row is a touch target.
                          `flex min-h-[44px] items-center gap-3 rounded-warm px-3 py-1.5 font-warm-body text-warm-body-sm transition-colors ${
                            isActive
                              ? 'bg-light-primary/10 font-semibold text-light-primary dark:bg-dark-primary/10 dark:text-dark-primary'
                              : 'text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface'
                          }`
                        }
                      >
                        {t(child.labelKey)}
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            );
          }

          return (
            // Fragment, not a wrapper div: the nav contract (and its tests)
            // rely on top-level links being direct children of <nav>.
            <Fragment key={item.to}>
              {groupCaption}
              <NavLink
                to={item.to}
                onClick={onNavigate}
                className={({ isActive }) =>
                  // `min-h-[44px]` keeps every nav row a 44px touch target.
                  `flex min-h-[44px] items-center gap-3 rounded-warm px-3 py-2 font-warm-label text-warm-label-md transition-colors ${
                    isActive
                      ? 'bg-light-primary/10 font-semibold text-light-primary dark:bg-dark-primary/10 dark:text-dark-primary'
                      : 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high'
                  }`
                }
              >
                <NavIcon path={iconMap[item.icon]} />
                {t(item.labelKey)}
              </NavLink>
            </Fragment>
          );
        })}
      </nav>

      {user && (
        <div className="shrink-0 border-t border-light-outline-variant p-3 dark:border-dark-outline-variant">
          <div className="flex items-center gap-3 rounded-warm bg-light-surface-container p-2 dark:bg-dark-surface-container">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-light-primary/15 font-warm-headline text-warm-title-sm text-light-primary dark:bg-dark-primary/15 dark:text-dark-primary">
              {user.displayName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              {/* `truncate` + paired `title`: a long Arabic display name must
                  not wrap and shove the logout button off the row. */}
              <p className="truncate font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface" title={user.displayName}>
                {user.displayName}
              </p>
              <p className="truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={user.email}>
                {user.email}
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await logout();
                onNavigate?.();
                navigate('/auth/login');
              }}
              title={t('nav.logout')}
              aria-label={t('nav.logout')}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container-high hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Developer credit, always at the very bottom of the rail. The mark is
          white/silver artwork on a transparent background
          (scripts/remove-logo-background.py), so the light theme inverts it to
          dark ink and `hue-rotate` restores the blue accent; the dark theme
          shows it untouched. */}
      <div className="flex shrink-0 items-center justify-center gap-2 border-t border-light-outline-variant px-3 py-2.5 dark:border-dark-outline-variant">
        <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          تطوير
        </span>
        <img
          src="/boda-logo.png"
          alt="BODA"
          className="h-3.5 w-auto opacity-70 invert hue-rotate-180 dark:opacity-80 dark:invert-0 dark:hue-rotate-0"
        />
      </div>
    </aside>
  );
}
