/**
 * Full-path prefix → i18n label key, shared by the breadcrumb trail, the
 * per-route document title and the route-focus announcer. Longest match wins
 * per level (paths are matched exactly segment by segment).
 */
export const PATH_LABELS: Array<[string, string]> = [
  ['/dashboard', 'nav.dashboard'],
  ['/master-data', 'nav.masterData'],
  ['/master-data/categories', 'nav.categories'],
  ['/master-data/products', 'nav.products'],
  ['/master-data/suppliers', 'nav.suppliers'],
  ['/master-data/customers', 'nav.customers'],
  ['/master-data/warehouses', 'nav.warehouses'],
  ['/master-data/locations', 'nav.locations'],
  ['/master-data/import', 'nav.dataImport'],
  ['/documents', 'nav.documents'],
  ['/verify', 'nav.verifyDocument'],
  ['/verify/scan', 'nav.scanDocument'],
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
  ['/production/overview', 'sidebar.productionOverview'],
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
  ['/sales/leads', 'sidebar.crm'],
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
  ['/hr', 'nav.hr'],
  ['/hr/employees', 'sidebar.hrEmployees'],
  ['/hr/attendance', 'sidebar.hrAttendance'],
  ['/hr/payroll', 'sidebar.hrPayroll'],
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

/**
 * The label key for the CURRENT page, resolved the same way the breadcrumb
 * trail resolves its last crumb:
 * - an exact known path keeps its own label;
 * - an unknown trailing segment (a record id: `/production/orders/abc123`) is
 *   "التفاصيل", because the record has no name until its page loads;
 * - anything else falls back to the app's home label.
 */
export function pageLabelKeyForPath(pathname: string): string {
  if (pathname === '/' || pathname === '/dashboard') return 'nav.dashboard';
  const segments = pathname.split('/').filter(Boolean);
  const full = `/${segments.join('/')}`;
  const exact = PATH_LABELS.find(([prefix]) => prefix === full);
  if (exact) return exact[1];

  // Longest known prefix (e.g. /accounting for /accounting/journal-entries/42).
  let labelKey = 'common.home';
  let accumulated = '';
  for (const segment of segments) {
    accumulated += `/${segment}`;
    const match = PATH_LABELS.find(([prefix]) => prefix === accumulated);
    if (match) labelKey = match[1];
  }
  // A trailing unknown segment means we are on a record page.
  if (segments.length > 1) return 'common.details';
  return labelKey;
}
