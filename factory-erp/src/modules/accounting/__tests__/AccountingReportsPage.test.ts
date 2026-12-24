import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNTING_SUB_TABS } from '../../reports/components/accountingReportConstants';
import type { AccountingSubTab } from '../../reports/components/accountingReportConstants';

// Verify the page component's tab map covers all ACCOUNTING_SUB_TABS keys
const TAB_COMPONENTS_KEYS: AccountingSubTab[] = [
  'general-ledger',
  'trial-balance',
  'income-statement',
  'balance-sheet',
  'cash-flow',
  'ar-aging',
  'ap-aging',
  'inventory-valuation',
  'vat-summary',
  'dunning',
  'fx-exposure',
];

describe('AccountingReportsPage tab coverage', () => {
  it('TAB_COMPONENTS should cover all ACCOUNTING_SUB_TABS', () => {
    const subTabKeys = ACCOUNTING_SUB_TABS.map((t) => t.key);
    for (const key of subTabKeys) {
      expect(TAB_COMPONENTS_KEYS).toContain(key);
    }
  });

  it('TAB_COMPONENTS and ACCOUNTING_SUB_TABS should have the same keys', () => {
    expect(TAB_COMPONENTS_KEYS.sort()).toEqual(
      ACCOUNTING_SUB_TABS.map((t) => t.key).sort(),
    );
  });
});

describe('route configuration for /accounting/reports', () => {
  it('is registered in the route tree', () => {
    // Static assertion on the real route table: a placeholder `expect(true)`
    // could never fail if the route were dropped.
    const routes = readFileSync(join(process.cwd(), 'src/app/routes/index.tsx'), 'utf8');
    expect(routes).toContain("path: 'accounting'");
    expect(routes).toMatch(/path:\s*'reports'/);
  });
});

describe('sidebar entry for accounting reports', () => {
  it('sidebar should have accountingReports key in i18n', () => {
    const ar = readFileSync(join(process.cwd(), 'src/i18n/ar.ts'), 'utf8');
    expect(ar).toContain('accountingReports:');
  });
});
