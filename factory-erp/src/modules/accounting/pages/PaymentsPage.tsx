import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuthStore } from '../../../stores/authStore';
import {
  usePayments,
  useCreatePayment,
  useUpdatePayment,
  usePostPayment,
  useCancelPayment,
  useReversePayment,
  useApplyAdvance,
  useMarkCleared,
  useMarkBounced,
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
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { DocPrintDialog } from '../../../components/feedback/DocPrintDialog';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { registerNumber, toInputDate } from '../../../lib/formNumber';
import { useBaseCurrency } from '../../../hooks/useBaseCurrency';
import { supplierOption, customerOption, accountOption, invoiceAllocationOption } from '../../../lib/selectLabels';
// C15: one numeral system for the whole module — see CustomerInvoicesPage.
import { fmtCurrency, fmtNum, toDateSafe } from '../../../lib/arLocale';
import { toDateInputValue, daysBetween, tryToMillis } from '../../../services/dateCompatibility';
import type { Payment, PaymentStatus, PaymentDirection, PaymentMethod } from '../../../types/firebase';

const paymentColumnHelper = createColumnHelper<Payment>();
import { useToast } from '../../../components/feedback/toast/Toast';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { DocumentChain } from '../../../components/documents/DocumentChain';
import { toUserMessage } from '../../../lib/errorMessages';

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Row-level post button with WI-2 pre-checks (server posts on paymentDate). */
function PostPaymentButton({ payment }: { payment: Payment }) {
  const postMutation = usePostPayment();
  const { toast } = useToast();
  const gate = usePostingGate('payment', {
    entryDate: payment.paymentDate?.toDate?.() ?? null,
    extraAccounts: [{ id: payment.accountId, label: 'حساب الدفعة' }],
    extraRequiredFields: [
      // PaymentService resolves the cash/bank leg from the method: it requires
      // `defaultCashAccountId` for a cash payment and `defaultBankAccountId`
      // otherwise, and throws "Payment account must be configured" when the
      // resolved one is missing. `FLOW_REQUIREMENTS.payment` declares neither
      // (the leg is method-dependent, so it cannot be a static list), which left
      // the button enabled and the failure arriving only after the user committed
      // to the post. Declaring the one that applies here makes the gate agree
      // with the server instead of pre-empting it.
      payment.method === 'cash' ? 'defaultCashAccountId' : 'defaultBankAccountId',
      payment.direction === 'payable' ? 'defaultPayablesAccountId' : 'defaultReceivablesAccountId',
    ],
  });
  const handlePost = async () => {
    try {
      await postMutation.mutateAsync(payment.id);
      toast({ type: 'success', title: 'تم الترحيل', description: 'تم ترحيل الدفعة وإنشاء القيد.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل ترحيل الدفعة' }) });
    }
  };
  return (
    <button
      onClick={handlePost}
      disabled={postMutation.isPending || gate.loading || gate.blocked}
      title={gate.issues[0]?.message}
      className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-green-600 hover:bg-green-50 disabled:pointer-events-none disabled:opacity-50"
    >
      ترحيل
    </button>
  );
}

/**
 * Fresh-create defaults.
 *
 * `baseCurrency` is the CONFIGURED ledger currency. It was the literal `'SAR'`,
 * so every payment raised through this form declared a foreign currency against
 * an EGP ledger — which made `PaymentService` resolve a conversion it never
 * needed and misreport the base amount.
 */
const emptyDefaults = (direction: PaymentDirection, baseCurrency: string): PaymentFormInput => ({
  direction,
  counterpartyId: '',
  paymentDate: todayStr(),
  valueDate: todayStr(),
  method: 'bank_transfer',
  accountId: '',
  currency: baseCurrency,
  exchangeRate: 1,
  amount: 0,
  reference: '',
  description: '',
  allocations: [],
});

export default function PaymentsPage() {
  const { hasPermission } = useAuthStore();
  // `PaymentService.createPayment` resolves the permission from the document's
  // direction: PROCUREMENT_WRITE for a payable, SALES_WRITE for a receivable
  // (PaymentService.ts:73-74). `accounting:write` is NOT accepted, and the route
  // guard already admits nobody who lacks one of the two, so including it here
  // only produced a visible button the service would refuse. Narrowed, not
  // broadened.
  const canCreate = hasPermission('procurement:write') || hasPermission('sales:write');
  const canManage = hasPermission('accounting:write');
  const canPost = hasPermission('accounting:write') && hasPermission('accounting:post');

const [search, setSearch] = useState('');
  const [directionFilter, setDirectionFilter] = useState<PaymentDirection | ''>('payable');
  const [statusFilter, setStatusFilter] = useState<PaymentStatus | ''>('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [page, setPage] = useState(0);
const [pageSize, setPageSize] = useState(20);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [printId, setPrintId] = useState<string | null>(null);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseDate, setReverseDate] = useState<string>(todayStr());
  const [formError, setFormError] = useState<string | null>(null);
  const [advancePaymentId, setAdvancePaymentId] = useState<string | null>(null);
  const [advanceInvoiceId, setAdvanceInvoiceId] = useState('');
  const [advanceAmount, setAdvanceAmount] = useState<number>(0);
  const [bouncedId, setBouncedId] = useState<string | null>(null);
  const [bouncedReason, setBouncedReason] = useState('');
  const { data: listData, isLoading, error, refetch } = usePayments({
    search: search || undefined,
    direction: directionFilter || undefined,
    status: statusFilter || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize: 20,
  });
  const payments = listData?.data;
  const resetPaging = () => { setPage(0); setPageCursors({}); };

  useEffect(() => {
    if (listData?.nextCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.nextCursor }));
    }
  }, [listData?.nextCursor, page, isLoading]);
  const { data: suppliers } = useSuppliers();
  const { data: customers } = useCustomers();
  const { data: postingAccounts } = usePostingAccounts();
  // The configured ledger currency, or `null` when Accounting Settings has none.
  // `baseCurrencyLabel` is for display only; it is never written to a document.
  const baseCurrency = useBaseCurrency();
  const baseCurrencyLabel = baseCurrency ?? '—';
  const createMutation = useCreatePayment();
  const updateMutation = useUpdatePayment();
  const postMutation = usePostPayment();
  const cancelMutation = useCancelPayment();
  const reverseMutation = useReversePayment();
  const applyAdvanceMutation = useApplyAdvance();
  const markClearedMutation = useMarkCleared();
  const markBouncedMutation = useMarkBounced();
  const { toast } = useToast();

  const form = useForm<PaymentFormInput, unknown, PaymentFormData>({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: emptyDefaults((directionFilter || 'payable') as PaymentDirection, baseCurrency ?? ''),
  });

  const counterpartyOptions = useMemo(() => {
    if (directionFilter === 'receivable') {
      return customers?.map((c) => customerOption(c)) ?? [];
    }
    return suppliers?.map((s) => supplierOption(s)) ?? [];
  }, [suppliers, customers, directionFilter]);

  const accountOptions = useMemo(() =>
    postingAccounts?.map((a) => accountOption(a)) ?? [],
  [postingAccounts]);

  const payDirection = (form.watch('direction') ?? directionFilter ?? 'payable') as PaymentDirection;
  const { data: outstanding } = useInvoicesForPayment(payDirection);
  const outstandingInvoices = outstanding?.invoices;
  const outstandingTruncated = outstanding?.truncated ?? false;
  const pickedCounterpartyId = form.watch('counterpartyId') ?? '';
  const invoiceOptions = useMemo(() => {
    const list = (outstandingInvoices ?? []).filter(o => !pickedCounterpartyId || o.counterpartyId === pickedCounterpartyId);
    return list.map(o => invoiceAllocationOption({ id: o.id, invoiceNumber: o.invoiceNumber, refNumber: o.refNumber, balance: o.balance, currency: o.currency }));
  }, [outstandingInvoices, pickedCounterpartyId]);

  const advancePayment = advancePaymentId ? payments?.find(p => p.id === advancePaymentId) : undefined;
  const advanceInvoiceOptions = useMemo(() => {
    if (!advancePayment) return [];
    const list = (outstandingInvoices ?? []).filter(o => o.counterpartyId === advancePayment.counterpartyId);
    // Outstanding list follows the form direction filter; counterparty match keeps it scoped.
    return list.map(o => invoiceAllocationOption({ id: o.id, invoiceNumber: o.invoiceNumber, refNumber: o.refNumber, balance: o.balance, currency: o.currency }));
  }, [outstandingInvoices, advancePayment]);

  const handlePickInvoice = useCallback((idx: number, invoiceId: string) => {
    const arr = [...(form.getValues('allocations') ?? [])];
    if (!invoiceId) {
      arr[idx] = { ...arr[idx], invoiceId: '', invoiceNumber: '', counterpartyId: '', counterpartyName: '', amountAllocated: 0 };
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
      counterpartyId: inv.counterpartyId,
      counterpartyName: inv.counterpartyName,
      amountAllocated: suggested,
    };
    form.setValue('allocations', arr);
    if (!form.getValues('counterpartyId')) form.setValue('counterpartyId', inv.counterpartyId);

    // Auto-fill payment fields from the selected invoice (only when empty)
    const allocations = form.getValues('allocations') ?? [];
    const singleAllocation = allocations.length === 1;
    if (singleAllocation && !form.getValues('amount')) {
      form.setValue('amount', inv.balance);
    }
    if (!form.getValues('currency')) {
      form.setValue('currency', inv.currency);
    }
    if (inv.exchangeRate != null && !form.getValues('exchangeRate')) {
      form.setValue('exchangeRate', inv.exchangeRate);
    }
    // paymentDate: max(today, latest allocated invoiceDate)
    const today = new Date();
    const todayMs = today.getTime();
    const invDateMs = tryToMillis(inv.invoiceDate);
    const paymentDateMs = Math.max(todayMs, invDateMs ?? todayMs);
    const paymentDateStr = toDateInputValue(paymentDateMs);
    if (paymentDateStr && !form.getValues('paymentDate')) {
      form.setValue('paymentDate', paymentDateStr);
    }
    if (inv.refNumber && !form.getValues('reference')) {
      form.setValue('reference', inv.refNumber);
    }
  }, [form, outstandingInvoices]);

  const openCreate = useCallback(() => {
    setEditingId(null);
    setFormError(null);
    if (!baseCurrency) {
      // Refused, not guessed: writing a literal here is what made every payment
      // declare a foreign currency.
      form.reset(emptyDefaults((directionFilter || 'payable') as PaymentDirection, ''));
      setFormOpen(true);
      setFormError(
        'لم يتم إعداد عملة الشركة. اضبط العملة من إعدادات المحاسبة قبل إنشاء دفعة.',
      );
      return;
    }
    form.reset(emptyDefaults((directionFilter || 'payable') as PaymentDirection, baseCurrency));
    setFormOpen(true);
  }, [form, directionFilter, baseCurrency]);

  const openEdit = useCallback((payment: Payment) => {
    setEditingId(payment.id);
    setFormError(null);
    const allocations: Array<{ invoiceId: string; invoiceNumber: string; counterpartyId: string; counterpartyName: string; amountAllocated: number }> = payment.allocations.map(a => ({
      invoiceId: a.invoiceId,
      invoiceNumber: a.invoiceNumber,
      counterpartyId: a.counterpartyId,
      counterpartyName: a.counterpartyName,
      amountAllocated: a.amountAllocated,
    }));
    form.setValue('direction', payment.direction);
    form.setValue('counterpartyId', payment.counterpartyId);
    form.setValue('paymentDate', toInputDate(payment.paymentDate));
    form.setValue('valueDate', toInputDate(payment.valueDate));
    form.setValue('method', payment.method);
    form.setValue('accountId', payment.accountId);
    form.setValue('currency', payment.currency);
    form.setValue('exchangeRate', payment.exchangeRate ?? 1);
    form.setValue('amount', payment.amount);
    form.setValue('reference', payment.reference ?? '');
    form.setValue('description', payment.description ?? '');
    form.setValue('allocations', allocations, { shouldDirty: true });
    setFormOpen(true);
  }, [form]);

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = paymentFormSchema.parse(form.getValues());

    try {
      if (editingId) {
        // PaymentUpdate requires invoiceNumber in allocations (not optional)
        const updateData = {
          ...values,
          allocations: values.allocations?.map(a => ({
            invoiceId: a.invoiceId ?? '',
            invoiceNumber: a.invoiceNumber ?? '',
            counterpartyId: a.counterpartyId ?? '',
            counterpartyName: a.counterpartyName ?? '',
            amountAllocated: a.amountAllocated,
          })) ?? [],
        };
        await updateMutation.mutateAsync({ id: editingId, data: updateData });
      } else {
        await createMutation.mutateAsync(values);
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل حفظ الدفعة' }));
    }
  }, [form, editingId, createMutation, updateMutation]);

  const handleCancel = useCallback((id: string) => {
    setDeleteId(id);
  }, []);

  const handleConfirmCancel = useCallback(async () => {
    if (!deleteId) return;
    
    try {
      await cancelMutation.mutateAsync(deleteId);
      setDeleteId(null);
    } catch (e) {
      const message = toUserMessage(e, { fallback: 'فشل إلغاء الدفعة' });
      setFormError(message);
      toast({ type: 'error', title: 'خطأ', description: message });
      setDeleteId(null);
    }
  }, [deleteId, cancelMutation, toast]);

  const handleReverse = useCallback((id: string) => {
    setReverseId(id);
    setReverseDate(todayStr());
  }, []);

  const handleConfirmReverse = async () => {
    if (!reverseId) return;
    
    
    try {
      await reverseMutation.mutateAsync({ id: reverseId, reversalDate: new Date(reverseDate) });
      setReverseId(null);
    } catch (e) {
      const message = toUserMessage(e, { fallback: 'فشل عكس الدفعة' });
      setFormError(message);
      toast({ type: 'error', title: 'خطأ', description: message });
      setReverseId(null);
    }
  };

  const handleApplyAdvance = async () => {
    if (!advancePaymentId || !advanceInvoiceId || !(advanceAmount > 0)) return;
    try {
      await applyAdvanceMutation.mutateAsync({ paymentId: advancePaymentId, invoiceId: advanceInvoiceId, amount: advanceAmount });
      toast({ type: 'success', title: 'تم التطبيق', description: 'تم تطبيق الدفعة المقدمة على الفاتورة.' });
      setAdvancePaymentId(null);
      setAdvanceInvoiceId('');
      setAdvanceAmount(0);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل التطبيق' }) });
    }
  };

  const handleMarkCleared = async (id: string) => {
    try {
      await markClearedMutation.mutateAsync({ id });
      toast({ type: 'success', title: 'تمت التسوية', description: 'تمت تسوية الدفعة بنكياً.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل التسوية' }) });
    }
  };

  const handleMarkBounced = async () => {
    if (!bouncedId) return;
    
    
    try {
      await markBouncedMutation.mutateAsync({ id: bouncedId, reason: bouncedReason || undefined });
      toast({ type: 'success', title: 'تم تسجيل الارتجاع', description: 'تم عكس توزيعات الفاتورة.' });
      setBouncedId(null);
      setBouncedReason('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تسجيل الارتجاع' }) });
    }
  };

  const columns = [
    paymentColumnHelper.accessor('paymentNumber', {
      header: 'رقم الدفعة',
      // C13: document number — a Latin identifier, isolated and capped.
      cell: (info) => <span dir="ltr" className="block max-w-[140px] truncate font-mono text-xs text-muted-foreground" title={info.getValue()}>{info.getValue()}</span>,
    }),
    paymentColumnHelper.accessor('counterpartyName', {
      header: 'الطرف المقابل',
      meta: { className: 'max-w-[220px]' },
      cell: (info) => {
        const p = info.row.original;
        return (
          <span className="min-w-0 truncate" title={info.getValue()}>
            {info.getValue()} {p.unallocatedAmount > 0.005 && <span className="ms-1 rounded bg-amber-100 px-1 py-0.5 text-[10px] text-amber-800">مقدم <bdi dir="ltr" className="tabular-nums">{fmtNum(p.unallocatedAmount)}</bdi></span>}
          </span>
        );
      },
    }),
    paymentColumnHelper.display({
      id: 'direction',
      header: 'النوع',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => <span>{info.row.original.direction === 'payable' ? 'دفع' : 'قبض'}</span>,
    }),
    paymentColumnHelper.accessor((p) => paymentMethods.find(m => m.value === p.method)?.label ?? p.method, {
      id: 'method',
      header: 'الطريقة',
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => <span className="min-w-0 truncate" title={info.getValue()}>{info.getValue()}</span>,
    }),
    paymentColumnHelper.accessor('amount', {
      header: 'المبلغ',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const p = info.row.original;
        return <span className="font-mono tabular-nums whitespace-nowrap"><bdi dir="ltr">{fmtCurrency(info.getValue())} {p.currency}</bdi></span>;
      },
    }),
    paymentColumnHelper.accessor((p) => toDateSafe(p.paymentDate)?.getTime() ?? 0, {
      id: 'paymentDate',
      header: 'التاريخ',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => <bdi dir="ltr">{toDateSafe(info.row.original.paymentDate)?.toLocaleDateString('ar-EG') ?? '—'}</bdi>,
    }),
    paymentColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    paymentColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const p = info.row.original;
        return (
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
             <button onClick={() => setDetailsId(p.id)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">عرض</button>
             <button onClick={() => setPrintId(p.id)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">طباعة</button>
             {canManage && p.status === 'draft' && (
              <>
                <button onClick={() => openEdit(p)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">تعديل</button>
                {canPost && (
                  <PostPaymentButton payment={p} />
                )}
                <button onClick={() => handleCancel(p.id)} disabled={cancelMutation.isPending} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-destructive hover:bg-destructive/10">حذف</button>
              </>
            )}
            {canPost && p.status === 'posted' && (
              <>
                <button onClick={() => handleReverse(p.id)} disabled={reverseMutation.isPending} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-orange-600 hover:bg-orange-50">عكس</button>
                <button onClick={() => handleMarkCleared(p.id)} disabled={markClearedMutation.isPending} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-emerald-700 hover:bg-emerald-50">تسوية</button>
                <button onClick={() => setBouncedId(p.id)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-red-600 hover:bg-red-50">مرتجع</button>
              </>
            )}
            {canPost && p.status === 'posted' && p.unallocatedAmount > 0.005 && (
              <button onClick={() => { setAdvancePaymentId(p.id); setAdvanceInvoiceId(''); setAdvanceAmount(Math.min(p.unallocatedAmount, 1000)); }} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-sky-700 hover:bg-sky-50">تطبيق مقدم</button>
            )}
            {canPost && p.status === 'cleared' && (
              <button onClick={() => setBouncedId(p.id)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-red-600 hover:bg-red-50">مرتجع</button>
            )}
          </div>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: payments ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? page + 2 : page + 1,
  });

  const detailsPayment = detailsId ? payments?.find(p => p.id === detailsId) : undefined;
  const printPayment = printId ? payments?.find(p => p.id === printId) : undefined;
  const reversePayment = reverseId ? payments?.find(p => p.id === reverseId) : undefined;
  const bouncedPayment = bouncedId ? payments?.find(p => p.id === bouncedId) : undefined;
  const reverseAllocSummary = !reversePayment
    ? ''
    : reversePayment.allocations.length > 0
      ? `عدد التوزيعات المتأثرة: ${reversePayment.allocations.length} بقيمة إجمالية ${fmtCurrency(reversePayment.totalAllocated)} ${reversePayment.currency} (${reversePayment.allocations.map(a => `${a.invoiceNumber}: ${fmtCurrency(a.amountAllocated)}`).join('؛ ')})`
      : 'بدون توزيعات — لن تتأثر أي فاتورة';
  const reverseDescription = reversePayment
    ? `سيتم عكس الدفعة ${reversePayment.paymentNumber} (${reversePayment.counterpartyName}) بمبلغ ${fmtCurrency(reversePayment.amount)} ${reversePayment.currency}. ${reverseAllocSummary}. سيتم إنشاء قيد عكسي وإلغاء التوزيعات على الفواتير.`
    : 'سيتم إنشاء قيد عكسي وإلغاء التوزيعات على الفواتير.';
  const bouncedAllocSummary = !bouncedPayment
    ? ''
    : bouncedPayment.allocations.length > 0
      ? `التوزيعات التي ستُعكس: ${bouncedPayment.allocations.map(a => `${a.invoiceNumber}: ${fmtCurrency(a.amountAllocated)}`).join('؛ ')}`
      : 'بدون توزيعات — لن تتأثر أي فاتورة';
  const bouncedDescription = bouncedPayment
    ? `سيتم تسجيل ارتجاع بنكي للدفعة ${bouncedPayment.paymentNumber} (${bouncedPayment.counterpartyName}) بمبلغ ${fmtCurrency(bouncedPayment.amount)} ${bouncedPayment.currency}. ${bouncedAllocSummary}. سيتم عكس توزيعات الفاتورة وإعادة الرصيد.`
    : 'سيتم عكس توزيعات الفاتورة وإعادة الرصيد.';
  const cancelPayment = deleteId ? payments?.find(p => p.id === deleteId) : undefined;
  const cancelAllocSummary = !cancelPayment
    ? ''
    : cancelPayment.allocations.length > 0
      ? `التوزيعات: ${cancelPayment.allocations.map(a => `${a.invoiceNumber}: ${fmtCurrency(a.amountAllocated)}`).join('؛ ')}`
      : 'بدون توزيعات';
  const cancelDescription = cancelPayment
    ? `سيتم إلغاء الدفعة ${cancelPayment.paymentNumber} (${cancelPayment.counterpartyName}) بمبلغ ${fmtCurrency(cancelPayment.amount)} ${cancelPayment.currency}. ${cancelAllocSummary}. ستصبح حالتها ملغي. لا يمكن إلغاء دفعة مرحل.`
    : 'سيتم إلغاء الدفعة المحددة (—). ستصبح حالتها ملغي. لا يمكن إلغاء دفعة مرحل.';
  const detailsFields: DetailField[] = detailsPayment ? [
    { label: 'رقم الدفعة', value: detailsPayment.paymentNumber },
    { label: 'النوع', value: detailsPayment.direction === 'payable' ? 'دفع (مورد)' : 'قبض (عميل)' },
    { label: 'الطرف المقابل', value: detailsPayment.counterpartyName },
    { label: 'تاريخ الدفعة', value: toDateSafe(detailsPayment.paymentDate)?.toLocaleDateString('ar-EG') ?? '—' },
    { label: 'تاريخ القيمة', value: toDateSafe(detailsPayment.valueDate)?.toLocaleDateString('ar-EG') ?? '-' },
    { label: 'طريقة الدفع', value: paymentMethods.find(m => m.value === detailsPayment.method)?.label ?? detailsPayment.method },
    { label: 'الحساب', value: `${detailsPayment.accountCode} — ${detailsPayment.accountName}` },
    { label: 'العملة', value: detailsPayment.currency },
    { label: 'سعر الصرف', value: String(detailsPayment.exchangeRate ?? 1) },
    { label: 'المبلغ', value: `${fmtCurrency(detailsPayment.amount)} ${detailsPayment.currency}` },
    { label: 'المبلغ الأساسي', value: `${fmtCurrency(detailsPayment.baseAmount)} ${baseCurrencyLabel}` },
    { label: 'المرجع', value: detailsPayment.reference ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsPayment.status} /> },
    ...(detailsPayment.postedEntryId ? [{ label: 'قيد اليومية', value: <Link to={`/accounting/journal-entries/${detailsPayment.postedEntryId}`} className="inline-flex items-center gap-1 text-primary hover:underline">عرض القيد<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline-block rtl:scale-x-[-1]"><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg></Link> }] : []),
    { label: 'إجمالي الموزع', value: `${fmtCurrency(detailsPayment.totalAllocated)} ${detailsPayment.currency}` },
    { label: 'غير الموزع', value: `${fmtCurrency(detailsPayment.unallocatedAmount)} ${detailsPayment.currency}` },
    { label: 'التوزيعات', value: detailsPayment.allocations.length > 0 ? (
      <span className="flex flex-wrap gap-1">
        {detailsPayment.allocations.map((a) => (
          <Link key={a.invoiceId} to={detailsPayment.direction === 'payable' ? '/accounting/supplier-invoices' : '/accounting/customer-invoices'} className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-primary hover:underline" title={`فتح قائمة الفواتير — ${a.invoiceNumber}`}>
            <bdi dir="ltr">{a.invoiceNumber}: {fmtCurrency(a.amountAllocated)}</bdi>
          </Link>
        ))}
      </span>
    ) : (detailsPayment.unallocatedAmount > 0.005 ? `مقدم غير موزع ${fmtCurrency(detailsPayment.unallocatedAmount)} ${detailsPayment.currency}` : '-') },
     { label: 'الوصف', value: detailsPayment.description ?? '-' },
     { label: 'سلسلة المستندات', value: <DocumentChain documentId={detailsPayment.id} documentType="payment" /> },
   ] : [];

  const printFields = printPayment
    ? [
        { label: 'النوع', value: printPayment.direction === 'payable' ? 'دفع للمورد' : 'قبض من العميل' },
        { label: 'الطرف المقابل', value: printPayment.counterpartyName },
        { label: 'تاريخ الدفعة', value: toDateSafe(printPayment.paymentDate)?.toLocaleDateString('ar-EG') ?? '-' },
        { label: 'الطريقة', value: paymentMethods.find((m) => m.value === printPayment.method)?.label ?? printPayment.method },
        { label: 'الحساب', value: `${printPayment.accountCode} — ${printPayment.accountName}` },
        { label: 'الحالة', value: printPayment.status },
      ]
    : [];
  const printLines = printPayment
    ? (printPayment.allocations.length > 0
        ? printPayment.allocations.map((allocation) => ({
            code: allocation.invoiceNumber,
            name: allocation.counterpartyName,
            quantity: '1',
            unit: 'توزيع',
            unitPrice: '',
            total: `${fmtCurrency(allocation.amountAllocated)} ${printPayment.currency}`,
          }))
        : [{ code: '', name: 'دفعة غير موزعة', quantity: '1', unit: 'دفعة', unitPrice: '', total: `${fmtCurrency(printPayment.amount)} ${printPayment.currency}` }])
    : [];
  const printTotals = printPayment
    ? [
        { label: 'المبلغ', value: `${fmtCurrency(printPayment.amount)} ${printPayment.currency}` },
        { label: 'إجمالي الموزع', value: `${fmtCurrency(printPayment.totalAllocated)} ${printPayment.currency}` },
        { label: 'غير الموزع', value: `${fmtCurrency(printPayment.unallocatedAmount)} ${printPayment.currency}` },
      ]
    : [];

  const mutationLoading = createMutation.isPending || postMutation.isPending || cancelMutation.isPending || reverseMutation.isPending || applyAdvanceMutation.isPending || markClearedMutation.isPending || markBouncedMutation.isPending;

  return (
    <EntityPageLayout
      title="المدفوعات"
      description="إدارة مدفوعات الموردين وقبض العملاء — يدعم المقدمات والتسوية البنكية والمرتجعات"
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
      <div className="flex flex-wrap items-center gap-3">
        <input value={search} onChange={e => { setSearch(e.target.value); resetPaging(); }} placeholder="بحث برقم الدفعة أو الطرف المقابل..." className="h-9 w-full sm:w-64 rounded-md border bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" />
        <select value={directionFilter} onChange={e => { const dir = e.target.value as PaymentDirection; setDirectionFilter(dir); form.reset(emptyDefaults(dir, baseCurrency ?? '')); resetPaging(); }} className="h-9 rounded-md border bg-background px-3 py-2 text-sm">
          <option value="payable">دفع للموردين</option>
          <option value="receivable">قبض من العملاء</option>
        </select>
        <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value as PaymentStatus); resetPaging(); }} className="h-9 rounded-md border bg-background px-3 py-2 text-sm">
          <option value="">جميع الحالات</option>
          <option value="draft">مسودة</option>
          <option value="posted">مرحل</option>
          <option value="cleared">مصفاة</option>
          <option value="bounced">مرتجع</option>
          <option value="cancelled">ملغي</option>
          <option value="reversed">معكوس</option>
        </select>
      </div>

      <DataTable
        table={table}
        isLoading={isLoading}
        error={error instanceof Error ? error : null}
        onRefresh={() => refetch()}
        ariaLabel="جدول المدفوعات"
        emptyMessage="لا توجد مدفوعات"
        enableColumnResizing
      />
      <PaginationControls
        pageIndex={page}
        pageCount={listData?.hasMore ? page + 2 : page + 1}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(size) => { setPageSize(size); resetPaging(); }}
      />

      <FormDialog open={formOpen} onOpenChange={open => { setFormOpen(open); if (!open) { setEditingId(null); setFormError(null); } }} title={editingId ? 'تعديل دفعة' : 'إضافة دفعة'} description="أدخل بيانات الدفعة ووزعها على الفواتير المستحقة — اترك التوزيع فارغاً لإنشاء دفعة مقدمة" onSave={handleSave} isLoading={mutationLoading} error={formError} size="lg">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="الطرف المقابل" options={counterpartyOptions} value={form.watch('counterpartyId')} onChange={e => form.setValue('counterpartyId', e.target.value)} placeholder="اختر المورد/العميل" />
          <SelectField label="طريقة الدفع" options={paymentMethods} value={form.watch('method')} onChange={e => form.setValue('method', e.target.value as PaymentMethod)} />
          <SelectField label="الحساب" options={accountOptions} value={form.watch('accountId')} onChange={e => form.setValue('accountId', e.target.value)} placeholder="اختر الحساب (نقد/بنك)" />
          <TextField
            label="العملة"
            {...form.register('currency')}
            placeholder={baseCurrency ?? 'غير محددة'}
          />
          <TextField label="سعر الصرف" type="number" {...form.register('exchangeRate', registerNumber)} placeholder="1" />
          <TextField label="تاريخ الدفعة" type="date" {...form.register('paymentDate')} max={todayStr()} />
          <TextField label="تاريخ القيمة" type="date" {...form.register('valueDate')} />
          <TextField label="المبلغ" type="number" {...form.register('amount', registerNumber)} placeholder="0" />
          <TextField label="المرجع" {...form.register('reference')} placeholder="رقم الشيك، مرجع التحويل..." />
        </div>
        <div className="space-y-2">
          <label className="text-sm font-medium">توزيع الدفعة على الفواتير (اختياري للمقدمات)</label>
          <p className="text-sm text-muted-foreground">إن وُجد، يجب أن يساوي مجموع التوزيع مبلغ الدفعة: {fmtCurrency(Number(form.watch('amount') ?? 0))} {form.watch('currency')}</p>
          {outstandingTruncated && (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              تعرض القائمة أول 100 فاتورة مستحقة مرتبة بأقدم تاريخ استحقاق أولاً — قد لا تظهر الفواتير الأحدث هنا.
            </p>
          )}
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {(form.watch('allocations') ?? []).map((alloc, idx) => {
              const inv = alloc.invoiceId ? (outstandingInvoices ?? []).find(o => o.id === alloc.invoiceId) : null;
              const invDateStr = inv ? toDateInputValue(inv.invoiceDate) : '';
              const dueDateStr = inv ? toDateInputValue(inv.dueDate) : '';
              const overdueDays = inv && inv.dueDate ? daysBetween(inv.dueDate, new Date()) : null;
              const isOverdue = overdueDays !== null && overdueDays > 0;
              const dueLabel = isOverdue
                ? `متأخرة ${overdueDays} يوم`
                : overdueDays !== null && overdueDays < 0
                ? `مستحقة خلال ${Math.abs(overdueDays)} يوم`
                : overdueDays === 0
                ? 'مستحقة اليوم'
                : '';
              const secondaryText = inv
                ? `تاريخ الفاتورة: ${invDateStr} · تاريخ الاستحقاق: ${dueDateStr}${dueLabel ? ` · ${dueLabel}` : ''}`
                : undefined;
              const optionsWithSecondary = (alloc.invoiceId && !invoiceOptions.some(o => o.value === alloc.invoiceId)
                ? [...invoiceOptions, { value: alloc.invoiceId, label: alloc.invoiceNumber ?? alloc.invoiceId, secondary: secondaryText }]
                : invoiceOptions.map(o => o.value === alloc.invoiceId && secondaryText ? { ...o, secondary: secondaryText } : o));
              return (
                /* B25: `flex gap-2` with no wrap — a `flex-1` invoice SelectField
                   (which cannot shrink below its longest option label), a `w-32`
                   amount and the delete button, in a 240px dialog body at 320px.
                   The amount and delete control were off screen. */
                <div key={alloc.invoiceId ?? idx} className="flex flex-wrap items-end gap-2 rounded border p-2">
                  <SelectField
                    label="الفاتورة"
                    value={alloc.invoiceId ?? ''}
                    onChange={e => handlePickInvoice(idx, e.target.value)}
                    options={optionsWithSecondary}
                    placeholder="اختر الفاتورة..."
                    className="min-w-0 basis-full sm:basis-auto sm:flex-1"
                  />
                  <TextField label="المبلغ المخصص" type="number" value={alloc.amountAllocated} onChange={e => { const arr = form.getValues('allocations') ?? []; arr[idx] = { ...arr[idx], amountAllocated: parseFloat(e.target.value) || 0 }; form.setValue('allocations', arr); }} className="w-full sm:w-32" />
                  <button type="button" onClick={() => form.setValue('allocations', (form.getValues('allocations') ?? []).filter((_, i) => i !== idx))} className="shrink-0 whitespace-nowrap text-destructive hover:text-destructive/80">حذف</button>
                </div>
              );
            })}
          </div>
          <button type="button" className="mt-2 text-sm text-primary hover:underline" onClick={() => form.setValue('allocations', [...(form.getValues('allocations') ?? []), { invoiceId: '', invoiceNumber: '', counterpartyId: '', counterpartyName: '', amountAllocated: 0 }])}>إضافة توزيع</button>
        </div>
        <TextAreaField label="الوصف" {...form.register('description')} />
      </FormDialog>

      <ConfirmDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)} title="إلغاء الدفعة" description={cancelDescription} confirmLabel="تأكيد الإلغاء" variant="destructive" onConfirm={handleConfirmCancel} isLoading={cancelMutation.isPending} />
      <DocPrintDialog
        open={!!printId}
        onClose={() => setPrintId(null)}
        title={printPayment?.direction === 'payable' ? 'سند دفع مورد' : 'سند قبض عميل'}
        docNumber={`رقم الدفعة: ${printPayment?.paymentNumber ?? ''}`}
        reportCode="payment-voucher-print"
        fields={printFields}
        lines={printLines}
        totals={printTotals}
        notes={printPayment?.description}
      />

      <ConfirmDialog open={!!reverseId} onOpenChange={() => setReverseId(null)} title="عكس الدفعة" description={reverseDescription} confirmLabel="عكس" variant="destructive" onConfirm={handleConfirmReverse} isLoading={reverseMutation.isPending}>
        <div className="space-y-2">
          <TextField label="تاريخ العكس" type="date" value={reverseDate} onChange={e => setReverseDate(e.target.value)} />
        </div>
      </ConfirmDialog>

      <ConfirmDialog open={!!advancePaymentId} onOpenChange={(open) => { if (!open) { setAdvancePaymentId(null); setAdvanceInvoiceId(''); } }} title="تطبيق دفعة مقدمة" description={advancePayment ? `تطبيق من ${advancePayment.paymentNumber} (متبقي ${fmtCurrency(advancePayment.unallocatedAmount)} ${advancePayment.currency})` : ''} confirmLabel="تطبيق" onConfirm={handleApplyAdvance} isLoading={applyAdvanceMutation.isPending}>
        <div className="space-y-3 mt-2">
          <SelectField label="الفاتورة" options={advanceInvoiceOptions} value={advanceInvoiceId} onChange={e => setAdvanceInvoiceId(e.target.value)} placeholder="اختر الفاتورة..." />
          <TextField label="المبلغ" type="number" value={advanceAmount} onChange={e => setAdvanceAmount(parseFloat(e.target.value) || 0)} />
        </div>
      </ConfirmDialog>

      <ConfirmDialog open={!!bouncedId} onOpenChange={(open) => { if (!open) { setBouncedId(null); setBouncedReason(''); } }} title="مرتجع بنكي" description={bouncedDescription} confirmLabel="تأكيد مرتجع" variant="destructive" onConfirm={handleMarkBounced} isLoading={markBouncedMutation.isPending}>
        <div className="space-y-2 mt-2">
          <TextField label="السبب" value={bouncedReason} onChange={e => setBouncedReason(e.target.value)} placeholder="NSF, إلخ..." />
        </div>
      </ConfirmDialog>

      <DetailsDrawer open={!!detailsId} onOpenChange={() => setDetailsId(null)} title={detailsPayment?.paymentNumber ?? 'تفاصيل الدفعة'} fields={detailsFields} />
    </EntityPageLayout>
  );
}
