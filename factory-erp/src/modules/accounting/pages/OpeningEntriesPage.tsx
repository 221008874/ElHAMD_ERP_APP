import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { SelectField } from '../../../components/forms/SelectField';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { useOpeningEntries, useCreateOpeningEntry, usePostJournalEntry, useReverseJournalEntry } from '../hooks/useJournalEntries';
import { usePostingAccounts } from '../hooks/useAccounts';
import { accountOption } from '../../../lib/selectLabels';
import { canCarryOpeningBalance } from '../../../lib/accountCategory';
import { fmtCurrency } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { toInputDate } from '../../../lib/formNumber';

/** Matches the journal validator's own tolerance. */
const TOLERANCE = 0.005;

interface GridRow {
  key: number;
  accountId: string;
  /** Kept as a raw string so a half-typed "-" or "12." survives a keystroke. */
  amount: string;
}

function parseAmount(raw: string): number {
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : 0;
}

/** `yyyy-mm-dd` for today, the default entry date of a new opening entry. */
function todayInput(): string {
  return toInputDate(new Date());
}

/**
 * Synthetic row identity for the grid, so React can keep each row's `<select>`
 * stable when a sibling row is removed. Module-scoped rather than a ref: a ref
 * read during render is what the react-hooks/refs rule forbids, and nothing is
 * derived from the counter besides a key that only has to be unique per list.
 */
let rowKeySequence = 0;
function newRow(): GridRow {
  rowKeySequence += 1;
  return { key: rowKeySequence, accountId: '', amount: '' };
}

/**
 * Warm palette per journal status, applied as a `className` override on
 * `StatusBadge` so the canonical Arabic label keeps carrying the meaning and
 * the colours stay decoration on top of it.
 */
const ENTRY_STATUS_PILL: Record<string, string> = {
  posted:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  draft:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  reversed:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

const primaryButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const rowActionBase =
  'inline-flex min-h-[36px] items-center justify-center whitespace-nowrap rounded-warm px-gutter-sm font-warm-label text-warm-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:focus-visible:ring-dark-primary';

const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function PlusIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function TrashIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  );
}

export default function OpeningEntriesPage() {
  const { data: entries, isLoading } = useOpeningEntries();
  const { data: postingAccounts } = usePostingAccounts();
  const createMutation = useCreateOpeningEntry();
  const postMutation = usePostJournalEntry();
  const reverseMutation = useReverseJournalEntry();
  const { toast } = useToast();
  // The route only requires accounting:read. Creating a draft needs
  // accounting:write, posting/reversing needs accounting:post - the service
  // enforces the same, so the UI must not offer the action without it.
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('accounting:write');
  const canPost = hasPermission('accounting:post');

  const [formOpen, setFormOpen] = useState(false);
  const [entryDate, setEntryDate] = useState(todayInput());
  const [description, setDescription] = useState('رصيد افتتاحي');
  const [rows, setRows] = useState<GridRow[]>([newRow()]);

  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseDate, setReverseDate] = useState(todayInput());
  const [busyId, setBusyId] = useState<string | null>(null);

  /**
   * Only Balance Sheet accounts may be opened. Revenue and expense balances
   * start at zero and are earned during the year, so offering them here would
   * only let the user post something that is always wrong.
   */
  const eligibleAccounts = useMemo(
    () => (postingAccounts ?? []).filter(canCarryOpeningBalance),
    [postingAccounts],
  );

  const rowsWithAmount = useMemo(
    () => rows
      .map((r) => ({ ...r, parsed: parseAmount(r.amount) }))
      .filter((r) => r.accountId !== '' && Math.abs(r.parsed) > TOLERANCE),
    [rows],
  );

  const { totalDebit, totalCredit, difference } = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const r of rowsWithAmount) {
      if (r.parsed > 0) debit += r.parsed;
      else credit += -r.parsed;
    }
    return { totalDebit: debit, totalCredit: credit, difference: debit - credit };
  }, [rowsWithAmount]);

  const usedAccountIds = useMemo(
    () => new Set(rows.map((r) => r.accountId).filter(Boolean)),
    [rows],
  );

  const isBalanced = Math.abs(difference) <= TOLERANCE;
  const canSave = rowsWithAmount.length > 0 && isBalanced && entryDate !== '';

  const resetForm = () => {
    setEntryDate(todayInput());
    setDescription('رصيد افتتاحي');
    setRows([newRow()]);
  };

  const handleSave = async () => {
    if (!entryDate) {
      toast({ type: 'error', title: 'خطأ', description: 'تاريخ القيد مطلوب.' });
      return;
    }
    if (rowsWithAmount.length === 0) {
      toast({ type: 'error', title: 'خطأ', description: 'أدخل رصيداً واحداً على الأقل.' });
      return;
    }
    if (!isBalanced) {
      toast({
        type: 'error',
        title: 'القيد غير متوازن',
        description: `الفرق بين المدين والدائن ${fmtCurrency(Math.abs(difference))} — يجب أن يتساوى الطرفان.`,
      });
      return;
    }
    try {
      await createMutation.mutateAsync({
        entryDate: new Date(`${entryDate}T00:00:00`),
        description: description.trim(),
        lines: rowsWithAmount.map((r) => ({ accountId: r.accountId, amount: r.parsed })),
      });
      toast({ type: 'success', title: 'تم الإنشاء', description: 'تم إنشاء القيد الافتتاحي كمسودة — راجعه ثم رحّله.' });
      setFormOpen(false);
      resetForm();
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء القيد الافتتاحي' }) });
    }
  };

  const handlePost = async (id: string) => {
    setBusyId(id);
    try {
      await postMutation.mutateAsync(id);
      toast({ type: 'success', title: 'تم الترحيل', description: 'تم ترحيل القيد الافتتاحي — ظهرت الأرصدة في قائمة المركز المالي.' });
    } catch (e) {
      toast({ type: 'error', title: 'فشل الترحيل', description: toUserMessage(e, { fallback: 'فشل الترحيل' }) });
    } finally {
      setBusyId(null);
    }
  };

  const handleReverse = async () => {
    if (!reverseId) return;
    if (!reverseDate) {
      toast({ type: 'error', title: 'خطأ', description: 'تاريخ العكس مطلوب.' });
      return;
    }
    setBusyId(reverseId);
    try {
      await reverseMutation.mutateAsync({ id: reverseId, reversalDate: new Date(`${reverseDate}T00:00:00`) });
      toast({ type: 'success', title: 'تم العكس', description: 'تم إنشاء قيد العكس. أنشئ قيداً افتتاحياً جديداً للتصحيح.' });
      setReverseId(null);
    } catch (e) {
      toast({ type: 'error', title: 'فشل العكس', description: toUserMessage(e, { fallback: 'فشل عكس القيد' }) });
    } finally {
      setBusyId(null);
    }
  };

  const entryToReverse = reverseId ? entries?.find((e) => e.id === reverseId) : undefined;
  const isEmpty = !entries || entries.length === 0;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            قيود افتتاحية
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            رصيد ما تملكه وما عليك وما يخص المالك في أول يوم عمل — يرحل إلى قائمة المركز المالي فور الترحيل
          </p>
        </div>
        <button
          type="button"
          onClick={() => setFormOpen(true)}
          disabled={!canWrite}
          title={!canWrite ? 'يتطلب صلاحية تعديل المحاسبة' : undefined}
          className={primaryButton}
        >
          <PlusIcon className="h-5 w-5" />
          <span>قيد افتتاحي جديد</span>
        </button>
      </header>

      {isLoading ? (
        <div className="flex items-center justify-center py-section">
          <div
            role="status"
            aria-label="جارٍ تحميل القيود الافتتاحية"
            className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary"
          />
        </div>
      ) : isEmpty ? (
        /* Empty guidance card */
        <section className="flex flex-col items-center gap-gutter-md rounded-warm-md border-2 border-dashed border-light-outline-variant bg-light-surface-container-low p-gutter-xl text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="flex max-w-lg flex-col gap-1">
            <h2 className="font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">
              لم تُسجَّل قيود افتتاحية بعد
            </h2>
            <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              ابدأ بقيد افتتاحي واحد بأرصدة بداية النشاط (نقدية، بنوك، مخزون، موردون، رأس المال). بعد ترحيله تظهر
              أرصدته في قائمة المركز المالي وميزان المراجعة.
            </p>
          </div>
          <button type="button" onClick={() => setFormOpen(true)} disabled={!canWrite} title={!canWrite ? 'يتطلب صلاحية تعديل المحاسبة' : undefined} className={primaryButton}>
            <PlusIcon className="h-5 w-5" />
            <span>إنشاء أول قيد افتتاحي</span>
          </button>
        </section>
      ) : (
        /* Entries table */
        <section
          aria-label="جدول القيود الافتتاحية"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse" aria-label="جدول القيود الافتتاحية">
              <caption className="sr-only">جدول القيود الافتتاحية</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <tr className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start">رقم القيد</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start">التاريخ</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start">البيان</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-end">إجمالي المدين</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-end">إجمالي الدائن</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start">الحالة</th>
                  <th
                    scope="col"
                    className="sticky end-0 z-20 whitespace-nowrap border-s border-light-outline-variant bg-light-surface-container px-gutter-md py-gutter-md text-start dark:border-dark-outline-variant dark:bg-dark-surface-container"
                  >
                    إجراءات
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {entries.map((entry) => (
                  <tr
                    key={entry.id}
                    className="group transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                  >
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md">
                      <Link
                        to={`/accounting/journal-entries/${entry.id}`}
                        className="font-warm-mono text-warm-mono-md text-light-primary hover:underline dark:text-dark-primary"
                      >
                        <bdi dir="ltr">{entry.entryNumber}</bdi>
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md font-warm-mono text-warm-mono-sm">
                      <bdi dir="ltr">{toInputDate(entry.entryDate)}</bdi>
                    </td>
                    <td className="max-w-[16rem] truncate px-gutter-md py-gutter-md font-warm-body text-warm-body-md" title={entry.description}>
                      {entry.description || '-'}
                    </td>
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md text-end font-warm-mono text-warm-mono-md tabular-nums">
                      <bdi dir="ltr">{fmtCurrency(entry.totalDebit)}</bdi>
                    </td>
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md text-end font-warm-mono text-warm-mono-md tabular-nums">
                      <bdi dir="ltr">{fmtCurrency(entry.totalCredit)}</bdi>
                    </td>
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md">
                      <StatusBadge status={entry.status} className={ENTRY_STATUS_PILL[entry.status] ?? ''} />
                    </td>
                    <td className="sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-gutter-md group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container">
                      <div className="flex flex-wrap items-center gap-1">
                        {entry.status === 'draft' && canPost && (
                          <button
                            type="button"
                            onClick={() => handlePost(entry.id)}
                            disabled={busyId === entry.id}
                            className={`${rowActionBase} text-light-success hover:bg-light-success-container/40 dark:text-dark-success dark:hover:bg-dark-success-container/40`}
                          >
                            ترحيل
                          </button>
                        )}
                        {entry.status === 'posted' && canPost && (
                          <button
                            type="button"
                            onClick={() => { setReverseId(entry.id); setReverseDate(todayInput()); }}
                            disabled={busyId === entry.id}
                            className={`${rowActionBase} text-light-warning hover:bg-light-warning-container/40 dark:text-dark-warning dark:hover:bg-dark-warning-container/40`}
                          >
                            عكس
                          </button>
                        )}
                        <Link
                          to={`/accounting/journal-entries/${entry.id}`}
                          className={`${rowActionBase} text-light-primary hover:bg-light-primary/10 dark:text-dark-primary dark:hover:bg-dark-primary/15`}
                        >
                          عرض
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <FormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) resetForm(); }}
        title="قيد افتتاحي جديد"
        description="أدخل رصيد كل حساب في أول يوم عمل. موجب = مدين، سالب = دائن."
        onSave={handleSave}
        isLoading={createMutation.isPending}
        size="lg"
      >
        <div className="flex flex-col gap-gutter-md">
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
            <TextField label="تاريخ القيد *" type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
            <div className="sm:col-span-2">
              <TextAreaField label="البيان" value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </div>

          <div className="rounded-warm bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
            أدخل المبلغ بقيمة <strong>موجبة</strong> للمدين (+) وقيمة <strong>سالبة</strong> للدائن (−).
          </div>

          {eligibleAccounts.length === 0 ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-warm border border-light-warning/40 bg-light-warning-container/60 p-gutter-md font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container/60 dark:text-dark-on-warning-container"
            >
              <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
              <span>
                لا توجد حسابات ترحيل من مراكز المركز المالي في دليل الحسابات. أضف حسابات أصول أو خصوم أو حقوق ملكية
                قابلة للترحيل أولاً.
              </span>
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-warm border border-light-outline-variant dark:border-dark-outline-variant">
                <table className="w-full min-w-[520px] border-collapse" aria-label="بنود القيد الافتتاحي">
                  <thead className="bg-light-surface-container font-warm-label text-warm-label-sm dark:bg-dark-surface-container">
                    <tr>
                      <th scope="col" className="px-gutter-sm py-2 text-start">الحساب</th>
                      <th scope="col" className="whitespace-nowrap px-gutter-sm py-2 text-end">الرصيد (مدين موجب / دائن سالب)</th>
                      <th scope="col" className="w-10 px-gutter-sm py-2"><span className="sr-only">إزالة</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                    {rows.map((row, index) => {
                      // An account may appear on only one row (the service enforces
                      // this too), so used accounts are hidden from the other rows.
                      const options = eligibleAccounts
                        .filter((a) => a.id === row.accountId || !usedAccountIds.has(a.id))
                        .map(accountOption);
                      return (
                        <tr key={row.key}>
                          <td className="px-gutter-sm py-2">
                            <SelectField
                              ariaLabel={`الحساب — سطر ${index + 1}`}
                              options={options}
                              value={row.accountId}
                              onChange={(e) => setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, accountId: e.target.value } : r)))}
                              placeholder="اختر الحساب..."
                              triggerClassName="w-full"
                            />
                          </td>
                          <td className="px-gutter-sm py-2">
                            <TextField
                              aria-label={`الرصيد — سطر ${index + 1}`}
                              type="number"
                              step="0.01"
                              value={row.amount}
                              onChange={(e) => setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, amount: e.target.value } : r)))}
                              className="text-end font-mono tabular-nums"
                              placeholder="0.00"
                            />
                          </td>
                          <td className="px-gutter-sm py-2 text-center">
                            <button
                              type="button"
                              onClick={() => setRows((prev) => (prev.length === 1 ? [newRow()] : prev.filter((r) => r.key !== row.key)))}
                              disabled={rows.length === 1}
                              aria-label={`إزالة السطر ${index + 1}`}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-warm text-light-error transition-colors hover:bg-light-error-container/40 disabled:pointer-events-none disabled:opacity-40 dark:text-dark-error dark:hover:bg-dark-error-container/40"
                            >
                              <TrashIcon className="h-5 w-5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setRows((prev) => [...prev, newRow()])}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                >
                  <PlusIcon className="h-4 w-4" />
                  <span>إضافة سطر</span>
                </button>
              </div>

              {/* Live totals strip */}
              <div className="grid grid-cols-1 gap-gutter-md rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md sm:grid-cols-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <div>
                  <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    إجمالي المدين
                  </div>
                  <div className="font-warm-mono text-warm-title-md tabular-nums" dir="ltr">
                    {fmtCurrency(totalDebit)}
                  </div>
                </div>
                <div>
                  <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    إجمالي الدائن
                  </div>
                  <div className="font-warm-mono text-warm-title-md tabular-nums" dir="ltr">
                    {fmtCurrency(totalCredit)}
                  </div>
                </div>
                <div>
                  <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    الفرق
                  </div>
                  <div
                    className={`font-warm-mono text-warm-title-md tabular-nums ${
                      isBalanced
                        ? 'text-light-success dark:text-dark-success'
                        : 'text-light-error dark:text-dark-error'
                    }`}
                    dir="ltr"
                  >
                    {fmtCurrency(difference)}
                  </div>
                </div>
              </div>

              {!isBalanced && rowsWithAmount.length > 0 && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-warm border border-light-error/40 bg-light-error-container p-3 font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
                >
                  <AlertIcon className="h-5 w-5 shrink-0" />
                  <span>القيد غير متوازن! يجب أن يتساوى إجمالي المدين مع إجمالي الدائن (الفرق = 0.00) قبل الحفظ.</span>
                </div>
              )}
              {!canSave && rowsWithAmount.length > 0 && isBalanced && entryDate === '' && (
                <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                  تاريخ القيد مطلوب.
                </p>
              )}
            </>
          )}
        </div>
      </FormDialog>

      <ConfirmDialog
        open={!!reverseId}
        onOpenChange={() => setReverseId(null)}
        title="عكس القيد الافتتاحي"
        description={entryToReverse
          ? `سيتم إنشاء قيد عكسي للقيد ${entryToReverse.entryNumber}. القيد الافتتاحي المرحّل لا يُعدَّل — التصحيح يتم بقيد افتتاحي جديد.`
          : 'سيتم إنشاء قيد عكسي. القيد الافتتاحي المرحّل لا يُعدَّل — التصحيح يتم بقيد افتتاحي جديد.'}
        confirmLabel="تأكيد العكس"
        variant="destructive"
        onConfirm={handleReverse}
        isLoading={reverseMutation.isPending}
      >
        <div className="flex flex-col gap-gutter-md">
          <div className="flex items-start gap-2 rounded-warm border border-light-warning/40 bg-light-warning-container/60 p-gutter-md font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container/60 dark:text-dark-on-warning-container">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
            <span>تاريخ العكس يجب أن يقع داخل فترة محاسبية مفتوحة.</span>
          </div>
          <TextField label="تاريخ العكس" type="date" value={reverseDate} onChange={(e) => setReverseDate(e.target.value)} />
        </div>
      </ConfirmDialog>
    </div>
  );
}
