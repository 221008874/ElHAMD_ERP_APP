import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, CheckCircle2, Inbox, Plus, ScrollText } from 'lucide-react';
import { useCreditNotes, useCreateCreditNote, usePostCreditNote, useCancelCreditNote } from '../hooks/useCreditNotes';
import { useInvoices } from '../hooks/useInvoices';
import { useCustomerInvoices } from '../hooks/useCustomerInvoices';
import { useSuppliers } from '../hooks/usePayments';
import { useSalesCustomers as useCustomers } from '../../sales/hooks/useSales';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { SelectField } from '../../../components/forms/SelectField';
import { supplierOption, customerOption } from '../../../lib/selectLabels';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { useAuthStore } from '../../../stores/authStore';
import { toInputDate } from '../../../lib/formNumber';
// C15: one numeral system for the whole module — see CustomerInvoicesPage.
import { fmtCurrency } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

/* ── Warm design-system class shorthands (see docs/STITCH_WARM_UI_CONVENTIONS.md) ── */
const BTN_PRIMARY =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const CARD =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';
const TABLE_HEAD =
  'bg-light-surface-container font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';
const ROW_DIVIDER = 'border-b border-light-outline-variant last:border-0 dark:border-dark-outline-variant';
const ROW_HOVER = 'transition-colors duration-100 hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container/60';
const TH = 'whitespace-nowrap px-4 py-3 text-start';
const TD = 'whitespace-nowrap px-4 py-3';
const NUM = 'font-warm-mono tabular-nums';

const POSTED_PILL =
  'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container';
const DRAFT_PILL =
  'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container';
const CANCELLED_PILL =
  'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';

/** Row-level post button with WI-2 pre-checks (server posts with entryDate = now). */
function PostCreditNoteButton({ note }: { note: { id: string; direction: 'ap' | 'ar'; taxAmount?: number } }) {
  const postMutation = usePostCreditNote();
  const { toast } = useToast();
  const { hasPermission } = useAuthStore();
  const gate = usePostingGate(note.direction === 'ap' ? 'creditNoteAp' : 'creditNoteAr', {
    entryDate: new Date(),
    hasTax: (note.taxAmount ?? 0) > 0.005,
  });
  // The service requires accounting:write + accounting:post; hiding the
  // action without them avoids a click that can only fail.
  const canPost = hasPermission('accounting:write') && hasPermission('accounting:post');
  const handlePost = async () => {
    try {
      await postMutation.mutateAsync(note.id);
      toast({ type: 'success', title: 'تم الترحيل', description: 'تم ترحيل الإشعار وإنشاء القيد.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الترحيل' }) });
    }
  };
  if (!canPost) return null;
  return (
    <button
      onClick={handlePost}
      disabled={postMutation.isPending || gate.loading || gate.blocked}
      title={gate.issues[0]?.message}
      className="inline-flex min-h-8 items-center justify-center gap-1 rounded-warm px-2 font-warm-label text-warm-label-sm text-light-success transition-colors duration-100 hover:bg-light-success-container/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-success disabled:pointer-events-none disabled:opacity-50 dark:text-dark-success dark:hover:bg-dark-success-container/40 dark:focus-visible:ring-dark-success"
    >
      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
      ترحيل
    </button>
  );
}

export default function CreditNotesPage() {
  const { data: notes, isLoading } = useCreditNotes();
  const createMutation = useCreateCreditNote();
  const cancelMutation = useCancelCreditNote();
  const { data: suppliers } = useSuppliers();
  const { data: customers } = useCustomers();
  const { toast } = useToast();
  const { hasPermission } = useAuthStore();
  // Creating/cancelling a credit note is a sales or procurement write
  // depending on its direction (the service checks exactly this).
  const canWriteAp = hasPermission('procurement:write');
  const canWriteAr = hasPermission('sales:write');
  const canWriteDirection = (direction: 'ap' | 'ar') => (direction === 'ap' ? canWriteAp : canWriteAr);

  const [formOpen, setFormOpen] = useState(false);
  const [direction, setDirection] = useState<'ap' | 'ar'>('ap');
  const [counterpartyId, setCounterpartyId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState<number>(0);
  const [taxAmount, setTaxAmount] = useState<number>(0);
  const [creditDate, setCreditDate] = useState<string>(() => toInputDate(new Date()));
  const [currency, setCurrency] = useState<string>('');
  const [exchangeRate, setExchangeRate] = useState<string>('');
  const [reason, setReason] = useState('');
  const [notesText, setNotesText] = useState('');
  const [cancelId, setCancelId] = useState<string | null>(null);

  const { data: supplierInvoices } = useInvoices();
  const { data: customerInvoices } = useCustomerInvoices();
  const invoiceOptions = useMemo(() => {
    const list = direction === 'ap' ? supplierInvoices?.data ?? [] : customerInvoices?.data ?? [];
    return [
      { value: '', label: 'بدون فاتورة مرتبطة' },
      ...list
        .filter((inv) => !counterpartyId || (direction === 'ap'
          ? (inv as { supplierId?: string }).supplierId === counterpartyId
          : (inv as { customerId?: string }).customerId === counterpartyId))
        .map((inv) => ({ value: inv.id, label: `${inv.invoiceNumber} — ${fmtCurrency(inv.total)} ${inv.currency}` })),
    ];
  }, [direction, counterpartyId, supplierInvoices, customerInvoices]);

  const cancelNote = cancelId ? notes?.find((n) => n.id === cancelId) : undefined;

  const counterpartyOptions = useMemo(() => {
    if (direction === 'ar') return customers?.map((c: { id: string; code: string; name: string }) => customerOption({ id: c.id, code: c.code, name: c.name })) ?? [];
    return suppliers?.map((s: { id: string; code: string; name: string }) => supplierOption({ id: s.id, code: s.code, name: s.name })) ?? [];
  }, [direction, customers, suppliers]);

  const handleCreate = async () => {
    if (!counterpartyId || !(amount > 0) || !reason.trim()) {
      toast({ type: 'error', title: 'خطأ', description: 'الطرف المقابل والمبلغ والسبب مطلوبة.' });
      return;
    }
    try {
      await createMutation.mutateAsync({
        direction,
        counterpartyId,
        invoiceId: invoiceId || undefined,
        amount,
        taxAmount: taxAmount || undefined,
        // The note's own economic date and denomination. Without them it posted
        // on today's date, in base currency, even against a foreign invoice.
        creditDate: creditDate ? new Date(`${creditDate}T00:00:00`) : undefined,
        currency: currency.trim() || undefined,
        exchangeRate: exchangeRate.trim() ? Number(exchangeRate) : undefined,
        reason: reason.trim(),
        notes: notesText || undefined,
      });
      toast({ type: 'success', title: 'تم الإنشاء', description: 'تم إنشاء الإشعار الدائن.' });
      setFormOpen(false);
      setCounterpartyId(''); setInvoiceId(''); setAmount(0); setTaxAmount(0); setReason(''); setNotesText('');
      setCreditDate(toInputDate(new Date())); setCurrency(''); setExchangeRate('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإنشاء' }) });
    }
  };

  const handleCancel = async () => {
    if (!cancelId) return;
    try {
      await cancelMutation.mutateAsync(cancelId);
      setCancelId(null);
      toast({ type: 'success', title: 'تم الإلغاء', description: 'تم إلغاء الإشعار.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإلغاء' }) });
    }
  };

  const statusPill = (status: string) =>
    status === 'posted' ? POSTED_PILL : status === 'draft' ? DRAFT_PILL : CANCELLED_PILL;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            الإشعارات الدائنة
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة إشعارات الخصم والمرتجعات المرتبطة بفواتير العملاء والموردين
          </p>
        </div>
        <button
          type="button"
          onClick={() => setFormOpen(true)}
          disabled={!canWriteAp && !canWriteAr}
          title={!canWriteAp && !canWriteAr ? 'يتطلب صلاحية تعديل المبيعات أو المشتريات' : undefined}
          className={BTN_PRIMARY}
        >
          <Plus className="h-5 w-5" aria-hidden="true" />
          <span>إضافة إشعار</span>
        </button>
      </header>

      {isLoading ? (
        <div className="flex items-center justify-center py-section">
          <div
            role="status"
            aria-label="جارٍ تحميل الإشعارات الدائنة"
            className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary"
          />
        </div>
      ) : !notes || notes.length === 0 ? (
        <div className={`${CARD} flex flex-col items-center gap-gutter-sm p-section text-center`}>
          <Inbox className="h-6 w-6 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
          <p className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
            لا توجد إشعارات دائنة بعد
          </p>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            أنشئ إشعاراً دائناً لتقليل الذمم دون حركة مخزنية.
          </p>
        </div>
      ) : (
        /* E4 + E2: eleven columns, no `min-w` and nothing hidden at any
           breakpoint — at 320px the browser compressed every column to ~25px
           instead of scrolling. The identity, status, total and action columns
           stay at every width; the rest return at `md` / `lg`. */
        <section className={`${CARD} overflow-hidden`} aria-label="قائمة الإشعارات الدائنة">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-start text-warm-body-md">
              <thead className={`${TABLE_HEAD} border-b border-light-outline-variant dark:border-dark-outline-variant`}>
                <tr>
                  <th className={TH}>الرقم</th>
                  <th className={TH}>النوع</th>
                  <th className={`${TH} hidden md:table-cell`}>الطرف المقابل</th>
                  <th className={`${TH} text-end tabular-nums`}>المبلغ</th>
                  <th className={`${TH} hidden text-end tabular-nums lg:table-cell`}>الضريبة</th>
                  <th className={`${TH} text-end tabular-nums`}>الإجمالي</th>
                  <th className={`${TH} hidden lg:table-cell`}>الفاتورة المرتبطة</th>
                  <th className={`${TH} hidden max-w-[12rem] md:table-cell`}>السبب</th>
                  <th className={`${TH} hidden lg:table-cell`}>التاريخ</th>
                  <th className={TH}>الحالة</th>
                  <th className={`${TH} sticky left-0 bg-light-surface-container dark:bg-dark-surface-container`}>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {notes.map((n) => (
                  <tr key={n.id} className={`${ROW_DIVIDER} ${ROW_HOVER}`}>
                    <td className={`${TD} font-warm-mono text-warm-mono-sm`}>
                      <span dir="ltr" className="block max-w-[140px] truncate" title={n.creditNoteNumber}>{n.creditNoteNumber}</span>
                    </td>
                    <td className={`${TD} font-warm-body text-warm-body-sm`}>{n.direction === 'ap' ? 'مورد' : 'عميل'}</td>
                    <td className={`${TD} hidden max-w-[180px] truncate font-warm-label text-warm-label-md md:table-cell`} title={n.counterpartyName}>{n.counterpartyName}</td>
                    <td className={`${TD} text-end ${NUM}`}>{fmtCurrency(n.amount)}</td>
                    <td className={`${TD} hidden text-end ${NUM} lg:table-cell`}>{fmtCurrency(n.taxAmount ?? 0)}</td>
                    <td className={`${TD} text-end font-warm-mono text-warm-mono-md font-medium tabular-nums`}>
                      <bdi dir="ltr">{fmtCurrency(n.total)} {n.currency}</bdi>
                    </td>
                    <td className={`${TD} hidden font-warm-mono text-warm-mono-sm lg:table-cell`}>
                      {n.invoiceId ? (
                        <Link
                          to={n.direction === 'ap' ? '/accounting/supplier-invoices' : '/accounting/customer-invoices'}
                          className="text-light-primary hover:underline dark:text-dark-primary"
                          title={`فتح قائمة الفواتير — ${n.invoiceNumber ?? ''}`}
                        >
                          <bdi dir="ltr">{n.invoiceNumber ?? n.invoiceId}</bdi>
                        </Link>
                      ) : (<bdi dir="ltr">{n.invoiceNumber ?? '-'}</bdi>)}
                    </td>
                    {/* `max-w-[12rem]` replaces the `max-w-48` scale token so the cap
                        and the `truncate` below agree at any zoom level. */}
                    <td className={`${TD} hidden max-w-[12rem] md:table-cell`} title={n.notes ? `${n.reason} — ملاحظات: ${n.notes}` : n.reason}>
                      <span className="block truncate">{n.reason}</span>
                      {n.notes && <span className="block truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">ملاحظات: {n.notes}</span>}
                    </td>
                    <td className={`${TD} hidden font-warm-mono text-warm-mono-sm text-light-on-surface-variant lg:table-cell dark:text-dark-on-surface-variant`}>
                      <bdi dir="ltr">{n.createdAt?.toDate?.()?.toLocaleDateString('ar-EG') ?? '-'}</bdi>
                    </td>
                    <td className={TD}>
                      <StatusBadge status={n.status} className={statusPill(n.status)} />
                    </td>
                    <td className={`${TD} sticky left-0 bg-light-surface-container-lowest dark:bg-dark-surface-container-low`}>
                      <div className="flex flex-wrap items-center gap-1">
                        {n.status === 'draft' && (
                          <>
                            <PostCreditNoteButton note={n} />
                            {canWriteDirection(n.direction) && (
                              <button
                                type="button"
                                onClick={() => setCancelId(n.id)}
                                className="inline-flex min-h-8 items-center justify-center gap-1 rounded-warm px-2 font-warm-label text-warm-label-sm text-light-error transition-colors duration-100 hover:bg-light-error-container/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:text-dark-error dark:hover:bg-dark-error-container/40 dark:focus-visible:ring-dark-error"
                              >
                                <Ban className="h-4 w-4" aria-hidden="true" />
                                إلغاء
                              </button>
                            )}
                          </>
                        )}
                        {n.postedEntryId && (
                          <Link
                            to={`/accounting/journal-entries/${n.postedEntryId}`}
                            className="inline-flex min-h-8 items-center justify-center gap-1 rounded-warm px-2 font-warm-label text-warm-label-sm text-light-primary transition-colors duration-100 hover:bg-light-primary/10 dark:text-dark-primary dark:hover:bg-dark-primary/15"
                          >
                            <ScrollText className="h-4 w-4" aria-hidden="true" />
                            القيد
                          </Link>
                        )}
                        {n.status !== 'draft' && !n.postedEntryId && (
                          <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Create credit note dialog */}
      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="إضافة إشعار دائن"
        description="إشعار يقلل الذمة بدون حركة مخزنية — للمرتجعات المالية وتصحيح الأسعار"
        onSave={handleCreate}
        isLoading={createMutation.isPending}
        size="lg"
      >
        <div className="grid gap-gutter-md sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">النوع</span>
            <div role="group" aria-label="النوع" className="flex gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-low p-1 dark:border-dark-outline-variant dark:bg-dark-surface-container">
              {([['ap', 'إشعار مورد'], ['ar', 'إشعار عميل']] as const).map(([value, label]) => {
                const selected = direction === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => { setDirection(value); setInvoiceId(''); }}
                    className={`min-h-10 flex-1 rounded-warm px-3 font-warm-label text-warm-label-md transition-colors duration-100 ${
                      selected
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <SelectField label="الطرف المقابل" options={counterpartyOptions} value={counterpartyId} onChange={(e) => { setCounterpartyId(e.target.value); setInvoiceId(''); }} placeholder="اختر..." />
          <div className="sm:col-span-2">
            <SelectField
              label="الفاتورة المرتبطة (اختياري)"
              options={invoiceOptions}
              value={invoiceId}
              onChange={(e) => {
                const value = e.target.value;
                setInvoiceId(value);
                // Adopt the invoice's denomination so the credit reduces a
                // balance measured in the SAME unit.
                const inv = (direction === 'ap' ? supplierInvoices?.data : customerInvoices?.data)
                  ?.find((i) => i.id === value) as { currency?: string; exchangeRate?: number } | undefined;
                if (inv?.currency) setCurrency(inv.currency);
                if (inv?.exchangeRate != null) setExchangeRate(String(inv.exchangeRate));
              }}
              placeholder="بدون فاتورة مرتبطة"
            />
          </div>
          <TextField label="تاريخ الإشعار" type="date" value={creditDate} onChange={(e) => setCreditDate(e.target.value)} />
          <TextField label="العملة" value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="عملة الشركة" />
          <TextField label="سعر الصرف" type="number" value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} placeholder="1" hint="مطلوب فقط لعملة أجنبية" />
          <TextField label="المبلغ الأساسي" type="number" value={String(amount)} onChange={(e) => setAmount(parseFloat(e.target.value) || 0)} />
          <TextField label="الضريبة" type="number" value={String(taxAmount)} onChange={(e) => setTaxAmount(parseFloat(e.target.value) || 0)} />
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-warm border border-light-secondary/40 bg-light-secondary-container/40 px-gutter-md py-2 dark:bg-dark-secondary-container/30 sm:col-span-2">
            <span className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">الإجمالي المتوقع للإشعار:</span>
            <span className="font-warm-mono text-warm-title-lg tabular-nums text-light-on-surface dark:text-dark-on-surface" dir="ltr">
              {fmtCurrency((amount || 0) + (taxAmount || 0))}
            </span>
          </div>
          <div className="sm:col-span-2">
            <TextField label="السبب *" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب الإشعار..." />
          </div>
          <div className="sm:col-span-2">
            <TextAreaField label="ملاحظات" value={notesText} onChange={(e) => setNotesText(e.target.value)} />
          </div>
        </div>
      </FormDialog>

      {/* Cancel confirm */}
      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="تأكيد إلغاء الإشعار الدائن"
        description={cancelNote ? `سيتم إلغاء الإشعار ${cancelNote.creditNoteNumber} (${cancelNote.direction === 'ap' ? 'مورد' : 'عميل'}: ${cancelNote.counterpartyName}) بمبلغ ${fmtCurrency(cancelNote.total)} ${cancelNote.currency}. الإشعار مسودة ولم يرحل — لن يتأثر أي قيد.` : 'هل تريد إلغاء هذا الإشعار الدائن؟'}
        confirmLabel="تأكيد الإلغاء"
        variant="destructive"
        onConfirm={handleCancel}
        isLoading={cancelMutation.isPending}
      >
        {cancelNote && (
          <div className="flex flex-col gap-1 font-warm-body text-warm-body-sm">
            <p><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">السبب: </span>{cancelNote.reason}</p>
            {cancelNote.invoiceNumber && <p><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الفاتورة المرتبطة: </span><span className="font-warm-mono text-warm-mono-sm"><bdi dir="ltr">{cancelNote.invoiceNumber}</bdi></span></p>}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
