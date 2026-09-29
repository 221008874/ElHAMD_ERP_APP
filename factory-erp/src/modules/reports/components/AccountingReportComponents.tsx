import { useState, useMemo, useCallback, Fragment } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useDialogDismiss } from '../../../lib/useDialogDismiss';
import { exportReportToCsv as exportToCsv } from '../services/reportExport';
import { resolveSourceDocument, sourceModuleLabel, sourceDocumentTypeLabel } from '../../../lib/sourceDocumentResolver';
import { LoadingState } from '../../../components/feedback/LoadingState';
import type { JournalSourceModule } from '../../../types/firebase/journal_entries';
import { accountOption } from '../../../lib/selectLabels';
import { SelectField } from '../../../components/forms/SelectField';
import { useGeneralLedger, useTrialBalance, useIncomeStatement, useBalanceSheet, useCashFlow, useArAging, useApAging, useArAgingDetail, useApAgingDetail, useInventoryValuation, useVatSummary, useDunning, useFxExposure, useRecordDunningNotice, useFxRevaluation } from '../hooks/useAccountingReports';
import type { ArAgingDetailRow } from '../../../types/firebase/customer_invoices';
import type { ApAgingDetailRow } from '../../../types/firebase/supplier_invoices';
import type { DunningChannel } from '../../../types/firebase/dunning_notices';
import { ACCOUNTING_SUB_TABS, today, startOfYear, toInputDate } from './accountingReportConstants';
import type { AccountingSubTab } from './accountingReportConstants';

export function DateRangePicker({ from, to, onChange }: { from: Date; to: Date; onChange: (f: Date, t: Date) => void }) {
  const parse = (s: string) => (s ? new Date(`${s}T00:00:00`) : today());
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="text-muted-foreground">من</span>
      <input type="date" value={toInputDate(from)} onChange={(e) => onChange(parse(e.target.value), to)}
        className="rounded-md border bg-background px-2 py-1" />
      <span className="text-muted-foreground">إلي</span>
      <input type="date" value={toInputDate(to)} onChange={(e) => onChange(from, parse(e.target.value))}
        className="rounded-md border bg-background px-2 py-1" />
      <button onClick={() => onChange(startOfYear(), today())} className="rounded-md border bg-card px-2 py-1 text-xs hover:bg-accent">هذا العام</button>
    </div>
  );
}

export function AsOfDatePicker({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  const parse = (s: string) => (s ? new Date(`${s}T00:00:00`) : today());
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="text-muted-foreground">حتي</span>
      <input type="date" value={toInputDate(value)} onChange={(e) => onChange(parse(e.target.value))}
        className="rounded-md border bg-background px-2 py-1" />
      <button onClick={() => onChange(today())} className="rounded-md border bg-card px-2 py-1 text-xs hover:bg-accent">اليوم</button>
    </div>
  );
}

export function ExportCsvButton({ canExport, onExport }: { canExport: boolean; onExport: () => void }) {
  if (!canExport) {
    return (
      <button
        disabled
        title="التصدير يتطلب صلاحية reports:export"
        className="rounded-md border bg-card px-3 py-1.5 text-sm font-medium opacity-50 cursor-not-allowed"
      >
        تصدير CSV
      </button>
    );
  }
  return (
    <button
      onClick={onExport}
      className="rounded-md border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent"
    >
      تصدير CSV
    </button>
  );
}

export function BasisNote({ text }: { text: string }) {
  return <p className="text-xs text-muted-foreground">أساس الاحتساب: {text}</p>;
}

export function ReportSection({ title, lines, total, totalLabel, fmt }: { title: string; lines: Array<{ accountCode: string; accountName: string; amount: number }>; total?: number; totalLabel: string; fmt: (v: number) => string }) {
  if (!lines || lines.length === 0) return null;
  return (
    <div>
      <h3 className="mb-2 font-medium text-muted-foreground">{title}</h3>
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

export function CashFlowSection({ title, inflows, totalInflow, outflows, totalOutflow, net, fmt }: {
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
      <h3 className="mb-2 font-medium">{title}</h3>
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

export function GeneralLedgerTab({ canExport }: { canExport: boolean }) {
  const navigate = useNavigate();
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const { data: glData, isLoading } = useGeneralLedger(from, to);
  const gl = useMemo(() => glData?.rows ?? [], [glData]);
  const truncated = glData?.truncated ?? false;
  const { data: accounts } = useQuery({ queryKey: ['chart-of-accounts'], queryFn: async () => { const { accountingService } = await import('../../../services/AccountingService'); return accountingService.getChart(); } });

  const accountOptions = useMemo(
    () => (accounts ?? []).filter((a) => a.allowPosting).map((a) => accountOption(a)),
    [accounts]
  );

  const filtered = useMemo(() => {
    if (!gl) return [];
    if (!selectedAccountId) return gl;
    return gl.filter((r) => r.accountId === selectedAccountId);
  }, [gl, selectedAccountId]);

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">دفتر الأستاذ العام ({filtered.length} قيد)</h2>
        <div className="flex flex-wrap items-center gap-3">
          {truncated && (
            <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-amber-700 dark:text-amber-400">
              النطاق كبير — ضيّق الفترة لعرض وتصدير كل القيود
            </span>
          )}
          <SelectField
            value={selectedAccountId}
            onChange={(e) => setSelectedAccountId(e.target.value)}
            options={accountOptions}
            placeholder="جميع الحسابات"
            className="w-64"
          />
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ExportCsvButton canExport={canExport && !truncated} onExport={() => exportToCsv(
            filtered.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, entryNumber: r.entryNumber, entryDate: r.entryDate.toISOString().slice(0, 10), description: r.description, sourceModule: r.sourceModule, sourceDocumentType: r.sourceDocumentType, debit: r.debit, credit: r.credit, balance: r.balance })),
            [{ key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'entryNumber', label: 'رقم القيد' }, { key: 'entryDate', label: 'التاريخ' }, { key: 'description', label: 'البيان' }, { key: 'sourceModule', label: 'المصدر' }, { key: 'sourceDocumentType', label: 'نوع المستند' }, { key: 'debit', label: 'مدين' }, { key: 'credit', label: 'دائن' }, { key: 'balance', label: 'الرصيد' }],
            'general-ledger',
            { reportName: 'دفتر الأستاذ العام' },
          )} />
        </div>
      </div>
      <BasisNote text="القيود المرحّلة (posted) فقط — تُستبعد المسودات والمعكوسة." />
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
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المستند</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">مدين</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">دائن</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 200).map((r, i) => {
                const sourceLink = resolveSourceDocument(
                  r.sourceModule as JournalSourceModule,
                  r.sourceDocumentType,
                  r.sourceDocumentId,
                );
                return (
                  <tr key={`${r.entryId}-${r.accountId}-${i}`} className="border-b hover:bg-muted/30">
                    <td className="px-3 py-2 font-mono text-xs">{r.accountCode}</td>
                    <td className="px-3 py-2">{r.accountName}</td>
                    <td className="px-3 py-2">
                      <button
                        onClick={() => navigate(`/accounting/journal-entries/${r.entryId}`)}
                        className="font-mono text-xs text-primary hover:underline"
                      >
                        {r.entryNumber}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{r.entryDate.toLocaleDateString('ar-EG')}</td>
                    <td className="px-3 py-2 text-xs">{r.description}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{sourceModuleLabel(r.sourceModule as JournalSourceModule)}</td>
                    <td className="px-3 py-2 text-xs">
                      {sourceLink ? (
                        <button
                          onClick={() => navigate(sourceLink.route)}
                          className="text-primary hover:underline"
                        >
                          {sourceLink.label}
                        </button>
                      ) : (
                        <span className="text-muted-foreground">{sourceDocumentTypeLabel(r.sourceDocumentType)}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-end font-mono">{r.debit ? r.debit.toLocaleString() : ''}</td>
                    <td className="px-3 py-2 text-end font-mono">{r.credit ? r.credit.toLocaleString() : ''}</td>
                    <td className="px-3 py-2 text-end font-mono font-medium">{r.balance.toLocaleString()}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > 200 && <p className="text-xs text-muted-foreground">عرض أول 200 من أصل {filtered.length} سطر. تصدير CSV للحصول على الكل.</p>}
    </div>
  );
}

export function TrialBalanceTab({ canExport }: { canExport: boolean }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const { data, isLoading } = useTrialBalance(from, to);

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">ميزان المراجعة ({data?.rows.length ?? 0} حساب)</h2>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            data.rows.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, accountType: r.accountType, totalDebit: r.totalDebit, totalCredit: r.totalCredit, balance: r.balance, balanceSide: r.balanceSide })),
            [{ key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'accountType', label: 'النوع' }, { key: 'totalDebit', label: 'المدين' }, { key: 'totalCredit', label: 'الدائن' }, { key: 'balance', label: 'الرصيد' }, { key: 'balanceSide', label: 'الجهة' }],
            'trial-balance',
            { reportName: 'ميزان المراجعة' },
          )} />
        </div>
      </div>
      <BasisNote text="القيود المرحّلة (posted) فقط — تُستبعد المسودات والمعكوسة." />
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

export function IncomeStatementTab({ canExport }: { canExport: boolean }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const { data, isLoading } = useIncomeStatement(from, to);

  if (isLoading) return <LoadingState />;

  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">قائمة الدخل</h2>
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
            { reportName: 'قائمة الدخل' },
          )} />
        </div>
      </div>
      <BasisNote text="القيود المرحّلة (posted) فقط — تُستبعد المسودات والمعكوسة." />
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

export function BalanceSheetTab({ canExport }: { canExport: boolean }) {
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading } = useBalanceSheet(asOfDate);

  if (isLoading) return <LoadingState />;

  // AccountingReportService.getBalanceSheet reports EVERY account as
  // `debit - credit`, so assets arrive with their natural (positive) debit
  // balance and liabilities/equity arrive negative. The assets side must keep
  // that sign -- accumulated depreciation is a contra-asset and is ADDED to
  // total non-current assets precisely because it is negative -- but a
  // credit-normal balance shown as a negative "total liabilities" is simply
  // wrong, and it was being rendered (and exported) that way: a balance sheet
  // that reads
  //   total assets 100,000 | total liabilities -40,000 | equity -60,000
  // is unreadable to an accountant and wrong in the CSV an auditor gets.
  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtCredit = (v: number) => Math.abs(v).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">الميزانية العمومية</h2>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            [
              ...data.currentAssets.map((l) => ({ section: 'الأصول المتداولة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.nonCurrentAssets.map((l) => ({ section: 'الأصول غير المتداولة', accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
              ...data.currentLiabilities.map((l) => ({ section: 'الخصوم المتداولة', accountCode: l.accountCode, accountName: l.accountName, amount: Math.abs(l.amount) })),
              ...data.nonCurrentLiabilities.map((l) => ({ section: 'الخصوم غير المتداولة', accountCode: l.accountCode, accountName: l.accountName, amount: Math.abs(l.amount) })),
              ...data.equity.map((l) => ({ section: 'حقوق الملكية', accountCode: l.accountCode, accountName: l.accountName, amount: Math.abs(l.amount) })),
              { section: 'حقوق الملكية', accountCode: '', accountName: 'أرباح الفترة الحالية', amount: Math.abs(data.currentPeriodEarnings) },
            ],
            [{ key: 'section', label: 'القسم' }, { key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'amount', label: 'المبلغ' }],
            'balance-sheet',
            { reportName: 'الميزانية العمومية' },
          )} />
        </div>
      </div>
      <BasisNote text="القيود المرحّلة (posted) فقط حتى التاريخ المحدد — تُستبعد المسودات والمعكوسة." />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border bg-card p-4">
          <h3 className="mb-3 font-semibold">الأصول</h3>
          <ReportSection title="الأصول المتداولة" lines={data?.currentAssets ?? []} total={data?.totalCurrentAssets} totalLabel="إجمالي الأصول المتداولة" fmt={fmt} />
          <ReportSection title="الأصول غير المتداولة" lines={data?.nonCurrentAssets ?? []} total={data?.totalNonCurrentAssets} totalLabel="إجمالي الأصول غير المتداولة" fmt={fmt} />
          <div className="mt-3 flex items-center justify-between border-t-2 pt-2 text-lg font-bold">
            <span>إجمالي الأصول</span>
            <span className="font-mono">{fmt(data?.totalAssets ?? 0)}</span>
          </div>
        </div>
        <div className="space-y-4">
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 font-semibold">الخصوم</h3>
            <ReportSection title="الخصوم المتداولة" lines={data?.currentLiabilities ?? []} total={data?.totalCurrentLiabilities} totalLabel="إجمالي المتداولة" fmt={fmtCredit} />
            <ReportSection title="الخصوم غير المتداولة" lines={data?.nonCurrentLiabilities ?? []} total={data?.totalNonCurrentLiabilities} totalLabel="إجمالي غير المتداولة" fmt={fmtCredit} />
            <div className="mt-3 flex items-center justify-between border-t-2 pt-2 text-sm font-bold">
              <span>إجمالي الخصوم</span>
              <span className="font-mono">{fmtCredit(data?.totalLiabilities ?? 0)}</span>
            </div>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <ReportSection title="حقوق الملكية" lines={data?.equity ?? []} total={data?.totalEquity} totalLabel="إجمالي حقوق الملكية" fmt={fmtCredit} />
            {/* Current-period earnings: profit that has NOT yet been transferred
                to retained earnings. FiscalPeriodService.closePeriod posts the
                `period_closing` entry that does that transfer, so until a period
                is closed this amount lives here and nowhere else -- which is
                what makes the statement balance. Presented credit-normal, like
                the rest of the equity side. */}
            <div className="mt-3 flex items-center justify-between border-t pt-2 text-sm">
              <span>أرباح الفترة الحالية (أرباح محققة لم تُرحّل)</span>
              <span className="font-mono">{fmtCredit(data?.currentPeriodEarnings ?? 0)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-sm font-bold">
              <span>إجمالي الخصوم وحقوق الملكية</span>
              <span className="font-mono">
                {fmtCredit((data?.totalLiabilities ?? 0) + (data?.totalEquity ?? 0) + (data?.currentPeriodEarnings ?? 0))}
              </span>
            </div>
            {Math.abs(data?.imbalance ?? 0) > 0.005 && (
              <p className="mt-2 text-xs text-destructive">
                فرق غير مفسّر: {fmtCredit(data?.imbalance ?? 0)} — راجع قيودًا تشير إلى حسابات خارج شجرة الحسابات.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function CashFlowTab({ canExport }: { canExport: boolean }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const { data, isLoading } = useCashFlow(from, to);

  if (isLoading) return <LoadingState />;

  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">قائمة التدفقات النقدية</h2>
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
            { reportName: 'قائمة التدفقات النقدية' },
          )} />
        </div>
      </div>
      <BasisNote text="القيود المرحّلة (posted) فقط — تُستبعد المسودات والمعكوسة." />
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

const AGING_BUCKET_LABEL: Record<string, string> = {
  current: 'Current',
  days1_30: '1-30 يوم',
  days31_60: '31-60 يوم',
  days61_90: '61-90 يوم',
  days90_plus: '+90 يوم',
};

/** Invoice-level rows shown under one expanded aging counterparty (G05). */
interface AgingDetailInvoice {
  invoiceId: string;
  invoiceNumber: string;
  dueDate: Date;
  daysOverdue: number;
  balance: number;
  currency: string;
  bucket: string;
}

function AgingInvoiceDetailTable({ rows, listPath }: { rows: AgingDetailInvoice[]; listPath: string }) {
  const navigate = useNavigate();
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="border-b text-muted-foreground">
          <th className="px-3 py-1.5 text-start font-medium">الفاتورة</th>
          <th className="px-3 py-1.5 text-start font-medium">الاستحقاق</th>
          <th className="px-3 py-1.5 text-end font-medium">أيام التأخير</th>
          <th className="px-3 py-1.5 text-start font-medium">الشريحة</th>
          <th className="px-3 py-1.5 text-end font-medium">الرصيد</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((inv) => (
          <tr key={inv.invoiceId} className="border-b last:border-0 hover:bg-muted/30">
            <td className="px-3 py-1.5 font-mono">
              <button onClick={() => navigate(listPath)} className="text-primary hover:underline" title="فتح قائمة الفواتير">
                {inv.invoiceNumber}
              </button>
            </td>
            <td className="px-3 py-1.5">{inv.dueDate.toLocaleDateString()}</td>
            <td className="px-3 py-1.5 text-end font-mono">{inv.daysOverdue <= 0 ? '—' : inv.daysOverdue}</td>
            <td className="px-3 py-1.5">{AGING_BUCKET_LABEL[inv.bucket] ?? inv.bucket}</td>
            <td className="px-3 py-1.5 text-end font-mono">{inv.balance.toLocaleString()} {inv.currency}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ArAgingTab({ canExport }: { canExport: boolean }) {
  const navigate = useNavigate();
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading } = useArAging(asOfDate);
  const { data: detail } = useArAgingDetail(asOfDate);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const detailByCustomer = useMemo(() => {
    const map = new Map<string, ArAgingDetailRow[]>();
    for (const row of detail ?? []) {
      const list = map.get(row.customerId) ?? [];
      list.push(row);
      map.set(row.customerId, list);
    }
    return map;
  }, [detail]);

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">أعمار الذمم المدينة ({data?.length ?? 0} عميل)</h2>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            data.map((r) => ({ counterpartyName: r.counterpartyName, current: r.current, days1_30: r.days1_30, days31_60: r.days31_60, days61_90: r.days61_90, days90_plus: r.days90_plus, total: r.total })),
            [{ key: 'counterpartyName', label: 'العميل' }, { key: 'current', label: 'Current' }, { key: 'days1_30', label: '1-30 يوم' }, { key: 'days31_60', label: '31-60 يوم' }, { key: 'days61_90', label: '61-90 يوم' }, { key: 'days90_plus', label: 'أكثر من 90' }, { key: 'total', label: 'الإجمالي' }],
            'ar-aging',
            { reportName: 'أعمار الذمم المدينة' },
          )} />
        </div>
      </div>
      <BasisNote text="فواتير العملاء المرحّلة غير المسددة بالكامل (posted / partially_paid) برصيد مستحق — المجاميع لكل عميل، والتفصيل على مستوى الفاتورة أسفل كل عميل (زر التفصيل)." />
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
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الفواتير</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => {
                const invoices = detailByCustomer.get(r.counterpartyId) ?? [];
                const isOpen = expandedId === r.counterpartyId;
                return (
                  <Fragment key={r.counterpartyId}>
                    <tr className="border-b hover:bg-muted/30">
                      <td className="px-3 py-2">{r.counterpartyName}</td>
                      <td className="px-3 py-2 text-end font-mono">{r.current.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono">{r.days1_30.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono">{r.days31_60.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono">{r.days61_90.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono text-red-600">{r.days90_plus.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono font-semibold">{r.total.toLocaleString()}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          {invoices.length > 0 && (
                            <button onClick={() => setExpandedId(isOpen ? null : r.counterpartyId)} aria-expanded={isOpen} className="text-xs text-primary hover:underline">
                              {isOpen ? 'إخفاء التفصيل' : `التفصيل (${invoices.length})`}
                            </button>
                          )}
                          <button onClick={() => navigate('/accounting/customer-invoices')} className="text-xs text-primary hover:underline">
                            عرض الفواتير
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b bg-muted/20">
                        <td colSpan={8} className="px-6 py-2">
                          <AgingInvoiceDetailTable rows={invoices} listPath="/accounting/customer-invoices" />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td className="px-3 py-2">الإجمالي</td>
                {(['current', 'days1_30', 'days31_60', 'days61_90', 'days90_plus', 'total'] as const).map((k) => (
                  <td key={k} className="px-3 py-2 text-end font-mono">{(data ?? []).reduce((s, r) => s + r[k], 0).toLocaleString()}</td>
                ))}
                <td className="px-3 py-2" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

export function ApAgingTab({ canExport }: { canExport: boolean }) {
  const navigate = useNavigate();
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading } = useApAging(asOfDate);
  const { data: detail } = useApAgingDetail(asOfDate);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const detailBySupplier = useMemo(() => {
    const map = new Map<string, ApAgingDetailRow[]>();
    for (const row of detail ?? []) {
      const list = map.get(row.supplierId) ?? [];
      list.push(row);
      map.set(row.supplierId, list);
    }
    return map;
  }, [detail]);

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">أعمار الذمم الدائنة ({data?.length ?? 0} مورد)</h2>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            data.map((r) => ({ counterpartyName: r.counterpartyName, current: r.current, days1_30: r.days1_30, days31_60: r.days31_60, days61_90: r.days61_90, days90_plus: r.days90_plus, total: r.total })),
            [{ key: 'counterpartyName', label: 'المورد' }, { key: 'current', label: 'Current' }, { key: 'days1_30', label: '1-30 يوم' }, { key: 'days31_60', label: '31-60 يوم' }, { key: 'days61_90', label: '61-90 يوم' }, { key: 'days90_plus', label: 'أكثر من 90' }, { key: 'total', label: 'الإجمالي' }],
            'ap-aging',
            { reportName: 'أعمار الذمم الدائنة' },
          )} />
        </div>
      </div>
      <BasisNote text="فواتير الموردين المرحّلة غير المسددة بالكامل (posted / partially_paid) برصيد مستحق — المجاميع لكل مورد، والتفصيل على مستوى الفاتورة أسفل كل مورد (زر التفصيل)." />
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
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الفواتير</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => {
                const invoices = detailBySupplier.get(r.counterpartyId) ?? [];
                const isOpen = expandedId === r.counterpartyId;
                return (
                  <Fragment key={r.counterpartyId}>
                    <tr className="border-b hover:bg-muted/30">
                      <td className="px-3 py-2">{r.counterpartyName}</td>
                      <td className="px-3 py-2 text-end font-mono">{r.current.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono">{r.days1_30.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono">{r.days31_60.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono">{r.days61_90.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono text-red-600">{r.days90_plus.toLocaleString()}</td>
                      <td className="px-3 py-2 text-end font-mono font-semibold">{r.total.toLocaleString()}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          {invoices.length > 0 && (
                            <button onClick={() => setExpandedId(isOpen ? null : r.counterpartyId)} aria-expanded={isOpen} className="text-xs text-primary hover:underline">
                              {isOpen ? 'إخفاء التفصيل' : `التفصيل (${invoices.length})`}
                            </button>
                          )}
                          <button onClick={() => navigate('/accounting/supplier-invoices')} className="text-xs text-primary hover:underline">
                            عرض الفواتير
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b bg-muted/20">
                        <td colSpan={8} className="px-6 py-2">
                          <AgingInvoiceDetailTable rows={invoices} listPath="/accounting/supplier-invoices" />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td className="px-3 py-2">الإجمالي</td>
                {(['current', 'days1_30', 'days31_60', 'days61_90', 'days90_plus', 'total'] as const).map((k) => (
                  <td key={k} className="px-3 py-2 text-end font-mono">{(data ?? []).reduce((s, r) => s + r[k], 0).toLocaleString()}</td>
                ))}
                <td className="px-3 py-2" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

export function InventoryValuationTab({ canExport }: { canExport: boolean }) {
  const { data, isLoading } = useInventoryValuation();

  if (isLoading) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">تقييم المخزون ({data?.length ?? 0} حساب)</h2>
        <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
          data.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, totalValue: r.totalValue })),
          [{ key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'totalValue', label: 'القيمة' }],
          'inventory-valuation',
          { reportName: 'تقييم المخزون' },
        )} />
      </div>
      <BasisNote text="القيود المرحّلة (posted) فقط على حسابات المخزون — تُستبعد المسودات والمعكوسة." />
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

export function VatSummaryTab({ canExport }: { canExport: boolean }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const { data, isLoading } = useVatSummary(from, to);

  if (isLoading) return <LoadingState />;

  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">ملخص ضريبة القيمة المضافة</h2>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            [
              { item: 'ضريبة المخرجات (مبيعات)', invoices: data.outputInvoices, amount: data.outputVat },
              { item: 'ضريبة المدخلات (مشتريات)', invoices: data.inputInvoices, amount: data.inputVat },
              { item: 'صافي الضريبة المستحقة', invoices: '', amount: data.netVat },
            ],
            [{ key: 'item', label: 'البند' }, { key: 'invoices', label: 'عدد الفواتير' }, { key: 'amount', label: 'المبلغ' }],
            'vat-summary',
            { reportName: 'ملخص ضريبة القيمة المضافة' },
          )} />
        </div>
      </div>
      <div className="rounded-lg border bg-card p-4">
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b pb-2">
            <span>ضريبة المخرجات — فواتير العملاء ({data?.outputInvoices ?? 0})</span>
            <span className="font-mono font-semibold">{fmt(data?.outputVat ?? 0)}</span>
          </div>
          <div className="flex items-center justify-between border-b pb-2">
            <span>ضريبة المدخلات — فواتير الموردين ({data?.inputInvoices ?? 0})</span>
            <span className="font-mono font-semibold">{fmt(data?.inputVat ?? 0)}</span>
          </div>
          <div className="flex items-center justify-between pt-1 text-lg">
            <span className="font-bold">صافي الضريبة المستحقة</span>
            <span className={`font-mono font-bold ${(data?.netVat ?? 0) >= 0 ? 'text-red-600' : 'text-green-700 dark:text-green-400'}`}>{fmt(data?.netVat ?? 0)}</span>
          </div>
          <p className="text-xs text-muted-foreground">تُحتسب من إجمالي الضريبة على الفواتير المرحلة (غير الملغية/المسودة) ضمن الفترة. الموجب = مستحق الدفع.</p>
        </div>
      </div>
    </div>
  );
}

export function DunningTab({ canExport }: { canExport: boolean }) {
  const navigate = useNavigate();
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading } = useDunning(asOfDate);
  const recordNotice = useRecordDunningNotice();
  const [noticeTarget, setNoticeTarget] = useState<string | null>(null);
  const [channel, setChannel] = useState<DunningChannel>('email');
  const [noticeNotes, setNoticeNotes] = useState('');
  const [noticeError, setNoticeError] = useState('');
  // Escape-to-dismiss for the hand-rolled "تسجيل إشعار تحصيل" overlay, which
  // had no Escape, no backdrop click and no close button. Declared before the
  // `isLoading` early return to satisfy the rules of hooks.
  const closeNotice = useCallback(() => setNoticeTarget(null), []);
  useDialogDismiss(!!noticeTarget, closeNotice);

  if (isLoading) return <LoadingState />;

  const levelLabel: Record<number, string> = { 1: 'تذكير أول', 2: 'تذكير ثانٍ', 3: 'تصعيد' };
  const noticeRow = (data ?? []).find((r) => r.invoiceId === noticeTarget);

  const handleRecordNotice = async () => {
    if (!noticeTarget) return;
    const row = (data ?? []).find((r) => r.invoiceId === noticeTarget);
    if (!row) return;
    try {
      await recordNotice.mutateAsync({ invoiceId: row.invoiceId, channel, notes: noticeNotes || undefined });
      setNoticeTarget(null);
      setNoticeNotes('');
      setNoticeError('');
    } catch (e) {
      setNoticeError(e instanceof Error ? e.message : 'فشل تسجيل الإشعار');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">المتابعة التحصيلية ({data?.length ?? 0} فاتورة متأخرة)</h2>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            data.map((r) => ({ invoiceNumber: r.invoiceNumber, customerName: r.customerName, daysOverdue: r.daysOverdue, balance: r.balance, currency: r.currency, level: r.level })),
            [{ key: 'invoiceNumber', label: 'الفاتورة' }, { key: 'customerName', label: 'العميل' }, { key: 'daysOverdue', label: 'أيام التأخير' }, { key: 'balance', label: 'الرصيد' }, { key: 'currency', label: 'العملة' }, { key: 'level', label: 'المستوى' }],
            'dunning',
            { reportName: 'تقرير المطالبة بالديون' },
          )} />
        </div>
      </div>
      <BasisNote text="فواتير العملاء المرحّلة المتأخرة (posted / partially_paid) برصيد مستحق — المستوى 1 (1–30 يوم)، 2 (31–60)، 3 (61+)." />
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">لا توجد فواتير متأخرة — التحصيل سليم</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الفاتورة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">العميل</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">أيام التأخير</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الرصيد</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المستوى</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">إشعارات</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">إجراء</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => (
                <tr key={r.invoiceId} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs">
                    <button onClick={() => navigate('/accounting/customer-invoices')} className="text-primary hover:underline" title="فتح قائمة فواتير العملاء">
                      {r.invoiceNumber}
                    </button>
                  </td>
                  <td className="px-3 py-2">{r.customerName}</td>
                  <td className={`px-3 py-2 text-end font-mono ${r.level >= 3 ? 'text-red-600 font-semibold' : ''}`}>{r.daysOverdue}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.balance.toLocaleString()} {r.currency}</td>
                  <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 text-[11px] ${r.level >= 3 ? 'bg-red-100 text-red-800' : r.level === 2 ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>{levelLabel[r.level]}</span></td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{r.noticesSent > 0 ? `${r.noticesSent} (آخر: ${r.lastNoticeAt?.toLocaleDateString() ?? '—'})` : '—'}</td>
                  <td className="px-3 py-2">
                    <button onClick={() => { setNoticeTarget(r.invoiceId); setNoticeError(''); }} className="text-xs text-blue-600 hover:underline">
                      تسجيل إشعار
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {noticeTarget && (
        // Backdrop split out so it can be a click-to-dismiss sibling; this
        // overlay previously had no Escape, no backdrop click and no X.
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/50" aria-hidden="true" onClick={() => setNoticeTarget(null)} />
          <div role="dialog" aria-modal="true" className="relative z-50 w-full max-w-md rounded-lg bg-background p-6">
            <h3 className="mb-1 text-lg font-semibold">تسجيل إشعار تحصيل</h3>
            {noticeRow && (
              <p className="mb-2 rounded-md border bg-muted/50 px-3 py-2 text-sm">
                الفاتورة <span className="font-mono">{noticeRow.invoiceNumber}</span> — {noticeRow.customerName} — الرصيد {noticeRow.balance.toLocaleString()} {noticeRow.currency} — متأخرة {noticeRow.daysOverdue} يوم
              </p>
            )}
            <p className="mb-4 text-sm text-muted-foreground">توثيق إرسال تذكير للعميل — يُحتسب ضمن تاريخ المتابعة.</p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">القناة</label>
                <select value={channel} onChange={(e) => setChannel(e.target.value as DunningChannel)} className="w-full rounded-md border bg-background px-3 py-1.5 text-sm">
                  <option value="email">بريد إلكتروني</option>
                  <option value="letter">خطاب</option>
                  <option value="call">اتصال</option>
                  <option value="visit">زيارة</option>
                  <option value="other">أخرى</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">ملاحظات</label>
                <textarea value={noticeNotes} onChange={(e) => setNoticeNotes(e.target.value)} rows={2} className="w-full rounded-md border bg-background px-3 py-1.5 text-sm" />
              </div>
              {noticeError && <p className="text-sm text-destructive">{noticeError}</p>}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setNoticeTarget(null)} className="rounded-md border px-4 py-2 text-sm">إلغاء</button>
              <button onClick={handleRecordNotice} disabled={recordNotice.isPending} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">تسجيل</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function FxExposureTab({ canExport }: { canExport: boolean }) {
  const navigate = useNavigate();
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading } = useFxExposure(asOfDate);
  const revalue = useFxRevaluation();
  const [confirming, setConfirming] = useState(false);
  const [revalueError, setRevalueError] = useState('');
  const [revalueDone, setRevalueDone] = useState('');
  // Escape-to-dismiss for the hand-rolled "ترحيل إعادة التقييم" confirmation,
  // which had no Escape, no backdrop click and no close button.
  const closeConfirming = useCallback(() => setConfirming(false), []);
  useDialogDismiss(confirming, closeConfirming);

  if (isLoading) return <LoadingState />;

  const handleRevalue = async () => {
    try {
      const run = await revalue.mutateAsync(asOfDate);
      setRevalueDone(`تم ترحيل إعادة التقييم ${run.runNumber} — صافي غير محقق ${run.netUnrealized.toLocaleString()}.`);
      setConfirming(false);
      setRevalueError('');
    } catch (e) {
      setRevalueError(e instanceof Error ? e.message : 'فشل الترحيل');
    }
  };

  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const totalUnrealized = (data ?? []).reduce((s, r) => s + (r.unrealized ?? 0), 0);
  const valuedCount = (data ?? []).filter((r) => r.unrealized != null && Math.abs(r.unrealized) > 0.005).length;
  const skippedCount = (data ?? []).filter((r) => r.unrealized == null).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">التعرض للعملات ({data?.length ?? 0} فاتورة أجنبية)</h2>
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={() => { setConfirming(true); setRevalueError(''); setRevalueDone(''); }} className="rounded-md border px-3 py-1.5 text-sm hover:bg-accent">
            ترحيل إعادة التقييم
          </button>
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ExportCsvButton canExport={canExport} onExport={() => data && exportToCsv(
            data.map((r) => ({ kind: r.kind, invoiceNumber: r.invoiceNumber, counterpartyName: r.counterpartyName, currency: r.currency, foreignBalance: r.foreignBalance, bookedRate: r.bookedRate, currentRate: r.currentRate ?? '', bookedBase: r.bookedBase, currentBase: r.currentBase ?? '', unrealized: r.unrealized ?? '' })),
            [{ key: 'kind', label: 'النوع' }, { key: 'invoiceNumber', label: 'الفاتورة' }, { key: 'counterpartyName', label: 'الطرف' }, { key: 'currency', label: 'العملة' }, { key: 'foreignBalance', label: 'الرصيد الأجنبي' }, { key: 'bookedRate', label: 'السعر المحجوز' }, { key: 'currentRate', label: 'السعر الحالي' }, { key: 'bookedBase', label: 'الأساس المحجوز' }, { key: 'currentBase', label: 'الأساس الحالي' }, { key: 'unrealized', label: 'غير المحقق' }],
            'fx-exposure',
            { reportName: 'تقرير التعرض للعملات' },
          )} />
        </div>
      </div>
      <BasisNote text="الفواتير المفتوحة بعملة أجنبية برصيد مستحق (عملاء: posted / partially_paid / paid — موردون: matched / posted / partially_paid / paid) — تُستبعد المسودات والملغية والعملة المحلية." />
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">لا يوجد رصيد مفتوح بعملات أجنبية</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">النوع</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الفاتورة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الطرف</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الرصيد الأجنبي</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">المحجوز</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الحالي</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">غير المحقق</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => (
                <tr key={`${r.kind}-${r.invoiceId}`} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 text-xs">{r.kind === 'AR' ? 'مدينة' : 'دائنة'}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    <button onClick={() => navigate(r.kind === 'AR' ? '/accounting/customer-invoices' : '/accounting/supplier-invoices')} className="text-primary hover:underline" title="فتح قائمة الفواتير">
                      {r.invoiceNumber}
                    </button>
                  </td>
                  <td className="px-3 py-2">{r.counterpartyName}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.foreignBalance.toLocaleString()} {r.currency}</td>
                  <td className="px-3 py-2 text-end font-mono">{fmt(r.bookedBase)}</td>
                  <td className="px-3 py-2 text-end font-mono">{r.currentBase == null ? '—' : fmt(r.currentBase)}</td>
                  <td className={`px-3 py-2 text-end font-mono font-medium ${r.unrealized == null ? '' : r.unrealized >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>
                    {r.unrealized == null ? 'لا سعر' : fmt(r.unrealized)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td colSpan={6} className="px-3 py-2">إجمالي غير المحقق (تقريبي)</td>
                <td className="px-3 py-2 text-end font-mono">{fmt(totalUnrealized)}</td>
              </tr>
            </tfoot>
          </table>
          <p className="px-3 py-2 text-[11px] text-muted-foreground">الموجب على المدينة = ربح غير محقق، وعلى الدائنة = خسارة غير محققة. زر الترحيل ينشئ قيداً إجمالياً واحداً وسجل تشغيل.</p>
        </div>
      )}
      {revalueDone && <p className="text-sm text-emerald-700">{revalueDone}</p>}
      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/50" aria-hidden="true" onClick={() => setConfirming(false)} />
          <div role="dialog" aria-modal="true" className="relative z-50 w-full max-w-md rounded-lg bg-background p-6">
            <h3 className="mb-1 text-lg font-semibold">ترحيل إعادة التقييم</h3>
            <p className="mb-2 text-sm text-muted-foreground">سيتم إنشاء قيد إجمالي واحد بالأرباح/الخسائر غير المحققة بتاريخ التقرير. الفواتير نفسها لا تتغير (غير محقق).</p>
            <div className="mb-4 rounded-md border bg-muted/50 px-3 py-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">صافي غير المحقق</span>
                <span className="font-mono font-semibold">{fmt(totalUnrealized)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">الفواتير الداخلة</span>
                <span className="font-mono">{valuedCount} من أصل {(data ?? []).length}{skippedCount > 0 ? ` (بلا سعر: ${skippedCount} تُستبعد)` : ''}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">بتاريخ</span>
                <span className="font-mono">{asOfDate.toLocaleDateString('ar-EG')}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">الحسابات المستهدفة: الذمم المدينة/الدائنة مقابل حساب فروق العملة من الإعدادات.</p>
            </div>
            {revalueError && <p className="mb-2 text-sm text-destructive">{revalueError}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirming(false)} className="rounded-md border px-4 py-2 text-sm">إلغاء</button>
              <button onClick={handleRevalue} disabled={revalue.isPending} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">تأكيد الترحيل</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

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

export function AccountingReportsTab({ canExport }: { canExport: boolean }) {
  const [subTab, setSubTab] = useState<AccountingSubTab>('general-ledger');
  const ActiveTab = TAB_COMPONENTS[subTab];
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
      <ActiveTab canExport={canExport} />
    </div>
  );
}
