import { useState } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { GeneralLedgerTab, TrialBalanceTab, IncomeStatementTab, BalanceSheetTab, CashFlowTab, ArAgingTab, ApAgingTab, InventoryValuationTab, VatSummaryTab, DunningTab, FxExposureTab } from '../../reports/components/AccountingReportComponents';
import { ACCOUNTING_SUB_TABS } from '../../reports/components/accountingReportConstants';
import { CompanyIdentityHeader } from '../../../components/layout/CompanyIdentityHeader';
import type { AccountingSubTab } from '../../reports/components/accountingReportConstants';

const TAB_COMPONENTS: Record<AccountingSubTab, React.FC<{ canExport: boolean }>> = {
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
  const { hasPermission } = useAuthStore();
  const canExport = hasPermission('reports:export');

  const ActiveTab = TAB_COMPONENTS[subTab];

  return (
    <div className="space-y-6">
      {/* Company letterhead from General Settings — prints with the report. */}
      <CompanyIdentityHeader bordered={false} />
      <div>
        {/* `tracking-tight` dropped: the app is RTL and Arabic is cursive, so
            negative tracking closes the letterform joins (decision 7). */}
        <h1 className="text-2xl font-bold">التقارير المحاسبية</h1>
        {/* `text-sm` so the subtitle matches every other page header; it was
            rendering at the h1's sibling default (16px) and read as a second
            heading. */}
        <p className="text-sm text-muted-foreground">عرض التقارير المالية والمحاسبية.</p>
      </div>

      <div className="flex flex-wrap gap-1 rounded-lg border bg-muted p-1">
        {ACCOUNTING_SUB_TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setSubTab(tab.key)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              subTab === tab.key
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <ActiveTab canExport={canExport} />
    </div>
  );
}
