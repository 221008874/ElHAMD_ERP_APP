import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { inventoryService } from '../../../services/InventoryService';
import { productionService } from '../../../services/ProductionService';
import { qualityService } from '../../../services/QualityService';
import { procurementService } from '../../../services/ProcurementService';
import { useFactoryKpis } from '../../../hooks/useAnalytics';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { exportToCsv } from '../../../lib/exportCsv';
import { useAuthStore } from '../../../stores/authStore';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useGeneralLedger, useTrialBalance, useIncomeStatement, useBalanceSheet, useCashFlow, useArAging, useApAging, useInventoryValuation } from '../hooks/useAccountingReports';

type ReportTab = 'overview' | 'stock' | 'production' | 'quality' | 'procurement' | 'accounting';
type AccountingSubTab = 'general-ledger' | 'trial-balance' | 'income-statement' | 'balance-sheet' | 'cash-flow' | 'ar-aging' | 'ap-aging' | 'inventory-valuation';

const TABS: { key: ReportTab; label: string }[] = [
  { key: 'overview', label: 'نظرة عامة' },
  { key: 'stock', label: 'المخزون' },
  { key: 'production', label: 'الإنتاج' },
  { key: 'quality', label: 'الجودة' },
  { key: 'procurement', label: 'المشتريات' },
  { key: 'accounting', label: 'المحاسبة' },
];

const ACCOUNTING_SUB_TABS: { key: AccountingSubTab; label: string }[] = [
  { key: 'general-ledger', label: 'دفتر الأستاذ العام' },
  { key: 'trial-balance', label: 'ميزان المراجعة' },
  { key: 'income-statement', label: 'قائمة الدخل' },
  { key: 'balance-sheet', label: 'الميزانية العمومية' },
  { key: 'cash-flow', label: 'التدفقات النقدية' },
  { key: 'ar-aging', label: 'أعمار الذمم المدينة' },
  { key: 'ap-aging', label: 'أعمار الذمم الدائنة' },
  { key: 'inventory-valuation', label: 'تقييم المخزون' },
];

function today() { return new Date(); }
function startOfYear() { return new Date(today().getFullYear(), 0, 1); }
function toInputDate(d: Date) { return d.toISOString().slice(0, 10); }

export default function ReportsPage() {
  const [activeTab, setActiveTab] = useState<ReportTab>('overview');
  const { data: kpis, isLoading: kpisLoading } = useFactoryKpis();
  const { hasPermission } = useAuthStore();
  const canExport = hasPermission('reports:export');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">التقارير</h1>
        <p className="text-muted-foreground">عرض تقارير النظام وتحليلاته.</p>
      </div>

      <div className="flex gap-1 rounded-lg border bg-muted p-1">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              activeTab === tab.key
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && <OverviewTab kpis={kpis} isLoading={kpisLoading} />}
      {activeTab === 'stock' && <StockTab canExport={canExport} />}
      {activeTab === 'production' && <ProductionTab canExport={canExport} />}
      {activeTab === 'quality' && <QualityTab canExport={canExport} />}
      {activeTab === 'procurement' && <ProcurementTab canExport={canExport} />}
      {activeTab === 'accounting' && <AccountingReportsTab canExport={canExport} />}
    </div>
  );
}

function AccountingReportsTab({ canExport }: { canExport: boolean }) {
  const [subTab, setSubTab] = useState<AccountingSubTab>('general-ledger');
  return (
    <div className="space-y-4">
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
      {subTab === 'general-ledger' && <GeneralLedgerTab canExport={canExport} />}
      {subTab === 'trial-balance' && <TrialBalanceTab canExport={canExport} />}
      {subTab === 'income-statement' && <IncomeStatementTab canExport={canExport} />}
      {subTab === 'balance-sheet' && <BalanceSheetTab canExport={canExport} />}
      {subTab === 'cash-flow' && <CashFlowTab canExport={canExport} />}
      {subTab === 'ar-aging' && <ArAgingTab canExport={canExport} />}
      {subTab === 'ap-aging' && <ApAgingTab canExport={canExport} />}
      {subTab === 'inventory-valuation' && <InventoryValuationTab canExport={canExport} />}
    </div>
  );
}

function DateRangePicker({ from, to, onChange }: { from: Date; to: Date; onChange: (f: Date, t: Date) => void }) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="text-muted-foreground">من</span>
      <input type="date" value={toInputDate(from)} onChange={(e) => onChange(new Date(e.target.value), to)}
        className="rounded-md border bg-background px-2 py-1" />
      <span className="text-muted-foreground">إلي</span>
      <input type="date" value={toInputDate(to)} onChange={(e) => onChange(from, new Date(e.target.value))}
        className="rounded-md border bg-background px-2 py-1" />
      <button onClick={() => onChange(startOfYear(), today())} className="rounded-md border bg-card px-2 py-1 text-xs hover:bg-accent">هذا العام</button>
    </div>
  );
}

function AsOfDatePicker({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="text-muted-foreground">حتي</span>
      <input type="date" value={toInputDate(value)} onChange={(e) => onChange(new Date(e.target.value))}
        className="rounded-md border bg-background px-2 py-1" />
      <button onClick={() => onChange(today())} className="rounded-md border bg-card px-2 py-1 text-xs hover:bg-accent">اليوم</button>
    </div>
  );
}

function GeneralLedgerTab({ canExport }: { canExport: boolean }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const { data: gl, isLoading } = useGeneralLedger(from, to);
  const { data: accounts } = useQuery({ queryKey: ['chart-of-accounts'], queryFn: async () => { const { accountingService } = await import('../../../services/AccountingService'); return accountingService.getChart(); } });

  const filtered = useMemo(() => {
    if (!gl) return [];
    if (!selectedAccountId) return gl;
    return gl.filter((r) => r.accountId === selectedAccountId);
  }, [gl, selectedAccountId]);

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-semibold">دفتر الأستاذ العام ({filtered.length} قيد)</h3>
        <div className="flex flex-wrap items-center gap-3">
          <select value={selectedAccountId} onChange={(e) => setSelectedAccountId(e.target.value)}
            className="rounded-md border bg-background px-2 py-1 text-sm">
            <option value="">جميع الحسابات</option>
            {accounts?.filter((a) => a.allowPosting).map((a) => (
              <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
            ))}
          </select>
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ExportCsvButton canExport={canExport} onExport={() => exportToCsv(
            filtered.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, entryNumber: r.entryNumber, entryDate: r.entryDate.toISOString().slice(0, 10), description: r.description, sourceModule: r.sourceModule, debit: r.debit, credit: r.credit, balance: r.balance })),
            [{ key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'entryNumber', label: 'رقم القيد' }, { key: 'entryDate', label: 'التاريخ' }, { key: 'description', label: 'البيان' }, { key: 'sourceModule', label: 'المصدر' }, { key: 'debit', label: 'مدين' }, { key: 'credit', label: 'دائن' }, { key: 'balance', label: 'الرصيد' }],
            'general-ledger',
          )} />
        </div>
      </div>
      {filtered.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">لا توجد بيانات في هذا النطاق</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم القيد</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">التاريخ</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">البيان</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المصدر</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">مدين</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">دائن</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 200).map((r, i) => (
                <tr key={`${r.entryId}-${r.accountId}-${i}`} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs">{r.accountCode}</td>
                  <td className="px-3 py-2">{r.accountName}</td>
                  <td className="px-3 py-2 font-mono text-xs">{r.entryNumber}</td>
                  <td className="px-3 py-2 text-muted-foreground">{r.entryDate.toLocaleDateString('ar-EG')}</td>
                  <td className="px-3 py-2 text-xs">{r.description}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{r.sourceModule}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.debit ? r.debit.toLocaleString() : ''}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.credit ? r.credit.toLocaleString() : ''}</td>
                  <td className="px-3 py-2 text-end font-mono font-medium">{r.balance.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > 200 && <p className="text-xs text-muted-foreground">عرض أول 200 من أصل {filtered.length} سطر. تصدير CSV للحصول على الكل.</p>}
    </div>
  );
}

function TrialBalanceTab({ canExport }: { canExport: boolean }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const { data, isLoading } = useTrialBalance(from, to);

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-semibold">ميزان المراجعة ({data?.rows.length ?? 0} حساب)</h3>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            data.rows.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, accountType: r.accountType, totalDebit: r.totalDebit, totalCredit: r.totalCredit, balance: r.balance, balanceSide: r.balanceSide })),
            [{ key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'accountType', label: 'النوع' }, { key: 'totalDebit', label: 'ال.debit' }, { key: 'totalCredit', label: 'الدائن' }, { key: 'balance', label: 'الرصيد' }, { key: 'balanceSide', label: 'الجهة' }],
            'trial-balance',
          )} />
        </div>
      </div>
      {data && data.rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">لا توجد بيانات في هذا النطاق</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">النوع</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">مدين</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">دائن</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {data?.rows.map((r) => (
                <tr key={r.accountId} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs">{r.accountCode}</td>
                  <td className="px-3 py-2">{r.accountName}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{r.accountType}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.totalDebit ? r.totalDebit.toLocaleString() : ''}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.totalCredit ? r.totalCredit.toLocaleString() : ''}</td>
                  <td className="px-3 py-2 text-end font-mono font-medium">{r.balance.toLocaleString()} <span className="text-xs text-muted-foreground">{r.balanceSide === 'debit' ? 'م' : 'د'}</span></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td colSpan={3} className="px-3 py-2">الإجمالي</td>
                <td className="px-3 py-2 text-end font-mono">{data?.totalDebit.toLocaleString()}</td>
                <td className="px-3 py-2 text-end font-mono">{data?.totalCredit.toLocaleString()}</td>
                <td className="px-3 py-2 text-end font-mono">{data && Math.abs(data.totalDebit - data.totalCredit) < 0.01 ? 'متوازن' : 'غير متوازن'}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

function IncomeStatementTab({ canExport }: { canExport: boolean }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const { data, isLoading } = useIncomeStatement(from, to);

  if (isLoading) return <LoadingState />;

  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-semibold">قائمة الدخل</h3>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            [
              ...data.revenue.map((r) => ({ section: 'الإيرادات', accountCode: r.accountCode, accountName: r.accountName, amount: r.amount })),
              ...data.costOfGoodsSold.map((r) => ({ section: 'تكلفة البضاعة', accountCode: r.accountCode, accountName: r.accountName, amount: r.amount })),
              ...data.operatingExpenses.map((r) => ({ section: 'مصروفات تشغيل', accountCode: r.accountCode, accountName: r.accountName, amount: r.amount })),
              ...data.otherIncome.map((r) => ({ section: 'إيرادات أخرى', accountCode: r.accountCode, accountName: r.accountName, amount: r.amount })),
              ...data.otherExpenses.map((r) => ({ section: 'مصروفات أخرى', accountCode: r.accountCode, accountName: r.accountName, amount: r.amount })),
            ],
            [{ key: 'section', label: 'القسم' }, { key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'amount', label: 'المبلغ' }],
            'income-statement',
          )} />
        </div>
      </div>
      <div className="rounded-lg border bg-card p-4">
        <div className="space-y-6">
          <ReportSection title="الإيرادات" lines={data?.revenue ?? []} total={data?.totalRevenue} totalLabel="إجمالي الإيرادات" fmt={fmt} />
          <ReportSection title="تكلفة البضاعة المباعة" lines={data?.costOfGoodsSold ?? []} total={data?.totalCogs} totalLabel="إجمالي التكلفة" fmt={fmt} />
          <div className="flex items-center justify-between border-t pt-2">
            <span className="font-semibold">إجمالي الربح</span>
            <span className={`font-mono font-semibold ${data && data.grossProfit >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>{fmt(data?.grossProfit ?? 0)}</span>
          </div>
          <ReportSection title="مصروفات التشغيل" lines={data?.operatingExpenses ?? []} total={data?.totalOperatingExpenses} totalLabel="إجمالي المصروفات" fmt={fmt} />
          <ReportSection title="إيرادات أخرى" lines={data?.otherIncome ?? []} total={data?.totalOtherIncome} totalLabel="الإجمالي" fmt={fmt} />
          <ReportSection title="مصروفات أخرى" lines={data?.otherExpenses ?? []} total={data?.totalOtherExpenses} totalLabel="الإجمالي" fmt={fmt} />
          <div className="flex items-center justify-between border-t-2 pt-3 text-lg">
            <span className="font-bold">صافي الدخل</span>
            <span className={`font-mono font-bold ${data && data.netIncome >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>{fmt(data?.netIncome ?? 0)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReportSection({ title, lines, total, totalLabel, fmt }: { title: string; lines: Array<{ accountCode: string; accountName: string; amount: number }>; total?: number; totalLabel: string; fmt: (v: number) => string }) {
  if (!lines || lines.length === 0) return null;
  return (
    <div>
      <h4 className="mb-2 font-medium text-muted-foreground">{title}</h4>
      <div className="space-y-1">
        {lines.map((l) => (
          <div key={l.accountCode} className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">{l.accountCode} - {l.accountName}</span>
            <span className="font-mono">{fmt(l.amount)}</span>
          </div>
        ))}
      </div>
      {total !== undefined && (
        <div className="mt-1 flex items-center justify-between border-t pt-1 text-sm font-medium">
          <span>{totalLabel}</span>
          <span className="font-mono">{fmt(total)}</span>
        </div>
      )}
    </div>
  );
}

function BalanceSheetTab({ canExport }: { canExport: boolean }) {
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading } = useBalanceSheet(asOfDate);

  if (isLoading) return <LoadingState />;

  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-semibold">الميزانية العمومية</h3>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            [
              ...data.currentAssets.map((l) => ({ section: 'الأصول المتداولة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.nonCurrentAssets.map((l) => ({ section: 'الأصول غير المتداولة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.currentLiabilities.map((l) => ({ section: 'الخصوم المتداولة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.nonCurrentLiabilities.map((l) => ({ section: 'الخصوم غير المتداولة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.equity.map((l) => ({ section: 'حقوق الملكية', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
            ],
            [{ key: 'section', label: 'القسم' }, { key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'amount', label: 'المبلغ' }],
            'balance-sheet',
          )} />
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border bg-card p-4">
          <h4 className="mb-3 font-semibold">الأصول</h4>
          <ReportSection title="الأصول المتداولة" lines={data?.currentAssets ?? []} total={data?.totalCurrentAssets} totalLabel="إجمالي الأصول المتداولة" fmt={fmt} />
          <ReportSection title="الأصول غير المتداولة" lines={data?.nonCurrentAssets ?? []} total={data?.totalNonCurrentAssets} totalLabel="إجمالي الأصول غير المتداولة" fmt={fmt} />
          <div className="mt-3 flex items-center justify-between border-t-2 pt-2 text-lg font-bold">
            <span>إجمالي الأصول</span>
            <span className="font-mono">{fmt(data?.totalAssets ?? 0)}</span>
          </div>
        </div>
        <div className="space-y-4">
          <div className="rounded-lg border bg-card p-4">
            <h4 className="mb-3 font-semibold">الخصوم</h4>
            <ReportSection title="الخصوم المتداولة" lines={data?.currentLiabilities ?? []} total={data?.totalCurrentLiabilities} totalLabel="إجمالي المتداولة" fmt={fmt} />
            <ReportSection title="الخصوم غير المتداولة" lines={data?.nonCurrentLiabilities ?? []} total={data?.totalNonCurrentLiabilities} totalLabel="إجمالي غير المتداولة" fmt={fmt} />
            <div className="mt-3 flex items-center justify-between border-t-2 pt-2 text-sm font-bold">
              <span>إجمالي الخصوم</span>
              <span className="font-mono">{fmt(data?.totalLiabilities ?? 0)}</span>
            </div>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <ReportSection title="حقوق الملكية" lines={data?.equity ?? []} total={data?.totalEquity} totalLabel="إجمالي حقوق الملكية" fmt={fmt} />
          </div>
        </div>
      </div>
    </div>
  );
}

function CashFlowTab({ canExport }: { canExport: boolean }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const { data, isLoading } = useCashFlow(from, to);

  if (isLoading) return <LoadingState />;

  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-semibold">قائمة التدفقات النقدية</h3>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            [
              ...data.operatingInflows.map((l) => ({ section: 'تدفقات تشغيلية واردة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.operatingOutflows.map((l) => ({ section: 'تدفقات تشغيلية صادرة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.investingInflows.map((l) => ({ section: 'تدفقات استثمارية واردة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.investingOutflows.map((l) => ({ section: 'تدفقات استثمارية صادرة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.financingInflows.map((l) => ({ section: 'تدفقات تمويلية واردة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.financingOutflows.map((l) => ({ section: 'تدفقات تمويلية صادرة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
            ],
            [{ key: 'section', label: 'القسم' }, { key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'amount', label: 'المبلغ' }],
            'cash-flow',
          )} />
        </div>
      </div>
      <div className="rounded-lg border bg-card p-4 space-y-6">
        <CashFlowSection title="التدفقات التشغيلية" inflows={data?.operatingInflows ?? []} totalInflow={data?.totalOperatingInflows ?? 0} outflows={data?.operatingOutflows ?? []} totalOutflow={data?.totalOperatingOutflows ?? 0} net={data?.netOperatingCashFlow ?? 0} fmt={fmt} />
        <CashFlowSection title="التدفقات الاستثمارية" inflows={data?.investingInflows ?? []} totalInflow={data?.totalInvestingInflows ?? 0} outflows={data?.investingOutflows ?? []} totalOutflow={data?.totalInvestingOutflows ?? 0} net={data?.netInvestingCashFlow ?? 0} fmt={fmt} />
        <CashFlowSection title="التدفقات التمويلية" inflows={data?.financingInflows ?? []} totalInflow={data?.totalFinancingInflows ?? 0} outflows={data?.financingOutflows ?? []} totalOutflow={data?.totalFinancingOutflows ?? 0} net={data?.netFinancingCashFlow ?? 0} fmt={fmt} />
        <div className="flex items-center justify-between border-t-2 pt-3 text-lg">
          <span className="font-bold">صافي التغير في النقدية</span>
          <span className={`font-mono font-bold ${data && data.netCashChange >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>{fmt(data?.netCashChange ?? 0)}</span>
        </div>
      </div>
    </div>
  );
}

function CashFlowSection({ title, inflows, totalInflow, outflows, totalOutflow, net, fmt }: {
  title: string;
  inflows: Array<{ accountCode: string; accountName: string; amount: number }>;
  totalInflow: number;
  outflows: Array<{ accountCode: string; accountName: string; amount: number }>;
  totalOutflow: number;
  net: number;
  fmt: (v: number) => string;
}) {
  return (
    <div>
      <h4 className="mb-2 font-medium">{title}</h4>
      {inflows.length > 0 && (
        <div className="space-y-1 mb-2">
          {inflows.map((l) => (
            <div key={l.accountCode} className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">+ {l.accountCode} - {l.accountName}</span>
              <span className="font-mono text-green-700 dark:text-green-400">{fmt(l.amount)}</span>
            </div>
          ))}
          <div className="flex items-center justify-between border-t pt-1 text-xs font-medium">
            <span>إجمالي الوارد</span>
            <span className="font-mono text-green-700 dark:text-green-400">{fmt(totalInflow)}</span>
          </div>
        </div>
      )}
      {outflows.length > 0 && (
        <div className="space-y-1 mb-2">
          {outflows.map((l) => (
            <div key={l.accountCode} className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">- {l.accountCode} - {l.accountName}</span>
              <span className="font-mono text-red-600">{fmt(l.amount)}</span>
            </div>
          ))}
          <div className="flex items-center justify-between border-t pt-1 text-xs font-medium">
            <span>إجمالي الصادر</span>
            <span className="font-mono text-red-600">{fmt(totalOutflow)}</span>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between border-t pt-1 text-sm font-medium">
        <span>صافي {title}</span>
        <span className={`font-mono font-semibold ${net >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>{fmt(net)}</span>
      </div>
    </div>
  );
}

function ArAgingTab({ canExport }: { canExport: boolean }) {
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading } = useArAging(asOfDate);

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-semibold">أعمار الذمم المدينة ({data?.length ?? 0} عميل)</h3>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            data.map((r) => ({ counterpartyName: r.counterpartyName, current: r.current, days1_30: r.days1_30, days31_60: r.days31_60, days61_90: r.days61_90, days90_plus: r.days90_plus, total: r.total })),
            [{ key: 'counterpartyName', label: 'العميل' }, { key: 'current', label: 'Current' }, { key: 'days1_30', label: '1-30 يوم' }, { key: 'days31_60', label: '31-60 يوم' }, { key: 'days61_90', label: '61-90 يوم' }, { key: 'days90_plus', label: 'أكثر من 90' }, { key: 'total', label: 'الإجمالي' }],
            'ar-aging',
          )} />
        </div>
      </div>
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">لا توجد ذمم مدينة</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">العميل</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">Current</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">1-30 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">31-60 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">61-90 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">+90 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => (
                <tr key={r.counterpartyId} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2">{r.counterpartyName}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.current.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.days1_30.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.days31_60.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.days61_90.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono text-red-600">{r.days90_plus.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono font-semibold">{r.total.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td className="px-3 py-2">الإجمالي</td>
                {(['current', 'days1_30', 'days31_60', 'days61_90', 'days90_plus', 'total'] as const).map((k) => (
                  <td key={k} className="px-3 py-2 text-end font-mono">{(data ?? []).reduce((s, r) => s + r[k], 0).toLocaleString()}</td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

function ApAgingTab({ canExport }: { canExport: boolean }) {
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading } = useApAging(asOfDate);

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-semibold">أعمار الذمم الدائنة ({data?.length ?? 0} مورد)</h3>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            data.map((r) => ({ counterpartyName: r.counterpartyName, current: r.current, days1_30: r.days1_30, days31_60: r.days31_60, days61_90: r.days61_90, days90_plus: r.days90_plus, total: r.total })),
            [{ key: 'counterpartyName', label: 'المورد' }, { key: 'current', label: 'Current' }, { key: 'days1_30', label: '1-30 يوم' }, { key: 'days31_60', label: '31-60 يوم' }, { key: 'days61_90', label: '61-90 يوم' }, { key: 'days90_plus', label: 'أكثر من 90' }, { key: 'total', label: 'الإجمالي' }],
            'ap-aging',
          )} />
        </div>
      </div>
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">لا توجد ذمم دائنة</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المورد</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">Current</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">1-30 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">31-60 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">61-90 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">+90 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => (
                <tr key={r.counterpartyId} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2">{r.counterpartyName}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.current.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.days1_30.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.days31_60.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.days61_90.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono text-red-600">{r.days90_plus.toLocaleString()}</td>
                  <td className="px-3 py-2 text-end font-mono font-semibold">{r.total.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td className="px-3 py-2">الإجمالي</td>
                {(['current', 'days1_30', 'days31_60', 'days61_90', 'days90_plus', 'total'] as const).map((k) => (
                  <td key={k} className="px-3 py-2 text-end font-mono">{(data ?? []).reduce((s, r) => s + r[k], 0).toLocaleString()}</td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

function InventoryValuationTab({ canExport }: { canExport: boolean }) {
  const { data, isLoading } = useInventoryValuation();

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">تقييم المخزون ({data?.length ?? 0} حساب)</h3>
        <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
          data.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, totalValue: r.totalValue })),
          [{ key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'totalValue', label: 'القيمة' }],
          'inventory-valuation',
        )} />
      </div>
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">لا توجد بيانات مخزون</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحساب</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">القيمة الإجمالية</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => (
                <tr key={r.accountId} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs">{r.accountCode}</td>
                  <td className="px-3 py-2">{r.accountName}</td>
                  <td className="px-3 py-2 text-end font-mono font-medium">{r.totalValue.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td colSpan={2} className="px-3 py-2">الإجمالي</td>
                <td className="px-3 py-2 text-end font-mono">{(data ?? []).reduce((s, r) => s + r.totalValue, 0).toLocaleString()}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

function OverviewTab({ kpis, isLoading }: { kpis: ReturnType<typeof useFactoryKpis>['data']; isLoading: boolean }) {
  if (isLoading) return <LoadingState />;
  if (!kpis) return null;

  const sections = [
    {
      title: 'المخزون',
      items: [
        { label: 'إجمالي المنتجات', value: kpis.inventory.totalProducts },
        { label: 'عناصر المخزون', value: kpis.inventory.totalItems.toLocaleString() },
        { label: 'مخزون منخفض', value: kpis.inventory.lowStockCount },
        { label: 'مخزون سالب', value: kpis.inventory.negativeStockCount },
      ],
    },
    {
      title: 'الإنتاج',
      items: [
        { label: 'قوائم مواد نشطة', value: kpis.production.activeBoms },
        { label: 'أوامر معلقة', value: kpis.production.pendingOrders },
        { label: 'قيد التنفيذ', value: kpis.production.processingOrders },
        { label: 'مكتملة اليوم', value: kpis.production.completedToday },
      ],
    },
    {
      title: 'المشتريات',
      items: [
        { label: 'طلبات مفتوحة', value: kpis.procurement.openRequisitions },
        { label: 'بانتظار الموافقة', value: kpis.procurement.pendingApprovals },
        { label: 'أوامر شراء مفتوحة', value: kpis.procurement.openPurchaseOrders },
        { label: 'بانتظار الاستلام', value: kpis.procurement.pendingReceipts },
      ],
    },
    {
      title: 'الجودة',
      items: [
        { label: 'NCRs مفتوحة', value: kpis.quality.openNcrs },
        { label: 'NCRs حرجة', value: kpis.quality.criticalNcrs },
        { label: 'CAPAs مفتوحة', value: kpis.quality.openCapas },
        { label: 'CAPAs متأخرة', value: kpis.quality.overdueCapas },
        { label: 'معدل المرور الأول', value: `${kpis.quality.currentYield}%` },
      ],
    },
    {
      title: 'الصيانة',
      items: [
        { label: 'أوامر صيانة مفتوحة', value: kpis.maintenance.openWorkOrders },
        { label: 'أوامر متأخرة', value: kpis.maintenance.overdueWorkOrders },
        { label: 'معدل التوفر', value: `${kpis.maintenance.availability}%` },
        { label: 'نسبة الوقاية', value: `${kpis.maintenance.preventiveRatio}%` },
      ],
    },
    {
      title: 'تخطيط المتطلبات',
      items: [
        { label: 'عدد تشغيلات MRP', value: kpis.mrp.totalRuns },
        { label: 'أوامر مخططة معلقة', value: kpis.mrp.pendingPlannedOrders },
        { label: 'عناصر مخزون منخفضة', value: kpis.mrp.lowStockItems },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <div key={section.title}>
          <h3 className="mb-3 text-lg font-semibold">{section.title}</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {section.items.map((item) => (
              <div key={item.label} className="rounded-lg border bg-card p-3">
                <p className="text-xs text-muted-foreground">{item.label}</p>
                <p className="mt-1 text-xl font-bold">{item.value}</p>
              </div>
            ))}
          </div>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        آخر تحديث: {kpis.generatedAt.toLocaleTimeString('ar-EG')}
      </p>
    </div>
  );
}

function StockTab({ canExport }: { canExport: boolean }) {
  const { data: levels, isLoading } = useQuery({
    queryKey: ['report-stock-levels'],
    queryFn: () => inventoryService.stockLevels.getAll(),
  });
  const { productName, warehouseName } = useReferenceData();

  if (isLoading) return <LoadingState />;
  if (!levels) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">مستويات المخزون ({levels.length})</h3>
        <ExportCsvButton
          canExport={canExport}
          onExport={() =>
            exportToCsv(
               levels.map((l) => ({
                  productId: l.productId,
                  warehouseId: l.warehouseId,
                  locationBin: l.locationBin ?? '',
                  quantity: l.quantity,
                  minimumStockLevel: l.minimumStockLevel,
                  batchNumber: l.batchNumber ?? '',
                  lotNumber: l.lotNumber ?? '',
                  expiryDate: l.expiryDate ?? '',
                })),
              [
                { key: 'productId', label: 'رقم المنتج' },
                { key: 'warehouseId', label: 'المستودع' },
                { key: 'locationBin', label: 'الموقع' },
                { key: 'quantity', label: 'الكمية' },
                { key: 'minimumStockLevel', label: 'الحد الأدنى' },
                { key: 'batchNumber', label: 'الدفعة' },
                { key: 'lotNumber', label: 'اللوت' },
                { key: 'expiryDate', label: 'الانتهاء' },
              ],
              'stock-levels-report',
            )
          }
        />
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المنتج</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المستودع</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الكمية</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحد الأدنى</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الدفعة/اللوت</th>
            </tr>
          </thead>
          <tbody>
            {levels.slice(0, 100).map((l) => (
              <tr key={l.id} className="border-b hover:bg-muted/30">
                <td className="px-3 py-2">{productName(l.productId)}</td>
                <td className="px-3 py-2">{warehouseName(l.warehouseId)}</td>
                <td className={`px-3 py-2 font-medium ${l.quantity < 0 ? 'text-red-600' : l.quantity <= l.minimumStockLevel ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                  {l.quantity}
                </td>
                <td className="px-3 py-2">{l.minimumStockLevel}</td>
                <td className="px-3 py-2 text-muted-foreground">{l.batchNumber || l.lotNumber || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {levels.length > 100 && (
        <p className="text-xs text-muted-foreground">عرض أول 100 من أصل {levels.length} عنصر. تصدير CSV للحصول على الكل.</p>
      )}
    </div>
  );
}

function ProductionTab({ canExport }: { canExport: boolean }) {
  const { data: orders, isLoading } = useQuery({
    queryKey: ['report-production-orders'],
    queryFn: () => productionService.productionOrders.getAll(),
  });
  const { productName } = useReferenceData();

  if (isLoading) return <LoadingState />;
  if (!orders) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">أوامر الإنتاج ({orders.length})</h3>
        <ExportCsvButton
          canExport={canExport}
          onExport={() =>
            exportToCsv(
              orders.map((o) => ({
                orderNumber: o.orderNumber,
                productId: o.productId,
                status: o.status,
                quantity: o.quantity,
                producedQuantity: o.producedQuantity,
                unitCost: o.unitCost ?? '',
                totalMaterialCost: o.totalMaterialCost ?? '',
                totalLaborCost: o.totalLaborCost ?? '',
                totalOverheadCost: o.totalOverheadCost ?? '',
                totalProductionCost: o.totalProductionCost ?? '',
                productionVariance: o.productionVariance ?? '',
                startDate: o.startDate ?? '',
                endDate: o.endDate ?? '',
                createdBy: o.createdBy,
              })),
              [
                { key: 'orderNumber', label: 'رقم الأمر' },
                { key: 'productId', label: 'المنتج' },
                { key: 'status', label: 'الحالة' },
                { key: 'quantity', label: 'الكمية' },
                { key: 'producedQuantity', label: 'المنتج الفعلي' },
                { key: 'unitCost', label: 'تكلفة الوحدة' },
                { key: 'totalMaterialCost', label: 'تكلفة المواد' },
                { key: 'totalLaborCost', label: 'تكلفة الأجور' },
                { key: 'totalOverheadCost', label: 'النفقات العامة' },
                { key: 'totalProductionCost', label: 'إجمالي التكلفة' },
                { key: 'productionVariance', label: 'الانحراف' },
                { key: 'startDate', label: 'البداية' },
                { key: 'endDate', label: 'النهاية' },
                { key: 'createdBy', label: 'أنشئ بواسطة' },
              ],
              'production-orders-report',
            )
          }
        />
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم الأمر</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المنتج</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
              <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الكمية</th>
              <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">المنتج الفعلي</th>
              <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">تكلفة الوحدة</th>
              <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">إجمالي التكلفة</th>
              <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الانحراف</th>
            </tr>
          </thead>
          <tbody>
            {orders.slice(0, 100).map((o) => (
              <tr key={o.id} className="border-b hover:bg-muted/30">
                <td className="px-3 py-2 font-medium">{o.orderNumber}</td>
                <td className="px-3 py-2">{productName(o.productId)}</td>
                <td className="px-3 py-2"><StatusBadge status={o.status} /></td>
                <td className="px-3 py-2 text-end font-mono">{o.quantity}</td>
                <td className="px-3 py-2 text-end font-mono">{o.producedQuantity}</td>
                <td className="px-3 py-2 text-end font-mono">{o.unitCost != null ? o.unitCost.toLocaleString('ar-EG', { minimumFractionDigits: 2 }) : '-'}</td>
                <td className="px-3 py-2 text-end font-mono">{o.totalProductionCost != null ? o.totalProductionCost.toLocaleString('ar-EG', { minimumFractionDigits: 2 }) : '-'}</td>
                <td className="px-3 py-2 text-end">
                  {o.productionVariance != null ? (
                    <span className={`font-mono text-xs font-medium ${o.productionVariance < 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>
                      {o.productionVariance < 0 ? '-' : '+'}{Math.abs(o.productionVariance).toLocaleString('ar-EG', { minimumFractionDigits: 2 })}
                    </span>
                  ) : '-'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {orders.length > 100 && (
        <p className="text-xs text-muted-foreground">عرض أول 100 من أصل {orders.length} أمر. تصدير CSV للحصول على الكل.</p>
      )}
    </div>
  );
}

function QualityTab({ canExport }: { canExport: boolean }) {
  const { data: inspections, isLoading: inspectionsLoading } = useQuery({
    queryKey: ['report-quality-inspections'],
    queryFn: () => qualityService.inspections.getAll(),
  });
  const { data: ncrs, isLoading: ncrsLoading } = useQuery({
    queryKey: ['report-quality-ncrs'],
    queryFn: () => qualityService.ncrs.getAll(),
  });

  if (inspectionsLoading || ncrsLoading) return <LoadingState />;
  if (!inspections || !ncrs) return null;

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold">الفحوصات ({inspections.length})</h3>
          <ExportCsvButton
            canExport={canExport}
            onExport={() =>
              exportToCsv(
                inspections.map((i) => ({
                  inspectionNumber: i.inspectionNumber,
                  type: i.inspectionType,
                  status: i.status,
                   result: i.result ?? '',
                   inspectorId: i.inspectorId,
                   scheduledDate: i.scheduledDate ?? '',
                   performedDate: i.performedDate ?? '',
                })),
                [
                  { key: 'inspectionNumber', label: 'رقم الفحص' },
                  { key: 'type', label: 'النوع' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'result', label: 'النتيجة' },
                  { key: 'inspectorId', label: 'الفاحص' },
                  { key: 'scheduledDate', label: 'المجدول' },
                  { key: 'performedDate', label: 'المكتمل' },
                ],
                'quality-inspections-report',
              )
            }
          />
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم الفحص</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">النوع</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">النتيجة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الفاحص</th>
              </tr>
            </thead>
            <tbody>
              {inspections.slice(0, 50).map((i) => (
                <tr key={i.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-medium">{i.inspectionNumber}</td>
                  <td className="px-3 py-2">{i.inspectionType}</td>
                  <td className="px-3 py-2"><StatusBadge status={i.status} /></td>
                  <td className="px-3 py-2"><StatusBadge status={i.result ?? 'inactive'} /></td>
                  <td className="px-3 py-2 text-muted-foreground">{i.inspectorId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold">NCRs ({ncrs.length})</h3>
          <ExportCsvButton
            canExport={canExport}
            onExport={() =>
              exportToCsv(
                ncrs.map((n) => ({
                  ncrNumber: n.ncrNumber,
                  title: n.title,
                  severity: n.severity,
                  status: n.status,
                  source: n.source,
                  productId: n.productId ?? '',
                  reportedBy: n.reportedBy,
                  reportedDate: n.reportedDate ?? '',
                  disposition: n.disposition ?? '',
                })),
                [
                  { key: 'ncrNumber', label: 'رقم التقرير' },
                  { key: 'title', label: 'العنوان' },
                  { key: 'severity', label: 'الخطورة' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'source', label: 'المصدر' },
                  { key: 'productId', label: 'المنتج' },
                  { key: 'reportedBy', label: 'المبلِّغ' },
                  { key: 'reportedDate', label: 'التاريخ' },
                  { key: 'disposition', label: 'الإجراء' },
                ],
                'quality-ncrs-report',
              )
            }
          />
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم التقرير</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">العنوان</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الخطورة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المصدر</th>
              </tr>
            </thead>
            <tbody>
              {ncrs.slice(0, 50).map((n) => (
                <tr key={n.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-medium">{n.ncrNumber}</td>
                  <td className="px-3 py-2">{n.title}</td>
                  <td className="px-3 py-2"><StatusBadge status={n.severity} /></td>
                  <td className="px-3 py-2"><StatusBadge status={n.status} /></td>
                  <td className="px-3 py-2 text-muted-foreground">{n.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function ProcurementTab({ canExport }: { canExport: boolean }) {
  const { data: purchaseOrders, isLoading } = useQuery({
    queryKey: ['report-purchase-orders'],
    queryFn: () => procurementService.purchaseOrders.getAll(),
  });
  const { supplierName } = useReferenceData();

  if (isLoading) return <LoadingState />;
  if (!purchaseOrders) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">أوامر الشراء ({purchaseOrders.length})</h3>
        <ExportCsvButton
          canExport={canExport}
          onExport={() =>
            exportToCsv(
               purchaseOrders.map((po) => ({
                  orderNumber: po.poNumber,
                  supplierId: po.supplierId,
                  status: po.status,
                  total: po.total,
                  expectedDelivery: po.expectedDelivery ?? '',
                  createdBy: po.orderedBy,
                })),
              [
                { key: 'orderNumber', label: 'رقم أمر الشراء' },
                { key: 'supplierId', label: 'المورد' },
                { key: 'status', label: 'الحالة' },
                { key: 'total', label: 'المبلغ' },
                { key: 'expectedDelivery', label: 'التسليم المتوقع' },
                { key: 'createdBy', label: 'أنشئ بواسطة' },
              ],
              'purchase-orders-report',
            )
          }
        />
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم أمر الشراء</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المورد</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المبلغ</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المتوقع</th>
            </tr>
          </thead>
          <tbody>
            {purchaseOrders.slice(0, 100).map((po) => (
              <tr key={po.id} className="border-b hover:bg-muted/30">
                <td className="px-3 py-2 font-medium">{po.poNumber}</td>
                <td className="px-3 py-2">{supplierName(po.supplierId)}</td>
                <td className="px-3 py-2"><StatusBadge status={po.status} /></td>
                <td className="px-3 py-2">{po.total?.toLocaleString()}</td>
                <td className="px-3 py-2 text-muted-foreground">{po.expectedDelivery?.toDate().toLocaleDateString('ar-EG') ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {purchaseOrders.length > 100 && (
        <p className="text-xs text-muted-foreground">عرض أول 100 من أصل {purchaseOrders.length} أمر. تصدير CSV للحصول على الكل.</p>
      )}
    </div>
  );
}

function ExportCsvButton({ canExport, onExport }: { canExport: boolean; onExport: () => void }) {
  if (!canExport) return null;
  return (
    <button
      onClick={onExport}
      className="rounded-md border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent"
    >
      تصدير CSV
    </button>
  );
}
