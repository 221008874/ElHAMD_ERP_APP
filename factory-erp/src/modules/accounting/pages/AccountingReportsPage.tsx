import { useState } from 'react';
import { Info } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { GeneralLedgerTab, TrialBalanceTab, IncomeStatementTab, BalanceSheetTab, CashFlowTab, ArAgingTab, ApAgingTab, InventoryValuationTab, VatSummaryTab, DunningTab, FxExposureTab } from '../../reports/components/AccountingReportComponents';
import type { AccountingReportTabProps } from '../../reports/components/AccountingReportComponents';
import { ACCOUNTING_SUB_TABS } from '../../reports/components/accountingReportConstants';
import { CompanyIdentityHeader } from '../../../components/layout/CompanyIdentityHeader';
import type { AccountingSubTab } from '../../reports/components/accountingReportConstants';

const TAB_COMPONENTS: Record<AccountingSubTab, React.FC<AccountingReportTabProps>> = {
  'general-ledger': GeneralLedgerTab,
  'trial-balance': TrialBalanceTab,
  'income-statement': IncomeStatementTab,
  'balance-sheet': BalanceSheetTab,
  'cash-flow': CashFlowTab,
  'ar-aging': ArAgingTab,
  'ap-aging': ApAgingTab,
  'inventory-valuation': InventoryValuationTab,
  'vat-summary': VatSummaryTab,
  'dunning': DunningTab,
  'fx-exposure': FxExposureTab,
};

export default function AccountingReportsPage() {
  const [subTab, setSubTab] = useState<AccountingSubTab>('general-ledger');
  // Same cross-tab drill-down as the reports hub: trial balance -> ledger.
  const [drillAccountId, setDrillAccountId] = useState<string | undefined>();
  const { hasPermission } = useAuthStore();
  const canExport = hasPermission('reports:export');

  const ActiveTab = TAB_COMPONENTS[subTab];
  const activeTab = ACCOUNTING_SUB_TABS.find((t) => t.key === subTab);

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Company letterhead from General Settings (prints with the report) +
          page title. */}
      <section
        aria-label="ترويسة الشركة"
        className="flex flex-wrap items-start justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex min-w-0 items-start gap-gutter-md">
          <span
            aria-hidden="true"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-warm bg-light-primary font-warm-headline text-warm-headline-md text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
          >
            ح
          </span>
          <div className="min-w-0">
            {/* Renders the configured company identity and nothing when no
                company name is set in General Settings. */}
            <CompanyIdentityHeader bordered={false} className="text-start" />
            {/* `tracking-tight` dropped: the app is RTL and Arabic is cursive,
                so negative tracking closes the letterform joins (decision 7). */}
            <h1 className="mt-gutter-sm font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
              التقارير المحاسبية
            </h1>
            {/* `text-sm` so the subtitle matches every other page header; it was
                rendering at the h1's sibling default (16px) and read as a second
                heading. */}
            <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              عرض التقارير المالية والمحاسبية.
            </p>
          </div>
        </div>
      </section>

      {/* 11-report strip. Horizontal scroller of its own so the strip never
          widens the page on a phone (E4). Plain buttons with `aria-pressed`,
          like the warm ReportsPage tab bar: each swaps a whole report section
          and the panel below is the single controlled region. */}
      <div
        role="group"
        aria-label="التقارير المحاسبية"
        className="flex items-center gap-1.5 overflow-x-auto border-b border-light-outline-variant pb-2 dark:border-dark-outline-variant"
      >
        {ACCOUNTING_SUB_TABS.map((tab) => {
          const selected = subTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSubTab(tab.key)}
              aria-pressed={selected}
              aria-controls="accounting-report-panel"
              className={`min-h-[44px] shrink-0 rounded-warm px-gutter-md font-warm-label text-warm-label-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
                selected
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Basis note: the posted-entries-only rule every statement below follows
          (each report prints its own, more specific note as well). */}
      <div className="flex items-center gap-gutter-sm rounded-warm bg-light-surface-container-low px-gutter-md py-2 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
        <Info className="h-4 w-4 shrink-0 text-light-secondary dark:text-dark-secondary" aria-hidden="true" />
        <span>أساس الاحتساب: أساس الاستحقاق المحاسبي — يشمل القيود المرحلة فقط حتى تاريخ التقرير.</span>
      </div>

      {/* Active report. Its date-range / as-of controls, export menu, basis
          note and tables are rendered by the shared report components. */}
      <section
        id="accounting-report-panel"
        aria-label={activeTab?.label ?? 'التقرير المحاسبي'}
        aria-live="polite"
        className="min-w-0"
      >
        <ActiveTab
          canExport={canExport}
          initialAccountId={drillAccountId}
          onDrillDown={(accountId) => {
            setDrillAccountId(accountId);
            setSubTab('general-ledger');
          }}
        />
      </section>
    </div>
  );
}
