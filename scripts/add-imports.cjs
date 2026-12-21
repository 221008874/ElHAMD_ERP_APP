const fs = require('fs');
const path = require('path');

const filesNeedingImport = [
  'src/app/pages/DashboardPage.tsx',
  'src/lib/selectLabels.ts',
  'src/modules/accounting/pages/CreditNotesPage.tsx',
  'src/modules/accounting/pages/CustomerInvoicesPage.tsx',
  'src/modules/accounting/pages/SupplierInvoicesPage.tsx',
  'src/modules/assets/pages/MaintenanceDashboardPage.tsx',
  'src/modules/assets/pages/SparePartsPage.tsx',
  'src/modules/master-data/pages/CustomersPage.tsx',
  'src/modules/procurement/pages/ProcurementDashboardPage.tsx',
  'src/modules/procurement/pages/PurchaseOrdersPage.tsx',
  'src/modules/production/components/BomCostSheetDialog.tsx',
  'src/modules/production/components/ProductionOrderForm.tsx',
  'src/modules/production/pages/BomsPage.tsx',
  'src/modules/production/pages/MrpDashboardPage.tsx',
  'src/modules/production/pages/ProductionOrdersPage.tsx',
  'src/modules/production/pages/RoutingsPage.tsx',
  'src/modules/production/pages/WorkCentersPage.tsx',
  'src/modules/reports/components/AccountingReportComponents.tsx',
  'src/modules/reports/pages/ReportsPage.tsx',
  'src/modules/sales/pages/PriceListsPage.tsx',
  'src/modules/sales/pages/QuotationsPage.tsx',
  'src/modules/sales/pages/SalesDashboardPage.tsx',
  'src/modules/sales/pages/SalesOrdersPage.tsx',
];

const basePath = 'C:\\Users\\boda.DESKTOP-019V550\\factory-erp';

filesNeedingImport.forEach(relPath => {
  const f = path.join(basePath, relPath);
  if (!fs.existsSync(f)) {
    console.log('NOT FOUND:', relPath);
    return;
  }
  let content = fs.readFileSync(f, 'utf8');
  if (content.includes('from') && content.includes('arLocale')) return;
  
  const lines = content.split('\n');
  let lastImportIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim().startsWith('import ') && lines[i].includes('from')) {
      lastImportIndex = i;
    }
  }
  
  if (lastImportIndex >= 0) {
    const importLine = "import { fmtNum, fmtCurrency, fmtDateShort, fmtTimestamp, fmtPct } from '../../../lib/arLocale';";
    lines.splice(lastImportIndex + 1, 0, importLine);
    fs.writeFileSync(f, lines.join('\n'));
    console.log('Added import to:', relPath);
  } else {
    console.log('Could not find import section:', relPath);
  }
});

console.log('Done');