import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from '@tanstack/react-table';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BadgeCheck,
  Ban,
  CheckCircle2,
  CircleAlert,
  CornerUpLeft,
  Eye,
  Inbox,
  Landmark,
  Pencil,
  PencilLine,
  Plus,
  Printer,
  Search,
  Trash2,
  Undo2,
  Wallet,
} from 'lucide-react';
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
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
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
import { useToast } from '../../../components/feedback/toast/Toast';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { DocumentChain } from '../../../components/documents/DocumentChain';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

const paymentColumnHelper = createColumnHelper<Payment>();

/**
 * How long the skeleton may animate before the page admits it cannot load.
 * Same contract the shared DataTable enforced: an offline Firestore stream over
 * an empty cache never resolves nor rejects, so the error branch would be
 * unreachable without a stall timeout.
 */
const LOADING_TIMEOUT_MS = 15_000;

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDate(value: unknown): string {
  return toDateSafe(value)?.toLocaleDateString('ar-EG') ?? '—';
}

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ms-1 h-3.5 w-3.5">
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

function PagerChevron({ direction, double = false }: { direction: 'prev' | 'next'; double?: boolean }) {
  const single = direction === 'prev' ? '15 18 9 12 15 6' : '9 18 15 12 9 6';
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:scale-x-[-1]">
      {double ? (
        direction === 'prev' ? (
          <>
            <polyline points="11 17 6 12 11 7" />
            <polyline points="18 17 13 12 18 7" />
          </>
        ) : (
          <>
            <polyline points="13 17 18 12 13 7" />
            <polyline points="6 17 11 12 6 7" />
          </>
        )
      ) : (
        <polyline points={single} />
      )}
    </svg>
  );
}

/** Row action button: 44px touch target on phones, 36px on pointer devices. */
const rowActionBase =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm border transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 md:h-9 md:w-9 dark:focus-visible:ring-dark-primary';

const rowActionTone = {
  neutral:
    'border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:hover:text-dark-on-surface',
  success:
    'border-light-success/40 text-light-success hover:bg-light-success-container/40 dark:border-dark-success/40 dark:text-dark-success dark:hover:bg-dark-success-container/40',
  warning:
    'border-light-warning/40 text-light-warning hover:bg-light-warning-container/40 dark:border-dark-warning/40 dark:text-dark-warning dark:hover:bg-dark-warning-container/40',
  danger:
    'border-light-error/40 text-light-error hover:bg-light-error-container/40 dark:border-dark-error/40 dark:text-dark-error dark:hover:bg-dark-error-container/40',
  info: 'border-light-info/40 text-light-info hover:bg-light-info-container/40 dark:border-dark-info/40 dark:text-dark-info dark:hover:bg-dark-info-container/40',
} as const;

type ActionTone = keyof typeof rowActionTone;

function rowActionClass(tone: ActionTone = 'neutral'): string {
  return cn(rowActionBase, rowActionTone[tone]);
}

/** Status pill: warm tone + icon + the shared Arabic label (never colour alone). */
function PaymentStatusPill({ status }: { status: PaymentStatus | string }) {
  const key = String(status).toLowerCase();
  const label = statusLabelsAr[key];
  const tone: Record<string, { cls: string; Icon: typeof CheckCircle2 }> = {
    draft: {
      cls: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
      Icon: PencilLine,
    },
    posted: {
      cls: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
      Icon: CheckCircle2,
    },
    cleared: {
      cls: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
      Icon: BadgeCheck,
    },
    bounced: {
      cls: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
      Icon: CornerUpLeft,
    },
    cancelled: {
      cls: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
      Icon: Ban,
    },
    reversed: {
      cls: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
      Icon: Undo2,
    },
  };
  const { cls, Icon } = tone[key] ?? tone.draft!;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-warm-label text-warm-label-sm',
        cls,
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {label ?? <bdi dir="ltr">{status}</bdi>}
    </span>
  );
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
      type="button"
      onClick={handlePost}
      disabled={postMutation.isPending || gate.loading || gate.blocked}
      aria-label="ترحيل"
      title={gate.issues[0]?.message ?? 'ترحيل'}
      className={rowActionClass('success')}
    >
      <CheckCircle2 className="h-[18px] w-[18px]" aria-hidden="true" />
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

const fieldClass =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

const fieldLabelClass =
  'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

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
    pageSize,
  });
  const payments = listData?.data;
  const resetPaging = () => { setPage(0); setPageCursors({}); };

  useEffect(() => {
    if (listData?.nextCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.nextCursor }));
    }
  }, [listData?.nextCursor, page, isLoading]);

  // Stall detection (same contract as the shared DataTable): a read that never
  // resolves must become a visible, retryable error instead of a spinner.
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  const [stalled, setStalled] = useState(false);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  const effectiveError = error ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);
  const showSkeleton = isLoading && !stalled;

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
      await reverseMutation.mutateAsync({ id: reverseId, reversalDate: new Date(`${reverseDate}T00:00:00`) });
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
      toast({ type: 'success', title: 'تم تسجيل الارتجاع', description: 'تم عكس قيد الدفعة وتوزيعات الفاتورة.' });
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
      cell: (info) => {
        const p = info.row.original;
        return (
          <div className="flex min-w-0 flex-col gap-0.5">
            <button
              type="button"
              onClick={() => setDetailsId(p.id)}
              dir="ltr"
              title={info.getValue()}
              className="block max-w-[150px] truncate text-start font-warm-mono text-warm-mono-md text-light-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
            >
              {info.getValue()}
            </button>
            {p.reference && (
              <span
                dir="ltr"
                className="block max-w-[150px] truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                title={p.reference}
              >
                {p.reference}
              </span>
            )}
          </div>
        );
      },
    }),
    paymentColumnHelper.accessor('counterpartyName', {
      header: 'الطرف المقابل',
      meta: { className: 'max-w-[220px]' },
      cell: (info) => {
        const p = info.row.original;
        return (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <span
              className="min-w-0 max-w-full truncate font-warm-body text-warm-body-md font-semibold text-light-on-surface dark:text-dark-on-surface"
              title={info.getValue()}
            >
              {info.getValue()}
            </span>
            {p.unallocatedAmount > 0.005 && (
              <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-full bg-light-warning-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                مقدم <bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtNum(p.unallocatedAmount)}</bdi>
              </span>
            )}
          </div>
        );
      },
    }),
    paymentColumnHelper.display({
      id: 'direction',
      header: 'النوع',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => {
        const payable = info.row.original.direction === 'payable';
        const Icon = payable ? ArrowUpRight : ArrowDownLeft;
        return (
          <span
            title={payable ? 'دفع لمورد' : 'قبض من عميل'}
            className={cn(
              'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-warm-label text-warm-label-sm',
              payable
                ? 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container'
                : 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
            )}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {payable ? 'دفع' : 'قبض'}
          </span>
        );
      },
    }),
    paymentColumnHelper.accessor((p) => paymentMethods.find(m => m.value === p.method)?.label ?? p.method, {
      id: 'method',
      header: 'الطريقة',
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => (
        <span
          className="block min-w-0 truncate font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface"
          title={info.getValue()}
        >
          {info.getValue()}
        </span>
      ),
    }),
    paymentColumnHelper.accessor('amount', {
      header: 'المبلغ والعملة',
      meta: { className: 'text-end whitespace-nowrap' },
      cell: (info) => {
        const p = info.row.original;
        const showBase = p.baseAmount != null && !!baseCurrency && p.currency !== baseCurrency;
        return (
          <div className="flex flex-col items-end gap-0.5">
            <span className="whitespace-nowrap font-warm-mono text-warm-mono-md font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface">
              <bdi dir="ltr">{fmtCurrency(info.getValue())} {p.currency}</bdi>
            </span>
            {showBase && (
              <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <bdi dir="ltr">≈ {fmtCurrency(p.baseAmount)} {baseCurrencyLabel}</bdi>
              </span>
            )}
          </div>
        );
      },
    }),
    paymentColumnHelper.accessor((p) => toDateSafe(p.paymentDate)?.getTime() ?? 0, {
      id: 'paymentDate',
      header: 'التاريخ',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => {
        const p = info.row.original;
        const valueDate = toDateSafe(p.valueDate);
        return (
          <div className="flex flex-col gap-0.5">
            <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {formatDate(p.paymentDate)}
            </bdi>
            {valueDate && (
              <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                استحقاق: {formatDate(p.valueDate)}
              </bdi>
            )}
          </div>
        );
      },
    }),
    paymentColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <PaymentStatusPill status={info.getValue()} />,
    }),
    paymentColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const p = info.row.original;
        return (
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            <button type="button" onClick={() => setDetailsId(p.id)} aria-label="عرض" title="عرض" className={rowActionClass('neutral')}>
              <Eye className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setPrintId(p.id)} aria-label="طباعة" title="طباعة السند" className={rowActionClass('neutral')}>
              <Printer className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
            {canManage && p.status === 'draft' && (
              <>
                <button type="button" onClick={() => openEdit(p)} aria-label="تعديل" title="تعديل" className={rowActionClass('neutral')}>
                  <Pencil className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
                {canPost && (
                  <PostPaymentButton payment={p} />
                )}
                <button type="button" onClick={() => handleCancel(p.id)} disabled={cancelMutation.isPending} aria-label="حذف" title="حذف المسودة" className={rowActionClass('danger')}>
                  <Trash2 className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
              </>
            )}
            {canPost && p.status === 'posted' && (
              <>
                <button type="button" onClick={() => handleReverse(p.id)} disabled={reverseMutation.isPending} aria-label="عكس" title="عكس الدفعة" className={rowActionClass('warning')}>
                  <Undo2 className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => handleMarkCleared(p.id)} disabled={markClearedMutation.isPending} aria-label="تسوية" title="تسوية بنكية" className={rowActionClass('success')}>
                  <Landmark className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => setBouncedId(p.id)} aria-label="مرتجع" title="مرتجع بنكي" className={rowActionClass('danger')}>
                  <CornerUpLeft className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
              </>
            )}
            {canPost && p.status === 'posted' && p.unallocatedAmount > 0.005 && (
              <button type="button" onClick={() => { setAdvancePaymentId(p.id); setAdvanceInvoiceId(''); setAdvanceAmount(p.unallocatedAmount); }} aria-label="تطبيق مقدم" title="تطبيق مقدم" className={rowActionClass('info')}>
                <Wallet className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            )}
            {canPost && p.status === 'cleared' && (
              <button type="button" onClick={() => setBouncedId(p.id)} aria-label="مرتجع" title="مرتجع بنكي" className={rowActionClass('danger')}>
                <CornerUpLeft className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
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
    ? `سيتم تسجيل ارتجاع بنكي للدفعة ${bouncedPayment.paymentNumber} (${bouncedPayment.counterpartyName}) بمبلغ ${fmtCurrency(bouncedPayment.amount)} ${bouncedPayment.currency}. ${bouncedAllocSummary}. سيتم عكس قيد الدفعة في دفتر الأستاذ وعكس توزيعات الفاتورة وإعادة الرصيد.`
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
    ...(detailsPayment.postedEntryId ? [{ label: 'قيد اليومية', value: <Link to={`/accounting/journal-entries/${detailsPayment.postedEntryId}`} className="inline-flex items-center gap-1 text-light-primary dark:text-dark-primary hover:underline">عرض القيد<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline-block rtl:scale-x-[-1]"><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg></Link> }] : []),
    { label: 'إجمالي الموزع', value: `${fmtCurrency(detailsPayment.totalAllocated)} ${detailsPayment.currency}` },
    { label: 'غير الموزع', value: `${fmtCurrency(detailsPayment.unallocatedAmount)} ${detailsPayment.currency}` },
    { label: 'التوزيعات', value: detailsPayment.allocations.length > 0 ? (
      <span className="flex flex-wrap gap-1">
        {detailsPayment.allocations.map((a) => (
          <Link key={a.invoiceId} to={detailsPayment.direction === 'payable' ? '/accounting/supplier-invoices' : '/accounting/customer-invoices'} className="rounded bg-light-surface-container dark:bg-dark-surface-container-high px-1.5 py-0.5 font-mono text-xs text-light-primary dark:text-dark-primary hover:underline" title={`فتح قائمة الفواتير — ${a.invoiceNumber}`}>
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
        { label: 'الحالة', value: statusLabelsAr[String(printPayment.status).toLowerCase()] ?? printPayment.status },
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

  const rows = table.getRowModel().rows;
  const displayPageCount = Math.max(listData?.hasMore ? page + 2 : page + 1, 1);
  const resetFilters = () => {
    setSearch('');
    setStatusFilter('');
    setDirectionFilter('');
    form.reset(emptyDefaults('payable', baseCurrency ?? ''));
    resetPaging();
  };

  const pagerButtonClass = (disabled: boolean) =>
    cn(
      'inline-flex h-10 w-10 items-center justify-center rounded-warm border transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
      disabled
        ? 'cursor-not-allowed border-light-outline-variant text-light-on-surface-variant opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant'
        : 'border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
    );

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">المدفوعات</h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة مدفوعات الموردين ومقبوضات العملاء، توزيع الفواتير، الدفعات المقدمة، التسوية البنكية والمرتجعات
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary/90 dark:focus-visible:ring-dark-primary"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
            <span>إضافة دفعة</span>
          </button>
        )}
      </header>

      {/* Toolbar: search, direction, status, page size */}
      <section
        aria-label="أدوات البحث والتصفية"
        className="grid grid-cols-1 items-end gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md md:grid-cols-12 dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex flex-col gap-1 md:col-span-4">
          <label htmlFor="payments-search" className={fieldLabelClass}>بحث</label>
          <div className="relative">
            <Search className="pointer-events-none absolute end-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
            <input
              id="payments-search"
              type="search"
              value={search}
              onChange={e => { setSearch(e.target.value); resetPaging(); }}
              placeholder="بحث برقم الدفعة أو الطرف المقابل..."
              className={cn(fieldClass, 'pe-10')}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1 md:col-span-3">
          <label htmlFor="payments-direction-filter" className={fieldLabelClass}>النوع / الاتجاه</label>
          <select
            id="payments-direction-filter"
            value={directionFilter}
            onChange={e => {
              const dir = e.target.value as PaymentDirection | '';
              setDirectionFilter(dir);
              form.reset(emptyDefaults((dir || 'payable') as PaymentDirection, baseCurrency ?? ''));
              resetPaging();
            }}
            className={fieldClass}
          >
            <option value="">جميع الاتجاهات</option>
            <option value="payable">دفع للموردين</option>
            <option value="receivable">قبض من العملاء</option>
          </select>
        </div>

        <div className="flex flex-col gap-1 md:col-span-3">
          <label htmlFor="payments-status-filter" className={fieldLabelClass}>الحالة</label>
          <select
            id="payments-status-filter"
            value={statusFilter}
            onChange={e => { setStatusFilter(e.target.value as PaymentStatus | ''); resetPaging(); }}
            className={fieldClass}
          >
            <option value="">جميع الحالات</option>
            <option value="draft">مسودة</option>
            <option value="posted">مرحل</option>
            <option value="cleared">مصفاة</option>
            <option value="bounced">مرتجع</option>
            <option value="cancelled">ملغي</option>
            <option value="reversed">معكوس</option>
          </select>
        </div>

        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="payments-page-size" className={fieldLabelClass}>صفوف لكل صفحة</label>
          <select
            id="payments-page-size"
            value={pageSize}
            onChange={e => { setPageSize(Number(e.target.value)); resetPaging(); }}
            className={cn(fieldClass, 'font-warm-mono text-warm-mono-md')}
          >
            {[10, 20, 30, 50, 100].map(size => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>
      </section>

      {/* Loading skeleton */}
      {showSkeleton && (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل المدفوعات"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex items-center gap-gutter-md border-b border-light-outline-variant bg-light-surface-container px-4 py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
            {['w-24', 'w-32', 'w-20', 'w-20', 'w-24', 'w-24'].map((w, i) => (
              <div key={i} className={`h-3 ${w} animate-pulse rounded-warm-sm bg-light-surface-container-highest dark:bg-dark-surface-container-highest`} />
            ))}
          </div>
          <div className="flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md px-4 py-4">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-20 animate-pulse rounded-warm-sm bg-light-surface-container-high md:block dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-6 w-24 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Error card with retry */}
      {!showSkeleton && effectiveError && (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
        >
          <CircleAlert className="h-9 w-9 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">تعذّر تحميل المدفوعات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تعذّر تحميل البيانات.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:bg-light-error/90 dark:bg-dark-error dark:text-dark-on-error"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Empty state */}
      {!showSkeleton && !effectiveError && rows.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-12 text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <Inbox className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
          <h2 className="font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">لا توجد مدفوعات مطابقة</h2>
          <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لم يتم العثور على حركات دفع أو قبض تطابق معايير البحث أو التصفية الحالية.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-gutter-xs inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
          >
            إعادة تعيين التصفية
          </button>
        </div>
      )}

      {/* Payments table */}
      {!showSkeleton && !effectiveError && rows.length > 0 && (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[1080px] border-collapse text-start" aria-label="جدول المدفوعات">
              <caption className="sr-only">جدول المدفوعات</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = header.column.id === 'actions';
                      const headerContent = (
                        <span className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? <SortCaret direction="asc" /> : sorted === 'desc' ? <SortCaret direction="desc" /> : null}
                        </span>
                      );
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                          className={cn(
                            'whitespace-nowrap px-3 py-3 text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                            metaClass,
                            sticky && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container',
                          )}
                        >
                          {canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="cursor-pointer select-none rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                            >
                              {headerContent}
                            </button>
                          ) : headerContent}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant align-middle dark:divide-dark-outline-variant">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="group bg-light-surface-container-lowest transition-colors duration-100 hover:bg-light-surface-container-low/60 dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container/40"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = cell.column.id === 'actions';
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-3 py-3 align-middle',
                            metaClass,
                            sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination footer (server cursor paging) */}
          <nav
            aria-label="التنقل بين الصفحات"
            className="flex flex-wrap items-center justify-between gap-gutter-md border-t border-light-outline-variant bg-light-surface-container-low px-4 py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span>
                عرض <span className="font-warm-mono font-semibold text-light-on-surface dark:text-dark-on-surface" dir="ltr">{rows.length}</span> دفعة
              </span>
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">
              <button type="button" onClick={() => setPage(0)} disabled={page === 0} aria-label="الصفحة الأولى" className={cn('hidden sm:inline-flex', pagerButtonClass(page === 0))}>
                <PagerChevron direction="prev" double />
              </button>
              <button type="button" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} aria-label="الصفحة السابقة" className={pagerButtonClass(page === 0)}>
                <PagerChevron direction="prev" />
              </button>
              <span role="status" className="flex items-center gap-1 px-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                الصفحة
                <strong className="text-light-on-surface dark:text-dark-on-surface">{page + 1}</strong>
                من
                <strong className="text-light-on-surface dark:text-dark-on-surface">{displayPageCount}</strong>
              </span>
              <button type="button" onClick={() => setPage(p => p + 1)} disabled={!listData?.hasMore} aria-label="الصفحة التالية" className={pagerButtonClass(!listData?.hasMore)}>
                <PagerChevron direction="next" />
              </button>
              <button type="button" onClick={() => setPage(displayPageCount - 1)} disabled={!listData?.hasMore} aria-label="الصفحة الأخيرة" className={cn('hidden sm:inline-flex', pagerButtonClass(!listData?.hasMore))}>
                <PagerChevron direction="next" double />
              </button>
            </div>
          </nav>
        </section>
      )}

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
        <div className="stitch-warm flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div>
              <h3 className="font-warm-headline text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">توزيع الدفعة على الفواتير (اختياري للمقدمات)</h3>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                إن وُجد، يجب أن يساوي مجموع التوزيع مبلغ الدفعة: {fmtCurrency(Number(form.watch('amount') ?? 0))} {form.watch('currency')}
              </p>
            </div>
          </div>
          {outstandingTruncated && (
            <p className="rounded-warm border border-light-warning/40 bg-light-warning-container px-3 py-2 font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container">
              تعرض القائمة أول 100 فاتورة مستحقة مرتبة بأقدم تاريخ استحقاق أولاً — قد لا تظهر الفواتير الأحدث هنا.
            </p>
          )}
          <div className="flex max-h-60 flex-col gap-gutter-xs overflow-y-auto">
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
                <div key={alloc.invoiceId ?? idx} className="flex flex-wrap items-end gap-2 rounded-warm border border-light-outline-variant p-2 dark:border-dark-outline-variant">
                  <SelectField
                    label="الفاتورة"
                    value={alloc.invoiceId ?? ''}
                    onChange={e => handlePickInvoice(idx, e.target.value)}
                    options={optionsWithSecondary}
                    placeholder="اختر الفاتورة..."
                    className="min-w-0 basis-full sm:basis-auto sm:flex-1"
                  />
                  <TextField label="المبلغ المخصص" type="number" value={alloc.amountAllocated} onChange={e => { const arr = form.getValues('allocations') ?? []; arr[idx] = { ...arr[idx], amountAllocated: parseFloat(e.target.value) || 0 }; form.setValue('allocations', arr); }} className="w-full sm:w-32" />
                  <button type="button" onClick={() => form.setValue('allocations', (form.getValues('allocations') ?? []).filter((_, i) => i !== idx))} className="min-h-[44px] shrink-0 whitespace-nowrap px-2 font-warm-label text-warm-label-sm text-light-error hover:underline dark:text-dark-error">حذف</button>
                </div>
              );
            })}
          </div>
          <button type="button" className="mt-2 inline-flex min-h-[36px] w-fit items-center gap-1 rounded-warm border border-light-outline-variant px-gutter-sm font-warm-label text-warm-label-sm text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container" onClick={() => form.setValue('allocations', [...(form.getValues('allocations') ?? []), { invoiceId: '', invoiceNumber: '', counterpartyId: '', counterpartyName: '', amountAllocated: 0 }])}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            إضافة توزيع
          </button>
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
    </div>
  );
}
