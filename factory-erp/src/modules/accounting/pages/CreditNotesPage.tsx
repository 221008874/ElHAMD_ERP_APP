import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCreditNotes, useCreateCreditNote, usePostCreditNote, useCancelCreditNote } from '../hooks/useCreditNotes';
import { useInvoices } from '../hooks/useInvoices';
import { useCustomerInvoices } from '../hooks/useCustomerInvoices';
import { useSuppliers } from '../hooks/usePayments';
import { useSalesCustomers as useCustomers } from '../../sales/hooks/useSales';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { SelectField } from '../../../components/forms/SelectField';
import { supplierOption, customerOption } from '../../../lib/selectLabels';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { usePostingGate } from '../../../hooks/usePostingGate';
// C15: one numeral system for the whole module — see CustomerInvoicesPage.
import { fmtCurrency } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

/** Row-level post button with WI-2 pre-checks (server posts with entryDate = now). */
function PostCreditNoteButton({ note }: { note: { id: string; direction: 'ap' | 'ar'; taxAmount?: number } }) {
  const postMutation = usePostCreditNote();
  const { toast } = useToast();
  const gate = usePostingGate(note.direction === 'ap' ? 'creditNoteAp' : 'creditNoteAr', {
    entryDate: new Date(),
    hasTax: (note.taxAmount ?? 0) > 0.005,
  });
  const handlePost = async () => {
    try {
      await postMutation.mutateAsync(note.id);
      toast({ type: 'success', title: 'تم الترحيل', description: 'تم ترحيل الإشعار وإنشاء القيد.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الترحيل' }) });
    }
  };
  return (
    <button
      onClick={handlePost}
      disabled={postMutation.isPending || gate.loading || gate.blocked}
      title={gate.issues[0]?.message}
      className="text-xs text-green-600 hover:underline disabled:pointer-events-none disabled:opacity-50"
    >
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

  const [formOpen, setFormOpen] = useState(false);
  const [direction, setDirection] = useState<'ap'|'ar'>('ap');
  const [counterpartyId, setCounterpartyId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState<number>(0);
  const [taxAmount, setTaxAmount] = useState<number>(0);
  const [reason, setReason] = useState('');
  const [notesText, setNotesText] = useState('');
  const [cancelId, setCancelId] = useState<string|null>(null);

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
        reason: reason.trim(),
        notes: notesText || undefined,
      });
      toast({ type: 'success', title: 'تم الإنشاء', description: 'تم إنشاء الإشعار الدائن.' });
      setFormOpen(false);
      setCounterpartyId(''); setInvoiceId(''); setAmount(0); setTaxAmount(0); setReason(''); setNotesText('');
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

  return (
    <EntityPageLayout
      title="الإشعارات الدائنة"
      description="إدارة الإشعارات الدائنة للموردين والعملاء — تقلل الذمم بدون حركة مخزنية"
      actions={
        <button onClick={() => setFormOpen(true)} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          إضافة إشعار
        </button>
      }
    >
      {isLoading ? (
        <p className="text-sm text-muted-foreground">جاري التحميل...</p>
      ) : !notes || notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">لا توجد إشعارات دائنة بعد.</p>
      ) : (
        /* E4 + E2: eleven columns, no `min-w` and nothing hidden at any
           breakpoint — at 320px the browser compressed every column to ~25px
           instead of scrolling. The identity, status, total and action columns
           stay at every width; the rest return at `md` / `lg`. */
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start">الرقم</th>
                <th className="px-3 py-2 text-start">النوع</th>
                <th className="hidden px-3 py-2 text-start md:table-cell">الطرف المقابل</th>
                <th className="px-3 py-2 text-end tabular-nums whitespace-nowrap">المبلغ</th>
                <th className="hidden px-3 py-2 text-end tabular-nums whitespace-nowrap lg:table-cell">الضريبة</th>
                <th className="px-3 py-2 text-end tabular-nums whitespace-nowrap">الإجمالي</th>
                <th className="hidden px-3 py-2 text-start lg:table-cell">الفاتورة المرتبطة</th>
                <th className="hidden max-w-[12rem] px-3 py-2 text-start md:table-cell">السبب</th>
                <th className="hidden px-3 py-2 text-start lg:table-cell">التاريخ</th>
                <th className="px-3 py-2 text-start">الحالة</th>
                <th className="px-3 py-2 text-start">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {notes.map((n) => (
                <tr key={n.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs"><span dir="ltr" className="block max-w-[140px] truncate" title={n.creditNoteNumber}>{n.creditNoteNumber}</span></td>
                  <td className="px-3 py-2 whitespace-nowrap">{n.direction === 'ap' ? 'مورد' : 'عميل'}</td>
                  <td className="hidden max-w-[180px] truncate px-3 py-2 md:table-cell" title={n.counterpartyName}>{n.counterpartyName}</td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{fmtCurrency(n.amount)}</td>
                  <td className="hidden px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap lg:table-cell">{fmtCurrency(n.taxAmount ?? 0)}</td>
                  <td className="px-3 py-2 text-end font-mono font-medium tabular-nums whitespace-nowrap"><bdi dir="ltr">{fmtCurrency(n.total)} {n.currency}</bdi></td>
                  <td className="hidden px-3 py-2 font-mono text-xs lg:table-cell">
                    {n.invoiceId ? (
                      <Link to={n.direction === 'ap' ? '/accounting/supplier-invoices' : '/accounting/customer-invoices'} className="text-primary hover:underline" title={`فتح قائمة الفواتير — ${n.invoiceNumber ?? ''}`}>
                        <bdi dir="ltr">{n.invoiceNumber ?? n.invoiceId}</bdi>
                      </Link>
                    ) : (<bdi dir="ltr">{n.invoiceNumber ?? '-'}</bdi>)}
                  </td>
                  {/* `max-w-[12rem]` replaces the `max-w-48` scale token so the cap
                      and the `truncate` below agree at any zoom level. */}
                  <td className="hidden max-w-[12rem] px-3 py-2 md:table-cell" title={n.notes ? `${n.reason} — ملاحظات: ${n.notes}` : n.reason}>
                    <span className="block truncate">{n.reason}</span>
                    {n.notes && <span className="block truncate text-xs text-muted-foreground">ملاحظات: {n.notes}</span>}
                  </td>
                  <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-muted-foreground lg:table-cell"><bdi dir="ltr">{n.createdAt?.toDate?.()?.toLocaleDateString('ar-EG') ?? '-'}</bdi></td>
                  <td className="px-3 py-2"><StatusBadge status={n.status} /></td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-2">
                      {n.status === 'draft' && (
                        <>
                          <PostCreditNoteButton note={n} />
                          <button onClick={() => setCancelId(n.id)} className="whitespace-nowrap text-xs text-red-600 hover:underline">إلغاء</button>
                        </>
                      )}
                      {n.postedEntryId && (
                        <Link to={`/accounting/journal-entries/${n.postedEntryId}`} className="text-xs text-primary hover:underline">القيد</Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <FormDialog open={formOpen} onOpenChange={setFormOpen} title="إضافة إشعار دائن" description="إشعار يقلل الذمة بدون حركة مخزنية — للمرتجعات المالية وتصحيح الأسعار" onSave={handleCreate} isLoading={createMutation.isPending} size="lg">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="النوع" options={[{ value: 'ap', label: 'مورد (AP)' }, { value: 'ar', label: 'عميل (AR)' }]} value={direction} onChange={(e) => { setDirection(e.target.value as 'ap'|'ar'); setInvoiceId(''); }} />
          <SelectField label="الطرف المقابل" options={counterpartyOptions} value={counterpartyId} onChange={(e) => { setCounterpartyId(e.target.value); setInvoiceId(''); }} placeholder="اختر..." />
          <div className="sm:col-span-2">
            <SelectField label="الفاتورة المرتبطة (اختياري)" options={invoiceOptions} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} placeholder="بدون فاتورة مرتبطة" />
          </div>
          <TextField label="المبلغ الأساسي" type="number" value={String(amount)} onChange={(e) => setAmount(parseFloat(e.target.value) || 0)} />
          <TextField label="الضريبة" type="number" value={String(taxAmount)} onChange={(e) => setTaxAmount(parseFloat(e.target.value) || 0)} />
          <div className="sm:col-span-2 rounded-md bg-muted/50 px-3 py-2 text-sm">
            الإجمالي المتوقع: <span className="font-mono font-medium tabular-nums whitespace-nowrap"><bdi dir="ltr">{fmtCurrency((amount || 0) + (taxAmount || 0))}</bdi></span>
          </div>
          <div className="sm:col-span-2">
            <TextField label="السبب *" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب الإشعار..." />
          </div>
          <div className="sm:col-span-2">
            <TextAreaField label="ملاحظات" value={notesText} onChange={(e) => setNotesText(e.target.value)} />
          </div>
        </div>
      </FormDialog>

      <ConfirmDialog open={!!cancelId} onOpenChange={() => setCancelId(null)} title="إلغاء الإشعار" description={cancelNote ? `سيتم إلغاء الإشعار ${cancelNote.creditNoteNumber} (${cancelNote.direction === 'ap' ? 'مورد' : 'عميل'}: ${cancelNote.counterpartyName}) بمبلغ ${fmtCurrency(cancelNote.total)} ${cancelNote.currency}. الإشعار مسودة ولم يرحل — لن يتأثر أي قيد.` : 'هل تريد إلغاء هذا الإشعار الدائن؟'} confirmLabel="تأكيد الإلغاء" variant="destructive" onConfirm={handleCancel} isLoading={cancelMutation.isPending}>
        {cancelNote && (
          <div className="space-y-1 text-sm">
            <p><span className="text-muted-foreground">السبب: </span>{cancelNote.reason}</p>
            {cancelNote.invoiceNumber && <p><span className="text-muted-foreground">الفاتورة المرتبطة: </span><span className="font-mono text-xs">{cancelNote.invoiceNumber}</span></p>}
          </div>
        )}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
