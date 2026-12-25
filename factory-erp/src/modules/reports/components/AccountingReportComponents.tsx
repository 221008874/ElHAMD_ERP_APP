import { useState, useMemo, Fragment } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toGovernedReportData } from '../services/reportExport';
import { PeriodPresetBar, SummaryTile } from './ReportWidgets';
import { previousPeriod } from '../services/reportPeriod';
import { summarizeAging, summarizeLedger } from '../services/reportAggregates';
import { ReportExportButton } from '../../../components/feedback/ReportExportButton';
import { resolveSourceDocument, sourceModuleLabel, sourceDocumentTypeLabel } from '../../../lib/sourceDocumentResolver';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { FormDialog } from '../../../components/feedback/FormDialog';
import type { JournalSourceModule } from '../../../types/firebase/journal_entries';
import { accountOption } from '../../../lib/selectLabels';
import { useAuthStore } from '../../../stores/authStore';
import { SelectField } from '../../../components/forms/SelectField';
import { useGeneralLedger, useTrialBalance, useIncomeStatement, useBalanceSheet, useCashFlow, useArAging, useApAging, useArAgingDetail, useApAgingDetail, useInventoryValuation, useVatSummary, useDunning, useFxExposure, useRecordDunningNotice, useFxRevaluation } from '../hooks/useAccountingReports';
import type { ArAgingDetailRow } from '../../../types/firebase/customer_invoices';
import type { ApAgingDetailRow } from '../../../types/firebase/supplier_invoices';
import type { DunningChannel } from '../../../types/firebase/dunning_notices';
import { ACCOUNTING_SUB_TABS, today, startOfYear, toInputDate } from './accountingReportConstants';
import type { AccountingSubTab } from './accountingReportConstants';
// ONE numeral system for the whole module (decision 5 / C15). Every money
// figure here used to mix `v.toLocaleString()` (Latin digits, in the GL/aging
// tables) with `v.toLocaleString('ar-EG', …)` (Arabic-Indic, in the
// statements), so the same 1,234.50 read as two different strings depending on
// which tab you were on. `fmtCurrency` / `fmtNum` / `toLocaleDateString` all
// pin 'ar-EG' explicitly, and `src/lib/arLocale.ts` is the single place that
// locale is decided — this file adds no formatter of its own.
import { fmtCurrency, fmtNum, toLocaleDateString } from '../../../lib/arLocale';
import { accountTypeLabels, accountTypeOptions } from '../../accounting/schemas/accountSchema';
import { toUserMessage } from '../../../lib/errorMessages';
// The footnotes below name statuses in prose. They used to spell them out in
// English ("القيود المرحّلة (posted) فقط"), which put an English token in the
// middle of an Arabic sentence AND let the wording drift from the StatusBadge.
// `statusLabelAr` is the same map the badge uses, so the two cannot disagree.
import { statusLabelAr } from '../../../components/data-display/statusLabelsAr';

/** Same Arabic vocabulary the account form uses, re-keyed as a plain string map
 *  because the report rows carry `accountType` as a widened `string`. */
const ACCOUNT_TYPE_LABEL: Record<string, string> = accountTypeLabels;

/** Money column classes — decision 4. `tabular-nums` aligns the decimal point
 *  down a statement column; `whitespace-nowrap` stops a wide amount from
 *  wrapping mid-number (the global `overflow-wrap: break-word` used to do
 *  exactly that at 320px). */
const MONEY_CELL = 'font-mono tabular-nums whitespace-nowrap text-end';
/** Debit/credit side, spelled out. */
const BALANCE_SIDE_AR: Record<string, string> = { debit: 'مدين', credit: 'دائن' };

export function DateRangePicker({ from, to, onChange }: { from: Date; to: Date; onChange: (f: Date, t: Date) => void }) {
  const parse = (s: string) => (s ? new Date(`${s}T00:00:00`) : today());
  return (
    /* `flex-wrap` + `w-full sm:w-auto` on every control (B43): this row is
       label + two date inputs + a shortcut button, ~330px of content. The
       toolbar column is 272px at 320px and narrower still beside a filter
       select, so the two inputs — which have no intrinsic width — shrank to
       an unusable sliver. Wrapping lets each control take a full line below
       `sm` and the row stay on one line from 640px up. */
    <div className="flex flex-wrap items-center gap-2 gap-x-3 text-sm">
      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">من</span>
      <input type="date" value={toInputDate(from)} onChange={(e) => onChange(parse(e.target.value), to)}
        className="w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-2 py-1 sm:w-auto" />
      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">إلي</span>
      <input type="date" value={toInputDate(to)} onChange={(e) => onChange(from, parse(e.target.value))}
        className="w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-2 py-1 sm:w-auto" />
      <button onClick={() => onChange(startOfYear(), today())} className="w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-2 py-1 text-xs hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high sm:w-auto">هذا العام</button>
    </div>
  );
}

export function AsOfDatePicker({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  const parse = (s: string) => (s ? new Date(`${s}T00:00:00`) : today());
  return (
    <div className="flex flex-wrap items-center gap-2 gap-x-3 text-sm">
      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">حتي</span>
      <input type="date" value={toInputDate(value)} onChange={(e) => onChange(parse(e.target.value))}
        className="w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-2 py-1 sm:w-auto" />
      <button onClick={() => onChange(today())} className="w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-2 py-1 text-xs hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high sm:w-auto">اليوم</button>
    </div>
  );
}

// The shared format picker is re-exported so the 11 call sites in this file
// (and ReportsPage) keep their import and their Arabic copy, while offering
// Excel / PDF / CSV / print instead of CSV only.
export { ReportExportButton };

export function BasisNote({ text }: { text: string }) {
  return <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">أساس الاحتساب: {text}</p>;
}

/**
 * A failed report query is NOT an empty report.
 *
 * Every tab used to destructure only `{ data, isLoading }`, so a permission
 * denial, a missing index or a network failure rendered the same
 * "لا توجد بيانات في هذا النطاق" as a genuinely empty period - the accountant
 * cannot tell "nothing happened" from "we could not read it". This surfaces the
 * real message with a retry that re-runs the same query.
 */
function ReportError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 rounded-warm-md border border-light-error/40 bg-light-error-container p-4 text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
    >
      <p className="text-sm">{toUserMessage(error, { fallback: 'تعذّر تحميل التقرير.' })}</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-warm border border-current px-3 py-1 text-xs hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
      >
        إعادة المحاولة
      </button>
    </div>
  );
}

/**
 * One report line: `1110 · اسم الحساب` on the start side, the amount pinned to
 * the end side.
 *
 * Three defects were fixed together here, and they are the same defect at
 * three levels:
 *  - the line was `flex items-center justify-between` with an unconstrained
 *    label and an unconstrained amount, so a long account name plus a 9-digit
 *    figure made the AMOUNT wrap mid-number and the two spans touch (B/C3);
 *  - `{code} - {name}` in one text node: the code is an LTR digit run, the ASCII
 *    hyphen-minus is bidi class ES and is therefore absorbed INTO that digit
 *    run (UBA rule W7), so the whole "1110 - " fragment is laid out as one LTR
 *    block and the Arabic name lands on the wrong side of it. Isolating the
 *    code in its own `dir="ltr"` isolate and separating it with an EN DASH
 *    (bidi class ON, not ES) keeps the code atomic and the separator neutral;
 *  - the same three classes are needed on the TOTAL row, which is the number an
 *    accountant reads first (C5).
 */
function ReportLine({ label, title, amount, className }: { label: React.ReactNode; title: string; amount: string; className?: string }) {
  return (
    <div className={`flex items-center justify-between gap-3 text-sm ${className ?? ''}`}>
      <span className="min-w-0 flex-1 truncate text-light-on-surface-variant dark:text-dark-on-surface-variant" title={title}>{label}</span>
      <span className={`shrink-0 ${MONEY_CELL}`}>{amount}</span>
    </div>
  );
}

/** `1110 – اسم الحساب`, with the code isolated. */
function accountLineLabel(code: string, name: string) {
  return (
    <>
      <bdi dir="ltr" className="font-mono">{code}</bdi>
      {' – '}
      {name}
    </>
  );
}

export interface StatementLine {
  accountId?: string;
  accountCode: string;
  accountName: string;
  amount: number;
}

interface MergedStatementLine extends StatementLine {
  /** Amount in the comparison period, or null when the account had none. */
  prior: number | null;
}

/**
 * Union of two periods' statement lines by account code.
 *
 * The union (rather than joining onto the current lines) keeps an account that
 * only moved in the comparison period visible with a current amount of zero,
 * so a comparison never silently drops a line that explains a delta.
 */
function mergeStatementLines(
  lines: readonly StatementLine[],
  priorLines: readonly StatementLine[],
): MergedStatementLine[] {
  const byCode = new Map<string, MergedStatementLine>();
  for (const line of lines) byCode.set(line.accountCode, { ...line, prior: null });
  for (const line of priorLines) {
    const existing = byCode.get(line.accountCode);
    if (existing) existing.prior = line.amount;
    else byCode.set(line.accountCode, { ...line, amount: 0, prior: line.amount });
  }
  return [...byCode.values()];
}

/** The signed difference, with the sign INSIDE the same isolate as the digits. */
function StatementDelta({ current, prior, fmt }: { current: number; prior: number | null; fmt: (v: number) => string }) {
  if (prior === null) {
    return <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
  }
  const delta = Math.round((current - prior) * 100) / 100;
  return (
    <bdi dir="ltr" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
      {delta === 0 ? '' : delta > 0 ? '+' : '-'}
      {fmt(Math.abs(delta))}
    </bdi>
  );
}

/** Money column width shared by the comparison header, rows and totals. */
const COMPARE_CELL = 'w-[4.75rem] shrink-0 sm:w-28';

export function ReportSection({
  title,
  lines,
  total,
  totalLabel,
  fmt,
  priorLines,
  priorTotal,
  onAccountClick,
}: {
  title: string;
  lines: StatementLine[];
  total?: number;
  totalLabel: string;
  fmt: (v: number) => string;
  /** Enables the two-period layout; omit for the plain single-column section. */
  priorLines?: StatementLine[];
  priorTotal?: number;
  /** Drill-down: makes every line with an account id open in the ledger. */
  onAccountClick?: (accountId: string) => void;
}) {
  const comparison = priorLines !== undefined;
  const merged = comparison ? mergeStatementLines(lines ?? [], priorLines) : [];
  if ((!lines || lines.length === 0) && (!comparison || merged.length === 0)) return null;

  /** The `1110 – name` label, as a drill-down button when the tab can navigate. */
  const labelFor = (line: StatementLine) => {
    const text = accountLineLabel(line.accountCode, line.accountName);
    if (!onAccountClick || !line.accountId) return text;
    const accountId = line.accountId;
    return (
      <button
        type="button"
        onClick={() => onAccountClick(accountId)}
        title="عرض حركة الحساب في دفتر الأستاذ"
        className="text-start hover:underline"
      >
        {text}
      </button>
    );
  };

  return (
    <div>
      <h3 className="mb-2 font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">{title}</h3>
      <div className="space-y-1">
        {comparison
          ? merged.map((l) => (
              <div key={l.accountCode} className="flex flex-col gap-0.5 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span className="min-w-0 flex-1 truncate text-light-on-surface-variant dark:text-dark-on-surface-variant" title={`${l.accountCode} – ${l.accountName}`}>
                  {labelFor(l)}
                </span>
                <span className="flex shrink-0 items-center gap-3 text-xs sm:text-sm">
                  <span className={`${COMPARE_CELL} font-mono tabular-nums whitespace-nowrap text-end`}>{fmt(l.amount)}</span>
                  <span className={`${COMPARE_CELL} font-mono tabular-nums whitespace-nowrap text-end`}>{l.prior === null ? '—' : fmt(l.prior)}</span>
                  <span className={`${COMPARE_CELL} font-mono tabular-nums whitespace-nowrap text-end`}>
                    <StatementDelta current={l.amount} prior={l.prior} fmt={fmt} />
                  </span>
                </span>
              </div>
            ))
          : lines.map((l) => (
              <ReportLine
                key={l.accountCode}
                label={labelFor(l)}
                title={`${l.accountCode} – ${l.accountName}`}
                amount={fmt(l.amount)}
              />
            ))}
      </div>
      {total !== undefined && (
        <div className="mt-1 flex flex-col gap-0.5 border-t pt-1 text-sm font-medium sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <span className="min-w-0 flex-1 truncate" title={totalLabel}>{totalLabel}</span>
          {comparison ? (
            <span className="flex shrink-0 items-center gap-3">
              <span className={`${COMPARE_CELL} font-mono tabular-nums whitespace-nowrap text-end`}>{fmt(total)}</span>
              <span className={`${COMPARE_CELL} font-mono tabular-nums whitespace-nowrap text-end`}>{priorTotal === undefined ? '—' : fmt(priorTotal)}</span>
              <span className={`${COMPARE_CELL} font-mono tabular-nums whitespace-nowrap text-end`}>
                <StatementDelta current={total} prior={priorTotal ?? null} fmt={fmt} />
              </span>
            </span>
          ) : (
            <span className={`shrink-0 ${MONEY_CELL}`}>{fmt(total)}</span>
          )}
        </div>
      )}
    </div>
  );
}

export function CashFlowSection({ title, inflows, totalInflow, outflows, totalOutflow, net, fmt, onAccountClick }: {
  title: string;
  inflows: Array<{ accountId?: string; accountCode: string; accountName: string; amount: number }>;
  totalInflow: number;
  outflows: Array<{ accountId?: string; accountCode: string; accountName: string; amount: number }>;
  totalOutflow: number;
  net: number;
  fmt: (v: number) => string;
  /** Drill-down: makes every line with an account id open in the ledger. */
  onAccountClick?: (accountId: string) => void;
}) {
  const labelFor = (line: { accountId?: string; accountCode: string; accountName: string }) => {
    const text = accountLineLabel(line.accountCode, line.accountName);
    if (!onAccountClick || !line.accountId) return text;
    const accountId = line.accountId;
    return (
      <button
        type="button"
        onClick={() => onAccountClick(accountId)}
        title="عرض حركة الحساب في دفتر الأستاذ"
        className="text-start hover:underline"
      >
        {text}
      </button>
    );
  };
  return (
    <div>
      <h3 className="mb-2 font-medium">{title}</h3>
      {inflows.length > 0 && (
        <div className="space-y-1 mb-2">
          {inflows.map((l) => (
            /* The `+`/`-` sign is ON THE AMOUNT, inside the same `dir="ltr"`
               isolate as the digits (decision 6). It used to lead the label
               (`+ {code} - {name}`), where a bidi-neutral sign in front of a
               digit run renders on the wrong side and is indistinguishable
               from the hyphen that follows it. */
            <div key={l.accountCode} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate text-light-on-surface-variant dark:text-dark-on-surface-variant" title={`${l.accountCode} – ${l.accountName}`}>
                {labelFor(l)}
              </span>
              <bdi dir="ltr" className={`shrink-0 ${MONEY_CELL} text-green-700 dark:text-green-400`}>+{fmt(l.amount)}</bdi>
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 border-t pt-1 text-xs font-medium">
            <span className="min-w-0 flex-1 truncate">إجمالي الوارد</span>
            <bdi dir="ltr" className={`shrink-0 ${MONEY_CELL} text-green-700 dark:text-green-400`}>+{fmt(totalInflow)}</bdi>
          </div>
        </div>
      )}
      {outflows.length > 0 && (
        <div className="space-y-1 mb-2">
          {outflows.map((l) => (
            <div key={l.accountCode} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate text-light-on-surface-variant dark:text-dark-on-surface-variant" title={`${l.accountCode} – ${l.accountName}`}>
                {labelFor(l)}
              </span>
              <bdi dir="ltr" className={`shrink-0 ${MONEY_CELL} text-red-600`}>-{fmt(l.amount)}</bdi>
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 border-t pt-1 text-xs font-medium">
            <span className="min-w-0 flex-1 truncate">إجمالي الصادر</span>
            <bdi dir="ltr" className={`shrink-0 ${MONEY_CELL} text-red-600`}>-{fmt(totalOutflow)}</bdi>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-3 border-t pt-1 text-sm font-medium">
        <span className="min-w-0 flex-1 truncate" title={`صافي ${title}`}>صافي {title}</span>
        <bdi
          dir="ltr"
          className={`shrink-0 font-mono font-semibold tabular-nums whitespace-nowrap text-end ${net >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}
        >
          {fmt(net)}
        </bdi>
      </div>
    </div>
  );
}

export function GeneralLedgerTab({ canExport, initialAccountId }: { canExport: boolean; initialAccountId?: string }) {
  const navigate = useNavigate();
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const [selectedAccountId, setSelectedAccountId] = useState<string>(initialAccountId ?? '');
  // Drill-down target from another report (e.g. trial balance). Only a CHANGE
  // of the prop re-applies it, so it never overrides the user's own selection.
  // Adjusted during render (React's documented derive-from-props pattern)
  // instead of in an effect, which would render once with the stale value.
  const [appliedInitialAccountId, setAppliedInitialAccountId] = useState(initialAccountId);
  if (initialAccountId !== appliedInitialAccountId) {
    setAppliedInitialAccountId(initialAccountId);
    if (initialAccountId) setSelectedAccountId(initialAccountId);
  }
  const { data: glData, isLoading, isError, error, refetch } = useGeneralLedger(from, to);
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
  const ledgerSummary = useMemo(() => summarizeLedger(filtered), [filtered]);
  const selectedAccountName = accounts?.find((a) => a.id === selectedAccountId)?.name;

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">دفتر الأستاذ العام ({filtered.length} قيد)</h2>
        <div className="flex flex-wrap items-center gap-3">
          {truncated && (
            <span className="rounded-warm border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-amber-700 dark:text-amber-400">
              النطاق كبير — ضيّق الفترة لعرض وتصدير كل القيود
            </span>
          )}
          <SelectField
            value={selectedAccountId}
            onChange={(e) => setSelectedAccountId(e.target.value)}
            options={accountOptions}
            placeholder="جميع الحسابات"
            className="w-full sm:w-64"
          />
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <PeriodPresetBar from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ReportExportButton canExport={canExport && !truncated} getData={() => toGovernedReportData(
            filtered.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, entryNumber: r.entryNumber, entryDate: r.entryDate.toISOString().slice(0, 10), description: r.description, sourceModule: r.sourceModule, sourceDocumentType: r.sourceDocumentType, debit: r.debit, credit: r.credit, balance: r.balance })),
            [{ key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'entryNumber', label: 'رقم القيد' }, { key: 'entryDate', label: 'التاريخ' }, { key: 'description', label: 'البيان' }, { key: 'sourceModule', label: 'المصدر' }, { key: 'sourceDocumentType', label: 'نوع المستند' }, { key: 'debit', label: 'مدين' }, { key: 'credit', label: 'دائن' }, { key: 'balance', label: 'الرصيد' }],
            'general-ledger',
            {
              reportName: 'دفتر الأستاذ العام',
              meta: {
                'الفترة': `${toInputDate(from)} — ${toInputDate(to)}`,
                'الحساب': selectedAccountName ?? 'جميع الحسابات',
              },
            },
          )} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryTile
          label="الرصيد الافتتاحي"
          value={ledgerSummary.opening === null ? '—' : fmtCurrency(ledgerSummary.opening)}
          hint={ledgerSummary.opening === null ? 'اختر حسابًا واحدًا لعرضه' : 'قبل بداية الفترة'}
          tone="primary"
        />
        <SummaryTile label="إجمالي المدين" value={fmtCurrency(ledgerSummary.totalDebit)} hint={`${fmtNum(ledgerSummary.lines)} سطر في النطاق`} />
        <SummaryTile label="إجمالي الدائن" value={fmtCurrency(ledgerSummary.totalCredit)} />
        <SummaryTile
          label="صافي الحركة"
          value={fmtCurrency(ledgerSummary.net)}
          hint={ledgerSummary.closing === null ? 'مدين − دائن' : `الرصيد الختامي ${fmtCurrency(ledgerSummary.closing)}`}
          tone={ledgerSummary.net < 0 ? 'error' : 'success'}
        />
      </div>
      <BasisNote text={`القيود المرحّلة (${statusLabelAr('posted')}) فقط — تُستبعد المسودات والمعكوسة.`} />
      {filtered.length === 0 ? (
        <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد بيانات في هذا النطاق</p>
      ) : (
        /* `min-w-[960px]` (E4): with only `w-full` the browser COMPRESSES the
           ten columns to fit the viewport instead of engaging the scroller, so
           at 320px each column was ~25px and every money figure wrapped
           mid-number. */
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[960px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم القيد</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">التاريخ</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">البيان</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المصدر</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المستند</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">مدين</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">دائن</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الرصيد</th>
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
                    <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{r.accountCode}</bdi></td>
                    <td className="px-3 py-2">{r.accountName}</td>
                    <td className="px-3 py-2">
                      <button
                        onClick={() => navigate(`/accounting/journal-entries/${r.entryId}`)}
                        className="font-mono text-xs text-light-primary dark:text-dark-primary hover:underline"
                      >
                        <bdi dir="ltr">{r.entryNumber}</bdi>
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-light-on-surface-variant dark:text-dark-on-surface-variant"><bdi dir="ltr">{r.entryDate.toLocaleDateString('ar-EG')}</bdi></td>
                    <td className="max-w-[280px] truncate px-3 py-2 text-xs" title={r.description}>{r.description}</td>
                    <td className="px-3 py-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{sourceModuleLabel(r.sourceModule as JournalSourceModule)}</td>
                    <td className="px-3 py-2 text-xs">
                      {sourceLink ? (
                        <button
                          onClick={() => navigate(sourceLink.route)}
                          className="text-light-primary dark:text-dark-primary hover:underline"
                        >
                          {sourceLink.label}
                        </button>
                      ) : (
                        <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">{sourceDocumentTypeLabel(r.sourceDocumentType)}</span>
                      )}
                    </td>
                    {/* ONE formatter with an explicit 'ar-EG' (D22/C15): these
                        three were bare `toLocaleString()`, so the ledger rendered
                        the same figure in Latin digits while every statement
                        showed Arabic-Indic. */}
                    <td className={`px-3 py-2 ${MONEY_CELL}`}>{r.debit ? fmtCurrency(r.debit) : ''}</td>
                    <td className={`px-3 py-2 ${MONEY_CELL}`}>{r.credit ? fmtCurrency(r.credit) : ''}</td>
                    <td className={`px-3 py-2 font-medium ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(r.balance)}</bdi></td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td colSpan={7} className="px-3 py-2">الإجمالي</td>
                <td className={`px-3 py-2 ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(ledgerSummary.totalDebit)}</bdi></td>
                <td className={`px-3 py-2 ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(ledgerSummary.totalCredit)}</bdi></td>
                <td className={`px-3 py-2 ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(ledgerSummary.net)}</bdi></td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {filtered.length > 200 && <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">عرض أول 200 من أصل {filtered.length} سطر. استخدم زر التصدير للحصول على الكل.</p>}
    </div>
  );
}

export function TrialBalanceTab({ canExport, onDrillDown }: { canExport: boolean; onDrillDown?: (accountId: string) => void }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const { data, isLoading, isError, error, refetch } = useTrialBalance(from, to);
  const filteredRows = useMemo(
    () => (data?.rows ?? []).filter((r) => typeFilter === 'all' || r.accountType === typeFilter),
    [data, typeFilter],
  );
  const isFiltered = typeFilter !== 'all';
  const shownDebit = filteredRows.reduce((s, r) => s + r.totalDebit, 0);
  const shownCredit = filteredRows.reduce((s, r) => s + r.totalCredit, 0);

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">ميزان المراجعة ({filteredRows.length} حساب)</h2>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <PeriodPresetBar from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
            filteredRows.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, accountType: r.accountType, totalDebit: r.totalDebit, totalCredit: r.totalCredit, balance: r.balance, balanceSide: r.balanceSide })),
            [{ key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'accountType', label: 'النوع' }, { key: 'totalDebit', label: 'المدين' }, { key: 'totalCredit', label: 'الدائن' }, { key: 'balance', label: 'الرصيد' }, { key: 'balanceSide', label: 'الجهة' }],
            'trial-balance',
            {
              reportName: 'ميزان المراجعة',
              meta: {
                'الفترة': `${toInputDate(from)} — ${toInputDate(to)}`,
                'النوع': isFiltered ? (ACCOUNT_TYPE_LABEL[typeFilter] ?? typeFilter) : 'جميع الأنواع',
              },
            },
          )} />
        </div>
      </div>
      <div role="group" aria-label="تصفية حسب نوع الحساب" className="flex flex-wrap items-center gap-1">
        {[{ value: 'all', label: 'الكل' }, ...accountTypeOptions].map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={typeFilter === option.value}
            onClick={() => setTypeFilter(option.value)}
            className={`min-h-[32px] rounded-warm border px-2.5 text-xs font-medium transition-colors ${
              typeFilter === option.value
                ? 'border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary'
                : 'border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      <BasisNote text={`القيود المرحّلة (${statusLabelAr('posted')}) فقط — تُستبعد المسودات والمعكوسة.`} />
      {data && filteredRows.length === 0 ? (
        <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد بيانات في هذا النطاق</p>
      ) : (
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">النوع</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">مدين</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">دائن</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((r) => (
                <tr key={r.accountId} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{r.accountCode}</bdi></td>
                  <td className="px-3 py-2">
                    {onDrillDown ? (
                      <button
                        type="button"
                        onClick={() => onDrillDown(r.accountId)}
                        title="عرض حركة الحساب في دفتر الأستاذ"
                        className="text-start text-light-primary hover:underline dark:text-dark-primary"
                      >
                        {r.accountName}
                      </button>
                    ) : (
                      r.accountName
                    )}
                  </td>
                  {/* The raw enum (`asset` / `liability` / …) rendered as the
                      only English text in an otherwise Arabic table. Reuse the
                      same label record the account form already uses. */}
                  <td className="px-3 py-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{ACCOUNT_TYPE_LABEL[r.accountType] ?? r.accountType}</td>
                  <td className={`px-3 py-2 ${MONEY_CELL}`}>{r.totalDebit ? fmtCurrency(r.totalDebit) : ''}</td>
                  <td className={`px-3 py-2 ${MONEY_CELL}`}>{r.totalCredit ? fmtCurrency(r.totalCredit) : ''}</td>
                  {/* C6/C18: the bare 1-character `م`/`د` side marker had no
                      legend anywhere in the app and — because the figure and the
                      indicator were two separate text nodes in the same cell —
                      the pair could separate across the column. The side is now
                      spelled out (`مدين`/`دائن`) and the figure is isolated. */}
                  <td className={`px-3 py-2 font-medium ${MONEY_CELL}`}>
                    <bdi dir="ltr">{fmtCurrency(r.balance)}</bdi>{' '}
                    <span className="text-xs font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">{BALANCE_SIDE_AR[r.balanceSide] ?? ''}</span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td colSpan={3} className="px-3 py-2">الإجمالي</td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(shownDebit)}</bdi></td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(shownCredit)}</bdi></td>
                <td />
              </tr>
              {/* The balance verdict gets its OWN full-width row: it is a word,
                  not a number, and it used to sit inside the `font-mono
                  text-end` balance column, where it rendered as if it were a
                  balance figure. A filtered view has no verdict to give --
                  one account type alone never balances -- so it says what is
                  being shown instead. */}
              <tr className="border-t bg-muted/50 font-semibold">
                <td colSpan={6} className="px-3 py-2 text-end text-sm">
                  {isFiltered
                    ? `عرض ${fmtNum(filteredRows.length)} حساب من نوع ${ACCOUNT_TYPE_LABEL[typeFilter] ?? typeFilter}`
                    : data && Math.abs(data.totalDebit - data.totalCredit) < 0.01
                      ? 'الميزان متوازن'
                      : 'الميزان غير متوازن'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

/** A statement total (profit / net income) in either plain or comparison form. */
function StatementTotalRow({
  label,
  current,
  prior,
  fmt,
  large = false,
}: {
  label: string;
  current: number;
  prior?: number;
  fmt: (v: number) => string;
  large?: boolean;
}) {
  const tone = current >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600';
  return (
    <div className={`flex flex-col gap-0.5 border-t-2 pt-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 ${large ? 'text-lg' : 'text-sm'}`}>
      <span className={`min-w-0 flex-1 truncate font-semibold ${large ? 'font-bold' : ''}`} title={label}>{label}</span>
      {prior === undefined ? (
        <bdi dir="ltr" className={`shrink-0 font-mono font-semibold tabular-nums whitespace-nowrap text-end ${tone}`}>{fmt(current)}</bdi>
      ) : (
        <span className="flex shrink-0 items-center gap-3">
          <span className={`${COMPARE_CELL} font-mono font-semibold tabular-nums whitespace-nowrap text-end ${tone}`}>{fmt(current)}</span>
          <span className={`${COMPARE_CELL} font-mono tabular-nums whitespace-nowrap text-end`}>{fmt(prior)}</span>
          <span className={`${COMPARE_CELL} font-mono tabular-nums whitespace-nowrap text-end`}>
            <StatementDelta current={current} prior={prior} fmt={fmt} />
          </span>
        </span>
      )}
    </div>
  );
}

export function IncomeStatementTab({ canExport, onDrillDown }: { canExport: boolean; onDrillDown?: (accountId: string) => void }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const [compare, setCompare] = useState(false);
  const priorRange = useMemo(() => previousPeriod({ from, to }), [from, to]);
  const { data, isLoading, isError, error, refetch } = useIncomeStatement(from, to);
  // The SAME hook, disabled until the comparison is switched on: the common
  // case costs no extra read, and each range keeps its own cache entry.
  const priorQuery = useIncomeStatement(compare ? priorRange.from : null, compare ? priorRange.to : null);
  const priorData = compare ? priorQuery.data : undefined;

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

  // ONE shared money formatter for the whole module (decision 5). The local
  // `fmt` closures are gone; `fmtCurrency` already pins 'ar-EG' with 2
  // decimals, exactly what every statement line wanted.
  const fmt = fmtCurrency;

  const netIncome = data?.netIncome ?? 0;
  const priorNetIncome = priorData?.netIncome ?? 0;
  const netDelta = Math.round((netIncome - priorNetIncome) * 100) / 100;
  const netDeltaPct = compare && priorNetIncome !== 0 ? (netDelta / Math.abs(priorNetIncome)) * 100 : null;

  const sections = [
    { section: 'الإيرادات', lines: data?.revenue ?? [], total: data?.totalRevenue, priorLines: priorData?.revenue, priorTotal: priorData?.totalRevenue, title: 'الإيرادات', totalLabel: 'إجمالي الإيرادات' },
    { section: 'تكلفة البضاعة', lines: data?.costOfGoodsSold ?? [], total: data?.totalCogs, priorLines: priorData?.costOfGoodsSold, priorTotal: priorData?.totalCogs, title: 'تكلفة البضاعة المباعة', totalLabel: 'إجمالي التكلفة' },
    { section: 'مصروفات تشغيل', lines: data?.operatingExpenses ?? [], total: data?.totalOperatingExpenses, priorLines: priorData?.operatingExpenses, priorTotal: priorData?.totalOperatingExpenses, title: 'مصروفات التشغيل', totalLabel: 'إجمالي المصروفات' },
    { section: 'إيرادات أخرى', lines: data?.otherIncome ?? [], total: data?.totalOtherIncome, priorLines: priorData?.otherIncome, priorTotal: priorData?.totalOtherIncome, title: 'إيرادات أخرى', totalLabel: 'الإجمالي' },
    { section: 'مصروفات أخرى', lines: data?.otherExpenses ?? [], total: data?.totalOtherExpenses, priorLines: priorData?.otherExpenses, priorTotal: priorData?.totalOtherExpenses, title: 'مصروفات أخرى', totalLabel: 'الإجمالي' },
  ];

  const exportRows = sections.flatMap((s) =>
    compare
      ? mergeStatementLines(s.lines, s.priorLines ?? []).map((l) => ({
          section: s.section,
          accountCode: l.accountCode,
          accountName: l.accountName,
          amount: l.amount,
          prior: l.prior ?? '',
          delta: l.prior === null ? '' : Math.round((l.amount - l.prior) * 100) / 100,
        }))
      : s.lines.map((l) => ({ section: s.section, accountCode: l.accountCode, accountName: l.accountName, amount: l.amount })),
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">قائمة الدخل</h2>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <PeriodPresetBar from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <button
            type="button"
            aria-pressed={compare}
            onClick={() => setCompare((v) => !v)}
            className={`min-h-[32px] rounded-warm border px-2.5 text-xs font-medium transition-colors ${
              compare
                ? 'border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary'
                : 'border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container'
            }`}
          >
            مقارنة بالفترة السابقة
          </button>
          <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
            exportRows,
            compare
              ? [{ key: 'section', label: 'القسم' }, { key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'amount', label: 'المبلغ' }, { key: 'prior', label: 'الفترة السابقة' }, { key: 'delta', label: 'الفرق' }]
              : [{ key: 'section', label: 'القسم' }, { key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'amount', label: 'المبلغ' }],
            'income-statement',
            {
              reportName: 'قائمة الدخل',
              meta: {
                'الفترة': `${toInputDate(from)} — ${toInputDate(to)}`,
                ...(compare ? { 'فترة المقارنة': `${toInputDate(priorRange.from)} — ${toInputDate(priorRange.to)}` } : {}),
              },
            },
          )} />
        </div>
      </div>
      <BasisNote text={`القيود المرحّلة (${statusLabelAr('posted')}) فقط — تُستبعد المسودات والمعكوسة.`} />
      {compare && (
        <div className="grid gap-3 sm:grid-cols-3">
          <SummaryTile label="صافي الدخل — الفترة الحالية" value={fmt(netIncome)} hint={`${toInputDate(from)} — ${toInputDate(to)}`} tone={netIncome >= 0 ? 'success' : 'error'} />
          <SummaryTile label="صافي الدخل — الفترة السابقة" value={fmt(priorNetIncome)} hint={`${toInputDate(priorRange.from)} — ${toInputDate(priorRange.to)}`} tone={priorNetIncome >= 0 ? 'success' : 'error'} />
          <SummaryTile
            label="التغير في صافي الدخل"
            value={`${netDelta > 0 ? '+' : netDelta < 0 ? '-' : ''}${fmt(Math.abs(netDelta))}`}
            hint={netDeltaPct === null ? 'لا يوجد أساس للمقارنة' : `${netDeltaPct > 0 ? '+' : ''}${fmtNum(netDeltaPct, { maximumFractionDigits: 1 })}% عن الفترة السابقة`}
            tone={netDelta >= 0 ? 'success' : 'error'}
          />
        </div>
      )}
      <div className="rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container p-4">
        {compare && (
          <div className="mb-4 hidden items-center justify-end gap-3 border-b pb-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant sm:flex">
            <span className={`${COMPARE_CELL} text-end`}>الفترة الحالية</span>
            <span className={`${COMPARE_CELL} text-end`}>الفترة السابقة</span>
            <span className={`${COMPARE_CELL} text-end`}>الفرق</span>
          </div>
        )}
        <div className="space-y-6">
          {sections.slice(0, 2).map((s) => (
            <ReportSection
              key={s.title}
              title={s.title}
              lines={s.lines}
              total={s.total}
              totalLabel={s.totalLabel}
              fmt={fmt}
              priorLines={compare ? (s.priorLines ?? []) : undefined}
              priorTotal={compare ? (s.priorTotal ?? 0) : undefined}
              onAccountClick={onDrillDown}
            />
          ))}
          <StatementTotalRow label="إجمالي الربح" current={data?.grossProfit ?? 0} prior={compare ? (priorData?.grossProfit ?? 0) : undefined} fmt={fmt} />
          {sections.slice(2).map((s) => (
            <ReportSection
              key={s.title}
              title={s.title}
              lines={s.lines}
              total={s.total}
              totalLabel={s.totalLabel}
              fmt={fmt}
              priorLines={compare ? (s.priorLines ?? []) : undefined}
              priorTotal={compare ? (s.priorTotal ?? 0) : undefined}
              onAccountClick={onDrillDown}
            />
          ))}
          <StatementTotalRow label="صافي الدخل" current={netIncome} prior={compare ? priorNetIncome : undefined} fmt={fmt} large />
        </div>
      </div>
    </div>
  );
}

export function BalanceSheetTab({ canExport, onDrillDown }: { canExport: boolean; onDrillDown?: (accountId: string) => void }) {
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading, isError, error, refetch } = useBalanceSheet(asOfDate);

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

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
  // `fmtCredit` keeps the documented sign convention (the service reports
  // liabilities/equity as `debit - credit`, i.e. negative; the credit-normal
  // side is presented as an absolute value) and now routes through the ONE
  // module formatter like every other figure.
  const fmt = fmtCurrency;
  const fmtCredit = (v: number) => fmtCurrency(Math.abs(v));

  // Liquidity ratios read the same signed data as the statement: liabilities
  // are credit-normal and therefore negative, so they are compared as absolute
  // values.
  const currentLiabilitiesAbs = Math.abs(data?.totalCurrentLiabilities ?? 0);
  const totalAssets = data?.totalAssets ?? 0;
  const workingCapital = (data?.totalCurrentAssets ?? 0) - currentLiabilitiesAbs;
  const currentRatio = currentLiabilitiesAbs > 0 ? (data?.totalCurrentAssets ?? 0) / currentLiabilitiesAbs : null;
  const debtRatioPct = totalAssets > 0 ? (Math.abs(data?.totalLiabilities ?? 0) / totalAssets) * 100 : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">الميزانية العمومية</h2>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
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
            { reportName: 'الميزانية العمومية', meta: { 'كما في': toInputDate(asOfDate) } },
          )} />
        </div>
      </div>
      <BasisNote text={`القيود المرحّلة (${statusLabelAr('posted')}) فقط حتى التاريخ المحدد — تُستبعد المسودات والمعكوسة.`} />
      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryTile
          label="رأس المال العامل"
          value={fmt(workingCapital)}
          hint="الأصول المتداولة − الخصوم المتداولة"
          tone={workingCapital >= 0 ? 'success' : 'error'}
        />
        <SummaryTile
          label="النسبة الجارية"
          value={currentRatio === null ? '—' : fmtNum(currentRatio, { maximumFractionDigits: 2 })}
          hint="الأصول المتداولة ÷ الخصوم المتداولة"
          tone={currentRatio === null ? 'neutral' : currentRatio >= 1.5 ? 'success' : currentRatio >= 1 ? 'warning' : 'error'}
        />
        <SummaryTile
          label="نسبة المديونية"
          value={debtRatioPct === null ? '—' : `${fmtNum(debtRatioPct, { maximumFractionDigits: 1 })}%`}
          hint="إجمالي الخصوم ÷ إجمالي الأصول"
          tone={debtRatioPct === null ? 'neutral' : debtRatioPct > 60 ? 'warning' : 'success'}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container p-4">
          <h3 className="mb-3 font-semibold">الأصول</h3>
          <ReportSection title="الأصول المتداولة" lines={data?.currentAssets ?? []} total={data?.totalCurrentAssets} totalLabel="إجمالي الأصول المتداولة" fmt={fmt} onAccountClick={onDrillDown} />
          <ReportSection title="الأصول غير المتداولة" lines={data?.nonCurrentAssets ?? []} total={data?.totalNonCurrentAssets} totalLabel="إجمالي الأصول غير المتداولة" fmt={fmt} onAccountClick={onDrillDown} />
          <div className="mt-3 flex items-center justify-between gap-3 border-t-2 pt-2 text-lg font-bold">
            <span className="min-w-0 flex-1 truncate" title="إجمالي الأصول">إجمالي الأصول</span>
            <bdi dir="ltr" className={`shrink-0 ${MONEY_CELL}`}>{fmt(data?.totalAssets ?? 0)}</bdi>
          </div>
        </div>
        <div className="space-y-4">
          <div className="rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container p-4">
            <h3 className="mb-3 font-semibold">الخصوم</h3>
            <ReportSection title="الخصوم المتداولة" lines={data?.currentLiabilities ?? []} total={data?.totalCurrentLiabilities} totalLabel="إجمالي المتداولة" fmt={fmtCredit} onAccountClick={onDrillDown} />
            <ReportSection title="الخصوم غير المتداولة" lines={data?.nonCurrentLiabilities ?? []} total={data?.totalNonCurrentLiabilities} totalLabel="إجمالي غير المتداولة" fmt={fmtCredit} onAccountClick={onDrillDown} />
            <div className="mt-3 flex items-center justify-between gap-3 border-t-2 pt-2 text-sm font-bold">
              <span className="min-w-0 flex-1 truncate" title="إجمالي الخصوم">إجمالي الخصوم</span>
              <bdi dir="ltr" className={`shrink-0 ${MONEY_CELL}`}>{fmtCredit(data?.totalLiabilities ?? 0)}</bdi>
            </div>
          </div>
          <div className="rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container p-4">
            <ReportSection title="حقوق الملكية" lines={data?.equity ?? []} total={data?.totalEquity} totalLabel="إجمالي حقوق الملكية" fmt={fmtCredit} onAccountClick={onDrillDown} />
            {/* Current-period earnings: profit that has NOT yet been transferred
                to retained earnings. FiscalPeriodService.closePeriod posts the
                `period_closing` entry that does that transfer, so until a period
                is closed this amount lives here and nowhere else -- which is
                what makes the statement balance. Presented credit-normal, like
                the rest of the equity side. */}
            <div className="mt-3 flex items-center justify-between gap-3 border-t pt-2 text-sm">
              <span className="min-w-0 flex-1 truncate" title="أرباح الفترة الحالية (أرباح محققة لم تُرحّل)">أرباح الفترة الحالية (أرباح محققة لم تُرحّل)</span>
              <bdi dir="ltr" className={`shrink-0 ${MONEY_CELL}`}>{fmtCredit(data?.currentPeriodEarnings ?? 0)}</bdi>
            </div>
            <div className="mt-1 flex items-center justify-between gap-3 text-sm font-bold">
              <span className="min-w-0 flex-1 truncate" title="إجمالي الخصوم وحقوق الملكية">إجمالي الخصوم وحقوق الملكية</span>
              <bdi dir="ltr" className={`shrink-0 ${MONEY_CELL}`}>
                {fmtCredit((data?.totalLiabilities ?? 0) + (data?.totalEquity ?? 0) + (data?.currentPeriodEarnings ?? 0))}
              </bdi>
            </div>
            {Math.abs(data?.imbalance ?? 0) > 0.005 && (
              <p className="mt-2 text-xs text-light-error dark:text-dark-error">
                فرق غير مفسّر: <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{fmtCredit(data?.imbalance ?? 0)}</bdi> — راجع قيودًا تشير إلى حسابات خارج شجرة الحسابات.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function CashFlowTab({ canExport, onDrillDown }: { canExport: boolean; onDrillDown?: (accountId: string) => void }) {
  const [from, setFrom] = useState(startOfYear);
  const [to, setTo] = useState(today);
  const { data, isLoading, isError, error, refetch } = useCashFlow(from, to);

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

  const fmt = fmtCurrency;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">قائمة التدفقات النقدية</h2>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <PeriodPresetBar from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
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
            { reportName: 'قائمة التدفقات النقدية', meta: { 'الفترة': `${toInputDate(from)} — ${toInputDate(to)}` } },
          )} />
        </div>
      </div>
      <BasisNote text={`القيود المرحّلة (${statusLabelAr('posted')}) فقط — تُستبعد المسودات والمعكوسة.`} />
      <div className="rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container p-4 space-y-6">
        <CashFlowSection title="التدفقات التشغيلية" inflows={data?.operatingInflows ?? []} totalInflow={data?.totalOperatingInflows ?? 0} outflows={data?.operatingOutflows ?? []} totalOutflow={data?.totalOperatingOutflows ?? 0} net={data?.netOperatingCashFlow ?? 0} fmt={fmt} onAccountClick={onDrillDown} />
        <CashFlowSection title="التدفقات الاستثمارية" inflows={data?.investingInflows ?? []} totalInflow={data?.totalInvestingInflows ?? 0} outflows={data?.investingOutflows ?? []} totalOutflow={data?.totalInvestingOutflows ?? 0} net={data?.netInvestingCashFlow ?? 0} fmt={fmt} onAccountClick={onDrillDown} />
        <CashFlowSection title="التدفقات التمويلية" inflows={data?.financingInflows ?? []} totalInflow={data?.totalFinancingInflows ?? 0} outflows={data?.financingOutflows ?? []} totalOutflow={data?.totalFinancingOutflows ?? 0} net={data?.netFinancingCashFlow ?? 0} fmt={fmt} onAccountClick={onDrillDown} />
        <div className="flex items-center justify-between gap-3 border-t-2 pt-3 text-lg">
          <span className="min-w-0 flex-1 truncate font-bold" title="صافي التغير في النقدية">صافي التغير في النقدية</span>
          <bdi dir="ltr" className={`shrink-0 font-mono font-bold tabular-nums whitespace-nowrap text-end ${data && data.netCashChange >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>{fmt(data?.netCashChange ?? 0)}</bdi>
        </div>
      </div>
    </div>
  );
}

/**
 * Aging bucket labels. `current` was the ONE English label in the record, and
 * it was used both as a table column header AND as the CSV column label, so an
 * exported AR/AP aging file was a bilingual document. It is now Arabic on both
 * surfaces, and the two are read from this single record so they cannot drift.
 */
const AGING_BUCKET_LABEL: Record<string, string> = {
  current: 'غير مستحق',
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
    /* Its OWN scroller (E4). This table is rendered inside the parent's
       `<td colSpan={8}>`, which carries its own horizontal padding, so the
       parent's scroller is on a `<table>`, not on this element: the five
       columns had nothing to scroll inside and simply overflowed. Host-cell
       padding is reduced to `px-2` at the base width for the same reason. */
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-xs">
        <thead>
          <tr className="border-b text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
                <button onClick={() => navigate(listPath)} className="text-light-primary dark:text-dark-primary hover:underline" title="فتح قائمة الفواتير">
                  <bdi dir="ltr">{inv.invoiceNumber}</bdi>
                </button>
              </td>
              <td className="whitespace-nowrap px-3 py-1.5"><bdi dir="ltr">{toLocaleDateString(inv.dueDate)}</bdi></td>
              <td className="px-3 py-1.5 text-end font-mono tabular-nums">{inv.daysOverdue <= 0 ? '—' : <bdi dir="ltr">{fmtNum(inv.daysOverdue)}</bdi>}</td>
              <td className="px-3 py-1.5 whitespace-nowrap">{AGING_BUCKET_LABEL[inv.bucket] ?? inv.bucket}</td>
              <td className={`px-3 py-1.5 font-mono ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(inv.balance)} {inv.currency}</bdi></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ArAgingTab({ canExport }: { canExport: boolean }) {
  const navigate = useNavigate();
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading, isError, error, refetch } = useArAging(asOfDate);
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
  const agingSummary = useMemo(() => summarizeAging(data ?? []), [data]);

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">أعمار الذمم المدينة ({data?.length ?? 0} عميل)</h2>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
            data.map((r) => ({ counterpartyName: r.counterpartyName, current: r.current, days1_30: r.days1_30, days31_60: r.days31_60, days61_90: r.days61_90, days90_plus: r.days90_plus, total: r.total })),
            [{ key: 'counterpartyName', label: 'العميل' }, { key: 'current', label: AGING_BUCKET_LABEL.current! }, { key: 'days1_30', label: AGING_BUCKET_LABEL.days1_30! }, { key: 'days31_60', label: AGING_BUCKET_LABEL.days31_60! }, { key: 'days61_90', label: AGING_BUCKET_LABEL.days61_90! }, { key: 'days90_plus', label: 'أكثر من 90' }, { key: 'total', label: 'الإجمالي' }],
            'ar-aging',
            { reportName: 'أعمار الذمم المدينة', meta: { 'كما في': toInputDate(asOfDate) } },
          )} />
        </div>
      </div>
      <BasisNote text={`فواتير العملاء المرحّلة غير المسددة بالكامل (${statusLabelAr('posted')} / ${statusLabelAr('partially_paid')}) برصيد مستحق — المجاميع لكل عميل، والتفصيل على مستوى الفاتورة أسفل كل عميل (زر التفصيل).`} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryTile label="إجمالي المستحق" value={fmtCurrency(agingSummary.total)} hint={`${fmtNum(agingSummary.counterparties)} عميل`} tone="primary" />
        <SummaryTile
          label="المتأخر عن الاستحقاق"
          value={fmtCurrency(agingSummary.overdue)}
          hint={agingSummary.total > 0 ? `${fmtNum((agingSummary.overdue / agingSummary.total) * 100, { maximumFractionDigits: 1 })}% من المستحق` : 'لا يوجد مستحق'}
          tone={agingSummary.overdue > 0 ? 'warning' : 'success'}
        />
        <SummaryTile
          label="أكثر من ٩٠ يومًا"
          value={fmtCurrency(agingSummary.over90)}
          hint={agingSummary.over90SharePct === null ? 'لا يوجد مستحق' : `${fmtNum(agingSummary.over90SharePct, { maximumFractionDigits: 1 })}% من المستحق`}
          tone={agingSummary.over90 > 0 ? 'error' : 'success'}
        />
        <SummaryTile label="غير مستحق بعد" value={fmtCurrency(Math.round((agingSummary.total - agingSummary.overdue) * 100) / 100)} hint="داخل فترة الاستحقاق" />
      </div>
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد ذمم مدينة</p>
      ) : (
        /* `min-w-[760px]` + the two middle buckets hidden below `md` (E4/E4b).
           Eight columns at 272px gave ~34px each and the browser compressed
           them instead of scrolling. Worse, the ACTION column is LAST in the
           DOM, which in RTL is leftmost — the furthest point from the reading
           origin — so the two navigation links were the first thing pushed off
           screen at every phone width. Hiding `days61_90` / `days31_60` on
           phones keeps name + current + 1-30 + 90+ + total + actions on screen
           and lets the full set return from `md`. */
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">العميل</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">{AGING_BUCKET_LABEL.current}</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">1-30 يوم</th>
                <th className="hidden px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant md:table-cell">31-60 يوم</th>
                <th className="hidden px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant md:table-cell">61-90 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">+90 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الفواتير</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => {
                const invoices = detailByCustomer.get(r.counterpartyId) ?? [];
                const isOpen = expandedId === r.counterpartyId;
                return (
                  <Fragment key={r.counterpartyId}>
                    <tr className="border-b hover:bg-muted/30">
                      <td className="max-w-[200px] truncate px-3 py-2" title={r.counterpartyName}>{r.counterpartyName}</td>
                      <td className={`px-3 py-2 ${MONEY_CELL}`}>{fmtCurrency(r.current)}</td>
                      <td className={`px-3 py-2 ${MONEY_CELL}`}>{fmtCurrency(r.days1_30)}</td>
                      <td className={`hidden px-3 py-2 md:table-cell ${MONEY_CELL}`}>{fmtCurrency(r.days31_60)}</td>
                      <td className={`hidden px-3 py-2 md:table-cell ${MONEY_CELL}`}>{fmtCurrency(r.days61_90)}</td>
                      <td className={`px-3 py-2 text-red-600 ${MONEY_CELL}`}>{fmtCurrency(r.days90_plus)}</td>
                      <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency(r.total)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {invoices.length > 0 && (
                            <button onClick={() => setExpandedId(isOpen ? null : r.counterpartyId)} aria-expanded={isOpen} className="text-xs text-light-primary dark:text-dark-primary hover:underline">
                              {isOpen ? 'إخفاء التفصيل' : `التفصيل (${invoices.length})`}
                            </button>
                          )}
                          <button onClick={() => navigate('/accounting/customer-invoices')} className="text-xs text-light-primary dark:text-dark-primary hover:underline">
                            عرض الفواتير
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b bg-muted/20">
                        <td colSpan={8} className="px-2 py-2 sm:px-6">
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
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.current, 0))}</td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.days1_30, 0))}</td>
                <td className={`hidden px-3 py-2 font-semibold md:table-cell ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.days31_60, 0))}</td>
                <td className={`hidden px-3 py-2 font-semibold md:table-cell ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.days61_90, 0))}</td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.days90_plus, 0))}</td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.total, 0))}</td>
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
  const { data, isLoading, isError, error, refetch } = useApAging(asOfDate);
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
  const agingSummary = useMemo(() => summarizeAging(data ?? []), [data]);

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">أعمار الذمم الدائنة ({data?.length ?? 0} مورد)</h2>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
            data.map((r) => ({ counterpartyName: r.counterpartyName, current: r.current, days1_30: r.days1_30, days31_60: r.days31_60, days61_90: r.days61_90, days90_plus: r.days90_plus, total: r.total })),
            [{ key: 'counterpartyName', label: 'المورد' }, { key: 'current', label: AGING_BUCKET_LABEL.current! }, { key: 'days1_30', label: AGING_BUCKET_LABEL.days1_30! }, { key: 'days31_60', label: AGING_BUCKET_LABEL.days31_60! }, { key: 'days61_90', label: AGING_BUCKET_LABEL.days61_90! }, { key: 'days90_plus', label: 'أكثر من 90' }, { key: 'total', label: 'الإجمالي' }],
            'ap-aging',
            { reportName: 'أعمار الذمم الدائنة', meta: { 'كما في': toInputDate(asOfDate) } },
          )} />
        </div>
      </div>
      <BasisNote text={`فواتير الموردين المرحّلة غير المسددة بالكامل (${statusLabelAr('posted')} / ${statusLabelAr('partially_paid')}) برصيد مستحق — المجاميع لكل مورد، والتفصيل على مستوى الفاتورة أسفل كل مورد (زر التفصيل).`} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryTile label="إجمالي المستحق" value={fmtCurrency(agingSummary.total)} hint={`${fmtNum(agingSummary.counterparties)} مورد`} tone="primary" />
        <SummaryTile
          label="المتأخر عن الاستحقاق"
          value={fmtCurrency(agingSummary.overdue)}
          hint={agingSummary.total > 0 ? `${fmtNum((agingSummary.overdue / agingSummary.total) * 100, { maximumFractionDigits: 1 })}% من المستحق` : 'لا يوجد مستحق'}
          tone={agingSummary.overdue > 0 ? 'warning' : 'success'}
        />
        <SummaryTile
          label="أكثر من ٩٠ يومًا"
          value={fmtCurrency(agingSummary.over90)}
          hint={agingSummary.over90SharePct === null ? 'لا يوجد مستحق' : `${fmtNum(agingSummary.over90SharePct, { maximumFractionDigits: 1 })}% من المستحق`}
          tone={agingSummary.over90 > 0 ? 'error' : 'success'}
        />
        <SummaryTile label="غير مستحق بعد" value={fmtCurrency(Math.round((agingSummary.total - agingSummary.overdue) * 100) / 100)} hint="داخل فترة الاستحقاق" />
      </div>
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد ذمم دائنة</p>
      ) : (
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المورد</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">{AGING_BUCKET_LABEL.current}</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">1-30 يوم</th>
                <th className="hidden px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant md:table-cell">31-60 يوم</th>
                <th className="hidden px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant md:table-cell">61-90 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">+90 يوم</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الفواتير</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => {
                const invoices = detailBySupplier.get(r.counterpartyId) ?? [];
                const isOpen = expandedId === r.counterpartyId;
                return (
                  <Fragment key={r.counterpartyId}>
                    <tr className="border-b hover:bg-muted/30">
                      <td className="max-w-[200px] truncate px-3 py-2" title={r.counterpartyName}>{r.counterpartyName}</td>
                      <td className={`px-3 py-2 ${MONEY_CELL}`}>{fmtCurrency(r.current)}</td>
                      <td className={`px-3 py-2 ${MONEY_CELL}`}>{fmtCurrency(r.days1_30)}</td>
                      <td className={`hidden px-3 py-2 md:table-cell ${MONEY_CELL}`}>{fmtCurrency(r.days31_60)}</td>
                      <td className={`hidden px-3 py-2 md:table-cell ${MONEY_CELL}`}>{fmtCurrency(r.days61_90)}</td>
                      <td className={`px-3 py-2 text-red-600 ${MONEY_CELL}`}>{fmtCurrency(r.days90_plus)}</td>
                      <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency(r.total)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {invoices.length > 0 && (
                            <button onClick={() => setExpandedId(isOpen ? null : r.counterpartyId)} aria-expanded={isOpen} className="text-xs text-light-primary dark:text-dark-primary hover:underline">
                              {isOpen ? 'إخفاء التفصيل' : `التفصيل (${invoices.length})`}
                            </button>
                          )}
                          <button onClick={() => navigate('/accounting/supplier-invoices')} className="text-xs text-light-primary dark:text-dark-primary hover:underline">
                            عرض الفواتير
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b bg-muted/20">
                        <td colSpan={8} className="px-2 py-2 sm:px-6">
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
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.current, 0))}</td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.days1_30, 0))}</td>
                <td className={`hidden px-3 py-2 font-semibold md:table-cell ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.days31_60, 0))}</td>
                <td className={`hidden px-3 py-2 font-semibold md:table-cell ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.days61_90, 0))}</td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.days90_plus, 0))}</td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.total, 0))}</td>
                <td className="px-3 py-2" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

export function InventoryValuationTab({ canExport, onDrillDown }: { canExport: boolean; onDrillDown?: (accountId: string) => void }) {
  const { data, isLoading, isError, error, refetch } = useInventoryValuation();

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">تقييم المخزون ({data?.length ?? 0} حساب)</h2>
        <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
          data.map((r) => ({ accountCode: r.accountCode, accountName: r.accountName, totalValue: r.totalValue })),
          [{ key: 'accountCode', label: 'رقم الحساب' }, { key: 'accountName', label: 'الحساب' }, { key: 'totalValue', label: 'القيمة' }],
          'inventory-valuation',
          { reportName: 'تقييم المخزون' },
        )} />
      </div>
      <BasisNote text={`القيود المرحّلة (${statusLabelAr('posted')}) فقط على حسابات المخزون — تُستبعد المسودات والمعكوسة.`} />
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد بيانات مخزون</p>
      ) : (
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الحساب</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">القيمة الإجمالية</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => (
                <tr key={r.accountId} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{r.accountCode}</bdi></td>
                  <td className="max-w-[220px] truncate px-3 py-2" title={r.accountName}>
                    {onDrillDown ? (
                      <button
                        type="button"
                        onClick={() => onDrillDown(r.accountId)}
                        title="عرض حركة الحساب في دفتر الأستاذ"
                        className="text-start text-light-primary hover:underline dark:text-dark-primary"
                      >
                        {r.accountName}
                      </button>
                    ) : (
                      r.accountName
                    )}
                  </td>
                  <td className={`px-3 py-2 font-medium ${MONEY_CELL}`}>{fmtCurrency(r.totalValue)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td colSpan={2} className="px-3 py-2">الإجمالي</td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmtCurrency((data ?? []).reduce((s, r) => s + r.totalValue, 0))}</td>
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
  const [kindFilter, setKindFilter] = useState<'all' | 'output' | 'input'>('all');
  const { data, isLoading, isError, error, refetch } = useVatSummary(from, to);

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

  const fmt = fmtCurrency;
  const detailRows = (data?.rows ?? []).filter((r) => kindFilter === 'all' || r.kind === kindFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">ملخص ضريبة القيمة المضافة</h2>
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <PeriodPresetBar from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
            [
              { item: 'ضريبة المخرجات (مبيعات)', invoices: data.outputInvoices, amount: data.outputVat },
              { item: 'ضريبة المدخلات (مشتريات)', invoices: data.inputInvoices, amount: data.inputVat },
              { item: 'صافي الضريبة المستحقة', invoices: '', amount: data.netVat },
            ],
            [{ key: 'item', label: 'البند' }, { key: 'invoices', label: 'عدد الفواتير' }, { key: 'amount', label: 'المبلغ' }],
            'vat-summary',
            { reportName: 'ملخص ضريبة القيمة المضافة', meta: { 'الفترة': `${toInputDate(from)} — ${toInputDate(to)}` } },
          )} />
        </div>
      </div>
      <div className="rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container p-4">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3 border-b pb-2">
            <span className="min-w-0 flex-1 truncate" title="ضريبة المخرجات — فواتير العملاء">ضريبة المخرجات — فواتير العملاء <bdi dir="ltr">({fmtNum(data?.outputInvoices)})</bdi></span>
            <bdi dir="ltr" className={`shrink-0 font-semibold ${MONEY_CELL}`}>{fmt(data?.outputVat ?? 0)}</bdi>
          </div>
          <div className="flex items-center justify-between gap-3 border-b pb-2">
            <span className="min-w-0 flex-1 truncate" title="ضريبة المدخلات — فواتير الموردين">ضريبة المدخلات — فواتير الموردين <bdi dir="ltr">({fmtNum(data?.inputInvoices)})</bdi></span>
            <bdi dir="ltr" className={`shrink-0 font-semibold ${MONEY_CELL}`}>{fmt(data?.inputVat ?? 0)}</bdi>
          </div>
          <div className="flex items-center justify-between gap-3 pt-1 text-lg">
            <span className="min-w-0 flex-1 truncate font-bold" title="صافي الضريبة المستحقة">صافي الضريبة المستحقة</span>
            <bdi dir="ltr" className={`shrink-0 font-mono font-bold tabular-nums whitespace-nowrap text-end ${(data?.netVat ?? 0) >= 0 ? 'text-red-600' : 'text-green-700 dark:text-green-400'}`}>{fmt(data?.netVat ?? 0)}</bdi>
          </div>
          <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">تُحتسب من إجمالي الضريبة على الفواتير المرحلة (غير الملغية/المسودة) ضمن الفترة. الموجب = مستحق الدفع.</p>
        </div>
      </div>

      <div>
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="font-semibold">تفصيل الفواتير ({fmtNum(detailRows.length)})</h3>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="تصفية نوع الضريبة" className="flex flex-wrap gap-1">
              {([
                { key: 'all', label: 'الكل' },
                { key: 'output', label: 'ضريبة المخرجات' },
                { key: 'input', label: 'ضريبة المدخلات' },
              ] as const).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={kindFilter === option.key}
                  onClick={() => setKindFilter(option.key)}
                  className={`min-h-[32px] rounded-warm border px-2.5 text-xs font-medium transition-colors ${
                    kindFilter === option.key
                      ? 'border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary'
                      : 'border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <ReportExportButton canExport={canExport} getData={() => toGovernedReportData(
              detailRows.map((r) => ({
                invoiceNumber: r.invoiceNumber,
                kind: r.kind === 'output' ? 'مخرجات' : 'مدخلات',
                date: r.date ? toInputDate(r.date) : '',
                counterparty: r.counterparty,
                taxAmount: r.taxAmount,
                total: r.total,
              })),
              [{ key: 'invoiceNumber', label: 'الفاتورة' }, { key: 'kind', label: 'النوع' }, { key: 'date', label: 'التاريخ' }, { key: 'counterparty', label: 'الطرف' }, { key: 'taxAmount', label: 'الضريبة' }, { key: 'total', label: 'الإجمالي' }],
              'vat-detail',
              {
                reportName: 'تفصيل ضريبة القيمة المضافة',
                meta: {
                  'الفترة': `${toInputDate(from)} — ${toInputDate(to)}`,
                  'النوع': kindFilter === 'all' ? 'الكل' : kindFilter === 'output' ? 'مخرجات' : 'مدخلات',
                },
              },
            )} />
          </div>
        </div>
        {detailRows.length === 0 ? (
          <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد فواتير في هذا النطاق</p>
        ) : (
          <div className="overflow-x-auto rounded-warm-lg border">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الفاتورة</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">النوع</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">التاريخ</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الطرف</th>
                  <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الضريبة</th>
                  <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {detailRows.map((r) => (
                  <tr key={`${r.kind}-${r.invoiceId}`} className="border-b hover:bg-muted/30">
                    <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{r.invoiceNumber}</bdi></td>
                    <td className="px-3 py-2 text-xs">
                      <span className={`rounded px-1.5 py-0.5 ${r.kind === 'output' ? 'bg-sky-100 text-sky-800' : 'bg-amber-100 text-amber-800'}`}>
                        {r.kind === 'output' ? 'مخرجات' : 'مدخلات'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-light-on-surface-variant dark:text-dark-on-surface-variant"><bdi dir="ltr">{r.date ? toInputDate(r.date) : '—'}</bdi></td>
                    <td className="max-w-[220px] truncate px-3 py-2" title={r.counterparty}>{r.counterparty}</td>
                    <td className={`px-3 py-2 ${MONEY_CELL}`}>{fmt(r.taxAmount)}</td>
                    <td className={`px-3 py-2 ${MONEY_CELL}`}>{fmt(r.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {kindFilter !== 'input' && (
                  <tr className="border-t bg-muted/50 font-semibold">
                    <td colSpan={4} className="px-3 py-2">إجمالي ضريبة المخرجات</td>
                    <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}><bdi dir="ltr">{fmt(data?.outputVat ?? 0)}</bdi></td>
                    <td />
                  </tr>
                )}
                {kindFilter !== 'output' && (
                  <tr className="border-t bg-muted/50 font-semibold">
                    <td colSpan={4} className="px-3 py-2">إجمالي ضريبة المدخلات</td>
                    <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}><bdi dir="ltr">{fmt(data?.inputVat ?? 0)}</bdi></td>
                    <td />
                  </tr>
                )}
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function DunningTab({ canExport }: { canExport: boolean }) {
  const navigate = useNavigate();
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading, isError, error, refetch } = useDunning(asOfDate);
  const recordNotice = useRecordDunningNotice();
  // Recording a notice is a sales write (CustomerInvoiceService checks it).
  const { hasPermission } = useAuthStore();
  const canRecordNotice = hasPermission('sales:write');
  const [noticeTarget, setNoticeTarget] = useState<string | null>(null);
  const [channel, setChannel] = useState<DunningChannel>('email');
  const [noticeNotes, setNoticeNotes] = useState('');
  const [noticeError, setNoticeError] = useState('');

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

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
      setNoticeError(toUserMessage(e, { fallback: 'فشل تسجيل الإشعار' }));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">المتابعة التحصيلية ({data?.length ?? 0} فاتورة متأخرة)</h2>
        <div className="flex flex-wrap items-center gap-3">
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
            data.map((r) => ({ invoiceNumber: r.invoiceNumber, customerName: r.customerName, daysOverdue: r.daysOverdue, balance: r.balance, currency: r.currency, level: r.level })),
            [{ key: 'invoiceNumber', label: 'الفاتورة' }, { key: 'customerName', label: 'العميل' }, { key: 'daysOverdue', label: 'أيام التأخير' }, { key: 'balance', label: 'الرصيد' }, { key: 'currency', label: 'العملة' }, { key: 'level', label: 'المستوى' }],
            'dunning',
            { reportName: 'تقرير المطالبة بالديون', meta: { 'كما في': toInputDate(asOfDate) } },
          )} />
        </div>
      </div>
      <BasisNote text={`فواتير العملاء المرحّلة المتأخرة (${statusLabelAr('posted')} / ${statusLabelAr('partially_paid')}) برصيد مستحق — المستوى 1 (1–30 يوم)، 2 (31–60)، 3 (61+).`} />
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد فواتير متأخرة — التحصيل سليم</p>
      ) : (
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الفاتورة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">العميل</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">أيام التأخير</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الرصيد</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المستوى</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">إشعارات</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">إجراء</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => (
                <tr key={r.invoiceId} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs">
                    <button onClick={() => navigate('/accounting/customer-invoices')} className="text-light-primary dark:text-dark-primary hover:underline" title="فتح قائمة فواتير العملاء">
                      <bdi dir="ltr">{r.invoiceNumber}</bdi>
                    </button>
                  </td>
                  <td className="max-w-[200px] truncate px-3 py-2" title={r.customerName}>{r.customerName}</td>
                  <td className={`px-3 py-2 font-mono tabular-nums ${r.level >= 3 ? 'font-semibold text-red-600' : ''}`}><bdi dir="ltr">{fmtNum(r.daysOverdue)}</bdi></td>
                  <td className={`px-3 py-2 ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(r.balance)} {r.currency}</bdi></td>
                  <td className="px-3 py-2 whitespace-nowrap"><span className={`rounded px-1.5 py-0.5 text-[11px] ${r.level >= 3 ? 'bg-red-100 text-red-800' : r.level === 2 ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>{levelLabel[r.level]}</span></td>
                  {/* No parentheses around the tail: in an RTL paragraph a
                      bracketed run mirrors to the wrong side, so the reader saw
                      the date before the count it belongs to. The count is
                      isolated and the date uses the one explicit 'ar-EG'
                      formatter (C6). */}
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {r.noticesSent > 0
                      ? <><bdi dir="ltr">{fmtNum(r.noticesSent)}</bdi> — آخر: <bdi dir="ltr">{toLocaleDateString(r.lastNoticeAt)}</bdi></>
                      : '—'}
                  </td>
                  <td className="px-3 py-2">
                    {canRecordNotice ? (
                      <button onClick={() => { setNoticeTarget(r.invoiceId); setNoticeError(''); }} className="text-xs text-blue-600 hover:underline">
                        تسجيل إشعار
                      </button>
                    ) : (
                      <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {/* A8: this was a hand-rolled `fixed inset-0 z-50` overlay with a
          `max-w-md p-6` panel and NO height cap and NO `overflow-y-auto`, so
          at 320x568 with the keyboard open the two footer buttons were clipped
          off the bottom. `FormDialog` is `max-h-[85dvh]` with a
          `min-h-0 flex-1 overflow-y-auto` body, a `shrink-0` footer, the modal
          stack, a focus trap, initial focus and Escape — none of which the
          overlay had. Behaviour is unchanged: same state, same handlers, same
          Arabic labels. */}
      <FormDialog
        open={!!noticeTarget}
        onOpenChange={(open) => { if (!open) setNoticeTarget(null); }}
        title="تسجيل إشعار تحصيل"
        description="توثيق إرسال تذكير للعميل — يُحتسب ضمن تاريخ المتابعة."
        onSave={handleRecordNotice}
        saveLabel="تسجيل"
        cancelLabel="إلغاء"
        isLoading={recordNotice.isPending}
        error={noticeError || null}
      >
        {noticeRow && (
          /* Six segments (Latin document number, Arabic customer, a money
             figure, a Latin currency code and two more numerals) were joined
             into ONE text node with em-dashes, so the bidi algorithm had no
             anchors at all and the currency code ended up glued to the next
             word. A two-column <dl> gives each pair its own row and puts every
             numeral in its own `dir="ltr"` isolate. */
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-warm border bg-muted/50 px-3 py-2 text-sm sm:grid-cols-2">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الفاتورة</dt>
              <dd className="min-w-0 truncate font-mono" title={noticeRow.invoiceNumber}><bdi dir="ltr">{noticeRow.invoiceNumber}</bdi></dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">العميل</dt>
              <dd className="min-w-0 truncate" title={noticeRow.customerName}>{noticeRow.customerName}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الرصيد</dt>
              <dd className={`font-mono ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(noticeRow.balance)} {noticeRow.currency}</bdi></dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">أيام التأخير</dt>
              <dd className="font-mono tabular-nums whitespace-nowrap text-end"><bdi dir="ltr">{fmtNum(noticeRow.daysOverdue)}</bdi></dd>
            </div>
          </dl>
        )}
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium leading-snug">القناة</label>
            <select value={channel} onChange={(e) => setChannel(e.target.value as DunningChannel)} className="h-10 w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-1.5 text-sm">
              <option value="email">بريد إلكتروني</option>
              <option value="letter">خطاب</option>
              <option value="call">اتصال</option>
              <option value="visit">زيارة</option>
              <option value="other">أخرى</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium leading-snug">ملاحظات</label>
            <textarea value={noticeNotes} onChange={(e) => setNoticeNotes(e.target.value)} rows={2} className="w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-1.5 text-sm leading-snug" />
          </div>
        </div>
      </FormDialog>
    </div>
  );
}

export function FxExposureTab({ canExport }: { canExport: boolean }) {
  const navigate = useNavigate();
  const [asOfDate, setAsOfDate] = useState(today);
  const { data, isLoading, isError, error, refetch } = useFxExposure(asOfDate);
  const revalue = useFxRevaluation();
  // Posting a revaluation needs accounting:write + accounting:post.
  const { hasPermission } = useAuthStore();
  const canRevalue = hasPermission('accounting:write') && hasPermission('accounting:post');
  const [confirming, setConfirming] = useState(false);
  const [revalueError, setRevalueError] = useState('');
  const [revalueDone, setRevalueDone] = useState('');

  if (isLoading) return <LoadingState />;

  if (isError) return <ReportError error={error} onRetry={() => void refetch()} />;

  const handleRevalue = async () => {
    try {
      const run = await revalue.mutateAsync(asOfDate);
      setRevalueDone(
        `تم ترحيل إعادة التقييم ${run.runNumber} — صافي غير محقق ${fmtCurrency(run.netUnrealized)}.`,
      );
      setConfirming(false);
      setRevalueError('');
    } catch (e) {
      setRevalueError(toUserMessage(e, { fallback: 'فشل الترحيل' }));
    }
  };

  const fmt = fmtCurrency;
  const totalUnrealized = (data ?? []).reduce((s, r) => s + (r.unrealized ?? 0), 0);
  const valuedCount = (data ?? []).filter((r) => r.unrealized != null && Math.abs(r.unrealized) > 0.005).length;
  const skippedCount = (data ?? []).filter((r) => r.unrealized == null).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-semibold">التعرض للعملات ({data?.length ?? 0} فاتورة أجنبية)</h2>
        <div className="flex flex-wrap items-center gap-3">
          {canRevalue && (
            <button onClick={() => { setConfirming(true); setRevalueError(''); setRevalueDone(''); }} className="rounded-warm border px-3 py-1.5 text-sm hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high">
              ترحيل إعادة التقييم
            </button>
          )}
          <AsOfDatePicker value={asOfDate} onChange={setAsOfDate} />
          <ReportExportButton canExport={canExport} getData={() => data && toGovernedReportData(
            data.map((r) => ({ kind: r.kind, invoiceNumber: r.invoiceNumber, counterpartyName: r.counterpartyName, currency: r.currency, foreignBalance: r.foreignBalance, bookedRate: r.bookedRate, currentRate: r.currentRate ?? '', bookedBase: r.bookedBase, currentBase: r.currentBase ?? '', unrealized: r.unrealized ?? '' })),
            [{ key: 'kind', label: 'النوع' }, { key: 'invoiceNumber', label: 'الفاتورة' }, { key: 'counterpartyName', label: 'الطرف' }, { key: 'currency', label: 'العملة' }, { key: 'foreignBalance', label: 'الرصيد الأجنبي' }, { key: 'bookedRate', label: 'السعر المحجوز' }, { key: 'currentRate', label: 'السعر الحالي' }, { key: 'bookedBase', label: 'الأساس المحجوز' }, { key: 'currentBase', label: 'الأساس الحالي' }, { key: 'unrealized', label: 'غير المحقق' }],
            'fx-exposure',
            { reportName: 'تقرير التعرض للعملات', meta: { 'كما في': toInputDate(asOfDate) } },
          )} />
        </div>
      </div>
      <BasisNote text={`الفواتير المفتوحة بعملة أجنبية برصيد مستحق (عملاء: ${statusLabelAr('posted')} / ${statusLabelAr('partially_paid')} / ${statusLabelAr('paid')} — موردون: ${statusLabelAr('matched')} / ${statusLabelAr('posted')} / ${statusLabelAr('partially_paid')} / ${statusLabelAr('paid')}) — تُستبعد المسودات والملغية والعملة المحلية.`} />
      {data && data.length === 0 ? (
        <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا يوجد رصيد مفتوح بعملات أجنبية</p>
      ) : (
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[700px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">النوع</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الفاتورة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الطرف</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الرصيد الأجنبي</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المحجوز</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الحالي</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">غير المحقق</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => (
                <tr key={`${r.kind}-${r.invoiceId}`} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 text-xs">{r.kind === 'AR' ? 'مدينة' : 'دائنة'}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    <button onClick={() => navigate(r.kind === 'AR' ? '/accounting/customer-invoices' : '/accounting/supplier-invoices')} className="text-light-primary dark:text-dark-primary hover:underline" title="فتح قائمة الفواتير">
                      <bdi dir="ltr">{r.invoiceNumber}</bdi>
                    </button>
                  </td>
                  <td className="max-w-[200px] truncate px-3 py-2" title={r.counterpartyName}>{r.counterpartyName}</td>
                  <td className={`px-3 py-2 ${MONEY_CELL}`}><bdi dir="ltr">{fmtCurrency(r.foreignBalance)} {r.currency}</bdi></td>
                  <td className={`px-3 py-2 ${MONEY_CELL}`}>{fmt(r.bookedBase)}</td>
                  <td className={`px-3 py-2 ${MONEY_CELL}`}>{r.currentBase == null ? '—' : fmt(r.currentBase)}</td>
                  <td className={`px-3 py-2 font-medium ${MONEY_CELL} ${r.unrealized == null ? '' : r.unrealized >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>
                    {r.unrealized == null ? 'لا سعر' : fmt(r.unrealized)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td colSpan={6} className="px-3 py-2">إجمالي غير المحقق (تقريبي)</td>
                <td className={`px-3 py-2 font-semibold ${MONEY_CELL}`}>{fmt(totalUnrealized)}</td>
              </tr>
            </tfoot>
          </table>
          <p className="px-3 py-2 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">الموجب على المدينة = ربح غير محقق، وعلى الدائنة = خسارة غير محققة. زر الترحيل ينشئ قيداً إجمالياً واحداً وسجل تشغيل.</p>
        </div>
      )}
      {revalueDone && <p className="text-sm text-emerald-700">{revalueDone}</p>}
      {/* A8: the second hand-rolled overlay, same defect as the dunning dialog —
          no `max-h`, no `overflow-y-auto` on the panel. Migrated to the shared
          `FormDialog`; same state, handlers and labels. */}
      <FormDialog
        open={confirming}
        onOpenChange={(open) => { if (!open) setConfirming(false); }}
        title="ترحيل إعادة التقييم"
        description="سيتم إنشاء قيد إجمالي واحد بالأرباح/الخسائر غير المحققة بتاريخ التقرير. الفواتير نفسها لا تتغير (غير محقق)."
        onSave={handleRevalue}
        saveLabel="تأكيد الترحيل"
        cancelLabel="إلغاء"
        isLoading={revalue.isPending}
        error={revalueError || null}
      >
        <div className="rounded-warm border bg-muted/50 px-3 py-2 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 flex-1 truncate text-light-on-surface-variant dark:text-dark-on-surface-variant">صافي غير المحقق</span>
            <bdi dir="ltr" className={`shrink-0 font-semibold ${MONEY_CELL}`}>{fmt(totalUnrealized)}</bdi>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 flex-1 truncate text-light-on-surface-variant dark:text-dark-on-surface-variant">الفواتير الداخلة</span>
            <span className="shrink-0 whitespace-nowrap text-end font-mono tabular-nums">
              <bdi dir="ltr">{fmtNum(valuedCount)}</bdi> من أصل <bdi dir="ltr">{fmtNum((data ?? []).length)}</bdi>
              {skippedCount > 0 ? <> · بلا سعر: <bdi dir="ltr">{fmtNum(skippedCount)}</bdi> تُستبعد</> : null}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 flex-1 truncate text-light-on-surface-variant dark:text-dark-on-surface-variant">بتاريخ</span>
            <bdi dir="ltr" className="shrink-0 whitespace-nowrap font-mono tabular-nums">{toLocaleDateString(asOfDate)}</bdi>
          </div>
          <p className="mt-1 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">الحسابات المستهدفة: الذمم المدينة/الدائنة مقابل حساب فروق العملة من الإعدادات.</p>
        </div>
      </FormDialog>
    </div>
  );
}

/**
 * Props every accounting report tab accepts. Only the tabs that can act on
 * them use `initialAccountId` (the ledger) and `onDrillDown` (the trial
 * balance); the rest ignore them, which keeps one tab registry type.
 */
export interface AccountingReportTabProps {
  canExport: boolean;
  /** Pre-selects this account in the general ledger (drill-down target). */
  initialAccountId?: string;
  /** Lets a report hand an account to the ledger. */
  onDrillDown?: (accountId: string) => void;
}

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

export function AccountingReportsTab({ canExport }: { canExport: boolean }) {
  const [subTab, setSubTab] = useState<AccountingSubTab>('general-ledger');
  // Cross-tab drill-down: the trial balance can hand one account to the ledger.
  const [drillAccountId, setDrillAccountId] = useState<string | undefined>();
  const ActiveTab = TAB_COMPONENTS[subTab];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 rounded-warm-lg border bg-light-surface-container dark:bg-dark-surface-container-high p-1">
        {ACCOUNTING_SUB_TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setSubTab(tab.key)}
            className={`rounded-warm px-3 py-1.5 text-xs font-medium transition-colors ${
              subTab === tab.key
                ? 'bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface shadow-sm'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-foreground'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <ActiveTab
        canExport={canExport}
        initialAccountId={drillAccountId}
        onDrillDown={(accountId) => {
          setDrillAccountId(accountId);
          setSubTab('general-ledger');
        }}
      />
    </div>
  );
}
