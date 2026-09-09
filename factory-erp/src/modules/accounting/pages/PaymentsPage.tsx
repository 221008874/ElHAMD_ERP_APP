import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuthStore } from '../../../stores/authStore';
import {
  usePayments,
  useCreatePayment,
  usePostPayment,
  useCancelPayment,
  useReversePayment,
  useSuppliers,
  useCustomers,
  usePostingAccounts,
  useInvoicesForPayment,
  paymentMethods,
} from '../hooks/usePayments';
import { paymentFormSchema, type PaymentFormData, type PaymentFormInput } from '../schemas/paymentSchema';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { registerNumber, toInputDate } from '../../../lib/formNumber';
import { useAccountingSettings } from '../hooks/useAccounts';
import type { Payment, PaymentStatus, PaymentDirection, PaymentMethod } from '../../../types/firebase';

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const emptyDefaults = (direction: PaymentDirection): PaymentFormInput => ({
  direction,
  counterpartyId: '',
  paymentDate: todayStr(),
  valueDate: todayStr(),
  method: 'bank_transfer',
  accountId: '',
  currency: 'SAR',
  exchangeRate: 1,
  amount: 0,
  reference: '',
  description: '',
  allocations: [],
});

export default function PaymentsPage() {
  const { hasPermission } = useAuthStore();
  const canCreate = hasPermission('accounting:write') || hasPermission('sales:write') || hasPermission('procurement:write');
  const canManage = hasPermission('accounting:write');
  const canPost = hasPermission('accounting:write') && hasPermission('accounting:post');

  const [search, setSearch] = useState('');
  const [directionFilter, setDirectionFilter] = useState<PaymentDirection | ''>('payable');
  const [statusFilter, setStatusFilter] = useState<PaymentStatus | ''>('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseDate, setReverseDate] = useState<string>(todayStr());
  const [formError, setFormError] = useState<string | null>(null);

  const { data: payments, isLoading, error, refetch } = usePayments({
    search: search || undefined,
    direction: directionFilter || undefined,
    status: statusFilter || undefined,
  });
  const { data: suppliers } = useSuppliers();
  const { data: customers } = useCustomers();
  const { data: postingAccounts } = usePostingAccounts();
  const { data: settings } = useAccountingSettings();
  const baseCurrency = settings?.currency ?? 'SAR';
  const createMutation = useCreatePayment();
  const postMutation = usePostPayment();
  const cancelMutation = useCancelPayment();
  const reverseMutation = useReversePayment();

  const form = useForm<PaymentFormInput, unknown, PaymentFormData>({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: emptyDefaults((directionFilter || 'payable') as PaymentDirection),
  });

  const counterpartyOptions = useMemo(() => {
    if (directionFilter === 'receivable') {
      return customers?.map(c => ({ value: c.id, label: `${c.code} — ${c.name}` })) ?? [];
    }
    return suppliers?.map(s => ({ value: s.id, label: `${s.code} — ${s.name}` })) ?? [];
  }, [suppliers, customers, directionFilter]);

  const accountOptions = useMemo(() =>
    postingAccounts?.map(a => ({ value: a.id, label: `${a.code} — ${a.name}` })) ?? [],
  [postingAccounts]);

  // Outstanding invoices for the allocation picker. Direction follows the form
  // (set from the page filter when the dialog opens); options are narrowed to
  // the chosen counterparty so an allocation can never point at a stranger invoice.
  const payDirection = (form.watch('direction') ?? directionFilter ?? 'payable') as PaymentDirection;
  const { data: outstandingInvoices } = useInvoicesForPayment(payDirection);
  const pickedCounterpartyId = form.watch('counterpartyId') ?? '';
  const invoiceOptions = useMemo(() => {
    const list = (outstandingInvoices ?? []).filter(o => !pickedCounterpartyId || o.counterpartyId === pickedCounterpartyId);
    return list.map(o => ({
      value: o.id,
      label: `${o.invoiceNumber}${o.refNumber !== o.invoiceNumber ? ` / ${o.refNumber}` : ''} — المتبقي ${o.balance.toLocaleString()} ${o.currency}`,
    }));
  }, [outstandingInvoices, pickedCounterpartyId]);

  const handlePickInvoice = useCallback((idx: number, invoiceId: string) => {
    const arr = [...(form.getValues('allocations') ?? [])];
    if (!invoiceId) {
      arr[idx] = { ...arr[idx], invoiceId: '', invoiceNumber: '', supplierId: '', supplierName: '', amountAllocated: 0 };
      form.setValue('allocations', arr);
      return;
    }
    const inv = (outstandingInvoices ?? []).find(o => o.id === invoiceId);
    if (!inv) return;
    const amount = Number(form.getValues('amount') ?? 0);
    const othersTotal = arr.reduce((s, a, i) => (i === idx ? s : s + (Number(a.amountAllocated) || 0)), 0);
    const remaining = amount - othersTotal;
    const suggested = Math.round(Math.min(inv.balance, remaining > 0 ? remaining : inv.balance) * 100) / 100;
    arr[idx] = {
      ...arr[idx],
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      supplierId: inv.counterpartyId,
      supplierName: inv.counterpartyName,
      amountAllocated: suggested,
    };
    form.setValue('allocations', arr);
    // Picking an invoice implies its owner — adopt it when none is chosen yet.
    if (!form.getValues('counterpartyId')) form.setValue('counterpartyId', inv.counterpartyId);
  }, [form, outstandingInvoices]);

  const openCreate = useCallback(() => {
    setEditingId(null);
    setFormError(null);
    form.reset(emptyDefaults((directionFilter || 'payable') as PaymentDirection));
    setFormOpen(true);
  }, [form, directionFilter]);

  const openEdit = useCallback((payment: Payment) => {
    setEditingId(payment.id);
    setFormError(null);
    form.reset({
      direction: payment.direction,
      counterpartyId: payment.counterpartyId,
      paymentDate: toInputDate(payment.paymentDate),
      valueDate: toInputDate(payment.valueDate),
      method: payment.method,
      accountId: payment.accountId,
      currency: payment.currency,
      exchangeRate: payment.exchangeRate ?? 1,
      amount: payment.amount,
      reference: payment.reference ?? '',
      description: payment.description ?? '',
      allocations: payment.allocations.map(a => ({
        invoiceId: a.invoiceId,
        invoiceNumber: a.invoiceNumber,
        supplierId: a.supplierId,
        supplierName: a.supplierName,
        amountAllocated: a.amountAllocated,
      })),
    });
    setFormOpen(true);
  }, [form]);

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = paymentFormSchema.parse(form.getValues());

    try {
      if (editingId) {
        await createMutation.mutateAsync({ id: editingId, data: values });
      } else {
        await createMutation.mutateAsync(values);
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'فشل حفظ الدفعة');
    }
  }, [form, editingId, createMutation]);

  const handlePost = useCallback(async (id: string) => {
    try {
      await postMutation.mutateAsync(id);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'فشل ترحيل الدفعة');
    }
  }, [postMutation]);

  const handleCancel = useCallback((id: string) => {
    setDeleteId(id);
  }, []);

  const handleConfirmCancel = useCallback(async () => {
    if (!deleteId) return;
    try {
      await cancelMutation.mutateAsync(deleteId);
      setDeleteId(null);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'فشل إلغاء الدفعة');
      setDeleteId(null);
    }
  }, [deleteId, cancelMutation]);

  const handleReverse = useCallback((id: string) => {
    setReverseId(id);
    setReverseDate(todayStr());
  }, []);

  const handleConfirmReverse = useCallback(async () => {
    if (!reverseId) return;
    try {
      await reverseMutation.mutateAsync({ id: reverseId, reversalDate: new Date(reverseDate) });
      setReverseId(null);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'فشل عكس الدفعة');
      setReverseId(null);
    }
  }, [reverseId, reverseDate, reverseMutation]);

  const rows = useMemo(() => {
    if (!payments) return [];
    let filtered = payments;
    if (statusFilter) filtered = filtered.filter(p => p.status === statusFilter);
    return filtered.map(p => (
      <div key={p.id} className="flex items-center gap-2 border-b px-3 py-2 text-sm hover:bg-muted/40">
        <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground">{p.paymentNumber}</span>
        <span className="min-w-0 flex-1 truncate">{p.counterpartyName}</span>
        <span className="w-24 shrink-0">{p.direction === 'payable' ? 'دفع' : 'قبض'}</span>
        <span className="w-24 shrink-0">{paymentMethods.find(m => m.value === p.method)?.label ?? p.method}</span>
        <span className="w-24 shrink-0 text-right font-mono">{p.amount.toLocaleString()} {p.currency}</span>
        <span className="w-28 shrink-0">{p.paymentDate.toDate().toLocaleDateString('ar-SA')}</span>
        <StatusBadge status={p.status} />
        <div className="flex shrink-0 justify-end gap-1">
          <button onClick={() => setDetailsId(p.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">عرض</button>
          {canManage && p.status === 'draft' && (
            <>
              <button onClick={() => openEdit(p)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">تعديل</button>
              {canPost && (
                <button onClick={() => handlePost(p.id)} disabled={postMutation.isPending} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-green-600 hover:bg-green-50">ترحيل</button>
              )}
              <button onClick={() => handleCancel(p.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-destructive hover:bg-destructive/10">حذف</button>
            </>
          )}
          {canPost && p.status === 'posted' && (
            <button onClick={() => handleReverse(p.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-orange-600 hover:bg-orange-50">عكس</button>
          )}
        </div>
      </div>
    ));
  }, [payments, statusFilter, canManage, canPost, openEdit, handlePost, handleCancel, handleReverse, postMutation.isPending]);

  const detailsPayment = detailsId ? payments?.find(p => p.id === detailsId) : undefined;
  const detailsFields: DetailField[] = detailsPayment ? [
    { label: 'رقم الدفعة', value: detailsPayment.paymentNumber },
    { label: 'النوع', value: detailsPayment.direction === 'payable' ? 'دفع (مورد)' : 'قبض (عميل)' },
    { label: 'الطرف المقابل', value: detailsPayment.counterpartyName },
    { label: 'تاريخ الدفعة', value: detailsPayment.paymentDate.toDate().toLocaleDateString('ar-SA') },
    { label: 'تاريخ القيمة', value: detailsPayment.valueDate?.toDate().toLocaleDateString('ar-SA') ?? '-' },
    { label: 'طريقة الدفع', value: paymentMethods.find(m => m.value === detailsPayment.method)?.label ?? detailsPayment.method },
    { label: 'الحساب', value: `${detailsPayment.accountCode} — ${detailsPayment.accountName}` },
    { label: 'العملة', value: detailsPayment.currency },
    { label: 'سعر الصرف', value: String(detailsPayment.exchangeRate ?? 1) },
    { label: 'المبلغ', value: `${detailsPayment.amount.toLocaleString()} ${detailsPayment.currency}` },
    { label: 'المبلغ الأساسي', value: `${detailsPayment.baseAmount.toLocaleString()} ${baseCurrency}` },
    { label: 'المرجع', value: detailsPayment.reference ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsPayment.status} /> },
    ...(detailsPayment.postedEntryId ? [{ label: 'قيد اليومية', value: <Link to={`/accounting/journal-entries/${detailsPayment.postedEntryId}`} className="text-primary hover:underline">عرض القيد ←</Link> }] : []),
    { label: 'إجمالي الموزع', value: `${detailsPayment.totalAllocated.toLocaleString()} ${detailsPayment.currency}` },
    { label: 'غير الموزع', value: `${detailsPayment.unallocatedAmount.toLocaleString()} ${detailsPayment.currency}` },
    { label: 'التوزيعات', value: detailsPayment.allocations.map(a => `${a.invoiceNumber}: ${a.amountAllocated}`).join('; ') ?? '-' },
    { label: 'الوصف', value: detailsPayment.description ?? '-' },
  ] : [];

  const mutationLoading = createMutation.isPending || postMutation.isPending || cancelMutation.isPending || reverseMutation.isPending;

  return (
    <EntityPageLayout
      title="المدفوعات"
      description="إدارة مدفوعات الموردين وقبض العملاء، الترحيل والعكس"
      actions={
        <>
          {canCreate && (
            <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
              إضافة دفعة
            </button>
          )}
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث برقم الدفعة أو الطرف المقابل..." className="h-9 w-64 rounded-md border bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" />
        <select value={directionFilter} onChange={e => { setDirectionFilter(e.target.value as PaymentDirection); form.reset(emptyDefaults(e.target.value as PaymentDirection)); }} className="h-9 rounded-md border bg-background px-3 py-2 text-sm">
          <option value="payable">دفع للموردين</option>
          <option value="receivable">قبض من العملاء</option>
        </select>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value as PaymentStatus)} className="h-9 rounded-md border bg-background px-3 py-2 text-sm">
          <option value="">جميع الحالات</option>
          <option value="draft">مسودة</option>
          <option value="posted">مرحل</option>
          <option value="cleared">مصفاة</option>
          <option value="cancelled">ملغي</option>
          <option value="reversed">معكوس</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {isLoading ? (
          <div className="flex items-center justify-center py-16"><div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" /></div>
        ) : error ? (
          <div className="flex items-center justify-between gap-3 px-4 py-8">
            <p className="text-sm text-destructive">{error instanceof Error ? error.message : 'فشل تحميل المدفوعات'}</p>
            <button onClick={() => refetch()} className="inline-flex h-8 items-center justify-center rounded-md border border-input bg-background px-3 text-sm font-medium hover:bg-accent">إعادة المحاولة</button>
          </div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-lg font-semibold">لا توجد مدفوعات</p>
            <p className="mt-1 text-sm text-muted-foreground">ابدأ بإضافة دفعة جديدة.</p>
          </div>
        ) : (
          <div className="max-h-[70vh] overflow-y-auto">
            <div className="grid grid-cols-[auto_1fr_auto_auto_auto_auto_auto_auto_auto] gap-2 px-3 py-2 text-xs font-medium text-muted-foreground border-b bg-muted/50">
              <span className="w-20">رقم الدفعة</span>
              <span>الطرف المقابل</span>
              <span className="w-24">النوع</span>
              <span className="w-24">الطريقة</span>
              <span className="w-24 text-right">المبلغ</span>
              <span className="w-28">التاريخ</span>
              <span className="w-20">الحالة</span>
              <span className="w-48">الإجراءات</span>
            </div>
            {rows}
          </div>
        )}
      </div>

      <FormDialog open={formOpen} onOpenChange={open => { setFormOpen(open); if (!open) { setEditingId(null); setFormError(null); } }} title={editingId ? 'تعديل دفعة' : 'إضافة دفعة'} description="أدخل بيانات الدفعة ووزعها على الفواتير المستحقة" onSave={handleSave} isLoading={mutationLoading} error={formError} size="lg">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="الطرف المقابل" options={counterpartyOptions} value={form.watch('counterpartyId')} onChange={e => form.setValue('counterpartyId', e.target.value)} placeholder="اختر المورد/العميل" />
          <SelectField label="طريقة الدفع" options={paymentMethods} value={form.watch('method')} onChange={e => form.setValue('method', e.target.value as PaymentMethod)} />
          <SelectField label="الحساب" options={accountOptions} value={form.watch('accountId')} onChange={e => form.setValue('accountId', e.target.value)} placeholder="اختر الحساب (نقد/بنك)" />
          <TextField label="العملة" {...form.register('currency')} placeholder="SAR" />
          <TextField label="سعر الصرف" type="number" {...form.register('exchangeRate', registerNumber)} placeholder="1" />
          <TextField label="تاريخ الدفعة" type="date" {...form.register('paymentDate')} />
          <TextField label="تاريخ القيمة" type="date" {...form.register('valueDate')} />
          <TextField label="المبلغ" type="number" {...form.register('amount', registerNumber)} placeholder="0" />
          <TextField label="المرجع" {...form.register('reference')} placeholder="رقم الشيك، مرجع التحويل..." />
        </div>
        <div className="space-y-2">
          <label className="text-sm font-medium">توزيع الدفعة على الفواتير</label>
          <p className="text-sm text-muted-foreground">المجموع يجب أن يساوي مبلغ الدفعة: {form.watch('amount').toLocaleString()} {form.watch('currency')}</p>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {(form.watch('allocations') ?? []).map((alloc, idx) => (
              <div key={alloc.invoiceId ?? idx} className="flex gap-2 p-2 border rounded">
                <SelectField
                  label="الفاتورة"
                  value={alloc.invoiceId ?? ''}
                  onChange={e => handlePickInvoice(idx, e.target.value)}
                  options={alloc.invoiceId && !invoiceOptions.some(o => o.value === alloc.invoiceId)
                    ? [...invoiceOptions, { value: alloc.invoiceId, label: alloc.invoiceNumber ?? alloc.invoiceId }]
                    : invoiceOptions}
                  placeholder="اختر الفاتورة..."
                  className="flex-1"
                />
                <TextField label="المبلغ المخصص" type="number" value={alloc.amountAllocated} onChange={e => { const arr = form.getValues('allocations') ?? []; arr[idx] = { ...arr[idx], amountAllocated: parseFloat(e.target.value) || 0 }; form.setValue('allocations', arr); }} className="w-32" />
                <button type="button" onClick={() => form.setValue('allocations', (form.getValues('allocations') ?? []).filter((_, i) => i !== idx))} className="text-destructive hover:text-destructive/80">حذف</button>
              </div>
            ))}
          </div>
          <button type="button" className="mt-2 text-sm text-primary hover:underline" onClick={() => form.setValue('allocations', [...(form.getValues('allocations') ?? []), { invoiceId: '', invoiceNumber: '', supplierId: '', supplierName: '', amountAllocated: 0 }])}>إضافة توزيع</button>
        </div>
        <TextAreaField label="الوصف" {...form.register('description')} />
      </FormDialog>

      <ConfirmDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)} title="إلغاء الدفعة" description="سيتم إلغاء هذه الدفعة. لا يمكن إلغاء دفعة مرحل." confirmLabel="تأكيد الإلغاء" variant="destructive" onConfirm={handleConfirmCancel} isLoading={cancelMutation.isPending} />

      <ConfirmDialog open={!!reverseId} onOpenChange={() => setReverseId(null)} title="عكس الدفعة" description="سيتم إنشاء قيد عكسي وإلغاء التوزيعات على الفواتير." confirmLabel="عكس" variant="destructive" onConfirm={handleConfirmReverse} isLoading={reverseMutation.isPending}>
        <div className="space-y-2">
          <TextField label="تاريخ العكس" type="date" value={reverseDate} onChange={e => setReverseDate(e.target.value)} />
        </div>
      </ConfirmDialog>

      <DetailsDrawer open={!!detailsId} onOpenChange={() => setDetailsId(null)} title={detailsPayment?.paymentNumber ?? 'تفاصيل الدفعة'} fields={detailsFields} />
    </EntityPageLayout>
  );
}