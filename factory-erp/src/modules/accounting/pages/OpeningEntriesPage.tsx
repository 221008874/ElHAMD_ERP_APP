import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { SelectField } from '../../../components/forms/SelectField';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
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

export default function OpeningEntriesPage() {
  const { data: entries, isLoading } = useOpeningEntries();
  const { data: postingAccounts } = usePostingAccounts();
  const createMutation = useCreateOpeningEntry();
  const postMutation = usePostJournalEntry();
  const reverseMutation = useReverseJournalEntry();
  const { toast } = useToast();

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

  return (
    <EntityPageLayout
      title="قيود افتتاحية"
      description="رصيد ما تملكه وما عليك وما يخص المالك في أول يوم عمل — يرحل إلى قائمة المركز المالي فور الترحيل"
      actions={
        <button
          onClick={() => setFormOpen(true)}
          className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          قيد افتتاحي جديد
        </button>
      }
    >
      {isLoading ? (
        <p className="text-sm text-muted-foreground">جاري التحميل...</p>
      ) : !entries || entries.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <p className="text-sm font-medium">لم تُسجَّل قيود افتتاحية بعد</p>
          <p className="mt-1 text-sm text-muted-foreground">
            ابدأ بقيد افتتاحي واحد بأرصدة بداية النشاط (نقدية، بنوك، مخزون، موردون، رأس المال). بعد ترحيله تظهر
            أرصدته في قائمة المركز المالي وميزان المراجعة.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start">رقم القيد</th>
                <th className="px-3 py-2 text-start">التاريخ</th>
                <th className="px-3 py-2 text-start">البيان</th>
                <th className="px-3 py-2 text-end whitespace-nowrap">إجمالي المدين</th>
                <th className="px-3 py-2 text-end whitespace-nowrap">إجمالي الدائن</th>
                <th className="px-3 py-2 text-start">الحالة</th>
                <th className="px-3 py-2 text-start">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2">
                    <Link
                      to={`/accounting/journal-entries/${entry.id}`}
                      className="font-mono text-xs text-primary hover:underline"
                    >
                      <bdi dir="ltr">{entry.entryNumber}</bdi>
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">
                    <bdi dir="ltr">{toInputDate(entry.entryDate)}</bdi>
                  </td>
                  <td className="max-w-[16rem] truncate px-3 py-2" title={entry.description}>{entry.description || '-'}</td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">
                    <bdi dir="ltr">{fmtCurrency(entry.totalDebit)}</bdi>
                  </td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">
                    <bdi dir="ltr">{fmtCurrency(entry.totalCredit)}</bdi>
                  </td>
                  <td className="px-3 py-2"><StatusBadge status={entry.status} /></td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-3">
                      {entry.status === 'draft' && (
                        <button
                          onClick={() => handlePost(entry.id)}
                          disabled={busyId === entry.id}
                          className="text-xs text-green-600 hover:underline disabled:pointer-events-none disabled:opacity-50"
                        >
                          ترحيل
                        </button>
                      )}
                      {entry.status === 'posted' && (
                        <button
                          onClick={() => { setReverseId(entry.id); setReverseDate(todayInput()); }}
                          disabled={busyId === entry.id}
                          className="text-xs text-orange-600 hover:underline disabled:pointer-events-none disabled:opacity-50"
                        >
                          عكس
                        </button>
                      )}
                      <Link to={`/accounting/journal-entries/${entry.id}`} className="text-xs text-primary hover:underline">
                        عرض
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="تاريخ القيد *" type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
            <TextAreaField label="البيان" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          {eligibleAccounts.length === 0 ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
              لا توجد حسابات ترحيل من مراكز المركز المالي في دليل الحسابات. أضف حسابات أصول أو خصوم أو حقوق ملكية
              قابلة للترحيل أولاً.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="px-3 py-2 text-start">الحساب</th>
                      <th className="px-3 py-2 text-end whitespace-nowrap">الرصيد (مدين موجب / دائن سالب)</th>
                      <th className="w-10 px-3 py-2"><span className="sr-only">إزالة</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => {
                      // An account may appear on only one row (the service enforces
                      // this too), so used accounts are hidden from the other rows.
                      const options = eligibleAccounts
                        .filter((a) => a.id === row.accountId || !usedAccountIds.has(a.id))
                        .map(accountOption);
                      return (
                        <tr key={row.key} className="border-b last:border-b-0">
                          <td className="px-3 py-2">
                            <SelectField
                              ariaLabel={`الحساب — سطر ${index + 1}`}
                              options={options}
                              value={row.accountId}
                              onChange={(e) => setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, accountId: e.target.value } : r)))}
                              placeholder="اختر الحساب..."
                              triggerClassName="w-full"
                            />
                          </td>
                          <td className="px-3 py-2">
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
                          <td className="px-3 py-2 text-center">
                            <button
                              onClick={() => setRows((prev) => (prev.length === 1 ? [newRow()] : prev.filter((r) => r.key !== row.key)))}
                              disabled={rows.length === 1}
                              aria-label={`إزالة السطر ${index + 1}`}
                              className="text-xs text-red-600 hover:underline disabled:pointer-events-none disabled:opacity-40"
                            >
                              إزالة
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t bg-muted/40">
                    <tr>
                      <td className="px-3 py-2 text-start">الإجمالي</td>
                      <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap">
                        <div className="flex justify-between"><span>مدين</span><bdi dir="ltr">{fmtCurrency(totalDebit)}</bdi></div>
                        <div className="flex justify-between"><span>دائن</span><bdi dir="ltr">{fmtCurrency(totalCredit)}</bdi></div>
                        <div className={`mt-1 flex justify-between border-t pt-1 ${isBalanced ? 'text-green-600' : 'text-red-600'}`}>
                          <span>الفرق</span>
                          <bdi dir="ltr">{fmtCurrency(difference)}</bdi>
                        </div>
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>

              <button
                onClick={() => setRows((prev) => [...prev, newRow()])}
                className="text-sm text-primary hover:underline"
              >
                + إضافة سطر
              </button>

              {!isBalanced && rowsWithAmount.length > 0 && (
                <p className="text-xs text-red-600">
                  القيد غير متوازن — يجب أن يتساوى إجمالي المدين مع إجمالي الدائن قبل الحفظ.
                </p>
              )}
              {!canSave && rowsWithAmount.length > 0 && isBalanced && entryDate === '' && (
                <p className="text-xs text-red-600">تاريخ القيد مطلوب.</p>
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
        <div className="space-y-1 text-sm">
          <p className="text-muted-foreground">
            تاريخ العكس يجب أن يقع داخل فترة محاسبية مفتوحة.
          </p>
          <TextField label="تاريخ العكس" type="date" value={reverseDate} onChange={(e) => setReverseDate(e.target.value)} />
        </div>
      </ConfirmDialog>
    </EntityPageLayout>
  );
}