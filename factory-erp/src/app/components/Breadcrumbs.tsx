import { Fragment } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from '../../i18n';

/** Full-path prefix → i18n label key. Longest match wins per level. */
const PATH_LABELS: Array<[string, string]> = [
  ['/dashboard', 'nav.dashboard'],
  ['/master-data', 'nav.masterData'],
  ['/master-data/categories', 'nav.categories'],
  ['/master-data/products', 'nav.products'],
  ['/master-data/suppliers', 'nav.suppliers'],
  ['/master-data/customers', 'nav.customers'],
  ['/master-data/warehouses', 'nav.warehouses'],
  ['/master-data/locations', 'nav.locations'],
  ['/documents', 'nav.documents'],
  ['/inventory', 'nav.inventory'],
  ['/inventory/dashboard', 'sidebar.inventoryDashboard'],
  ['/inventory/stock-levels', 'sidebar.stockLevels'],
  ['/inventory/movements', 'sidebar.movements'],
  ['/inventory/transfers', 'sidebar.transfers'],
  ['/inventory/adjustments', 'sidebar.adjustments'],
  ['/inventory/lots', 'sidebar.lots'],
  ['/inventory/serial-numbers', 'sidebar.serialNumbers'],
  ['/inventory/warehouse-layout', 'sidebar.warehouseLayout'],
  ['/inventory/stocktakes', 'sidebar.stocktakes'],
  ['/procurement', 'nav.procurement'],
  ['/procurement/dashboard', 'sidebar.procurementDashboard'],
  ['/procurement/requisitions', 'sidebar.requisitions'],
  ['/procurement/purchase-orders', 'sidebar.purchaseOrders'],
  ['/procurement/goods-receipts', 'sidebar.goodsReceipts'],
  ['/approvals', 'sidebar.approvals'],
  ['/production', 'nav.production'],
  ['/production/dashboard', 'sidebar.productionDashboard'],
  ['/production/boms', 'sidebar.boms'],
  ['/production/orders', 'sidebar.orders'],
  ['/production/lots', 'sidebar.productionLots'],
  ['/production/work-centers', 'sidebar.workCenters'],
  ['/production/routings', 'sidebar.routings'],
  ['/production/mrp', 'sidebar.mrp'],
  ['/sales', 'nav.sales'],
  ['/sales/dashboard', 'sidebar.salesDashboard'],
  ['/sales/quotations', 'sidebar.quotations'],
  ['/sales/orders', 'sidebar.salesOrders'],
  ['/sales/deliveries', 'sidebar.deliveries'],
  ['/sales/price-lists', 'sidebar.priceLists'],
  ['/quality', 'nav.quality'],
  ['/quality/dashboard', 'sidebar.qualityDashboard'],
  ['/quality/inspections', 'sidebar.inspections'],
  ['/quality/ncrs', 'sidebar.ncrs'],
  ['/quality/capas', 'sidebar.capas'],
  ['/assets', 'nav.assets'],
  ['/assets/dashboard', 'sidebar.assetsDashboard'],
  ['/assets/list', 'sidebar.assetsList'],
  ['/assets/work-orders', 'sidebar.workOrders'],
  ['/assets/maintenance-plans', 'sidebar.maintenancePlans'],
  ['/assets/spare-parts', 'sidebar.spareParts'],
  ['/assets/depreciation', 'sidebar.depreciationSchedule'],
  ['/reports', 'nav.reports'],
  ['/accounting', 'nav.accounting'],
  ['/accounting/chart-of-accounts', 'sidebar.chartOfAccounts'],
  ['/accounting/fiscal-periods', 'sidebar.fiscalPeriods'],
  ['/accounting/opening-entries', 'sidebar.openingEntries'],
  ['/accounting/settings', 'sidebar.accountingSettings'],
  ['/accounting/supplier-invoices', 'sidebar.supplierInvoices'],
  ['/accounting/customer-invoices', 'sidebar.customerInvoices'],
  ['/accounting/credit-notes', 'sidebar.creditNotes'],
  ['/accounting/masters', 'sidebar.financialMasters'],
  ['/accounting/payments', 'sidebar.payments'],
  ['/accounting/journal-entries', 'sidebar.journalEntries'],
  ['/accounting/reports', 'sidebar.accountingReports'],
  ['/users', 'nav.users'],
  ['/audit-logs', 'nav.auditLogs'],
  ['/roles', 'nav.roles'],
  ['/user-manual', 'nav.userManual'],
  ['/settings', 'nav.settings'],
  ['/settings/profile', 'nav.profile'],
  ['/settings/password', 'nav.changePassword'],
  ['/settings/notifications', 'nav.notifications'],
  ['/settings/general', 'nav.generalSettings'],
];

interface Crumb {
  label: string;
  to?: string;
}

function useCrumbs(): Crumb[] {
  const { t } = useTranslation();
  const { pathname } = useLocation();

  const crumbs: Crumb[] = [{ label: t('common.home'), to: '/dashboard' }];
  if (pathname === '/dashboard') {
    return [{ label: t('nav.dashboard') }];
  }
  const segments = pathname.split('/').filter(Boolean);
  let acc = '';
  segments.forEach((segment, i) => {
    acc += `/${segment}`;
    const isLast = i === segments.length - 1;
    const match = PATH_LABELS.find(([prefix]) => prefix === acc);
    if (match) {
      // The home crumb already covers /dashboard itself.
      if (acc === '/dashboard') return;
      crumbs.push(isLast ? { label: t(match[1]) } : { label: t(match[1]), to: acc });
    } else if (isLast) {
      // Unknown terminal segment (record ids like orders/:id) → details.
      crumbs.push({ label: t('common.details') });
    }
  });
  return crumbs;
}

/**
 * Header breadcrumb trail (RTL-aware).
 * - variant "full": every level links except the current page.
 * - variant "current": only the current page label (for tight mobile headers).
 */
export function Breadcrumbs({ variant = 'full' }: { variant?: 'full' | 'current' }) {
  const crumbs = useCrumbs();
  const current = crumbs[crumbs.length - 1]!;

  if (variant === 'current') {
    return (
      // `title` (audit D12): the label is `truncate`d, and truncated Arabic text
      // with no tooltip is permanently unreadable.
      <span aria-current="page" className="block truncate text-lg font-semibold" title={current.label}>
        {current.label}
      </span>
    );
  }

  return (
    <nav aria-label="مسار التنقل" className="min-w-0">
      {/* `flex-wrap` (audit D12): only the last crumb could shrink before, so a
          four-level path pushed the notification bell off-screen. */}
      <ol className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
        {crumbs.map((crumb, i) => {
          const isLast = i === crumbs.length - 1;
          return (
            <Fragment key={`${crumb.label}-${i}`}>
              {i > 0 && (
                <li aria-hidden="true" className="shrink-0 text-muted-foreground/60">
                  {/* `rtl:scale-x-[-1]` (audit C7): the chevron points right, so
                      in the RTL header every crumb separator pointed backwards. */}
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="rtl:scale-x-[-1]">
                    <path d="M15 18l-6-6 6-6" />
                  </svg>
                </li>
              )}
              <li className="min-w-0 max-w-full">
                {crumb.to && !isLast ? (
                  <Link
                    to={crumb.to}
                    className="block max-w-[12rem] truncate whitespace-nowrap rounded-sm text-light-on-surface-variant dark:text-dark-on-surface-variant transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    title={crumb.label}
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span aria-current="page" className="block max-w-[12rem] truncate font-semibold" title={crumb.label}>
                    {crumb.label}
                  </span>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
