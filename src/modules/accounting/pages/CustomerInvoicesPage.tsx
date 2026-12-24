import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import {
  Ban,
  CircleCheck,
  Eye,
  Info,
  Lock,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  RefreshCw,
  Search,
  Send,
  Trash2,
  TriangleAlert,
  Wallet,
} from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { customerInvoiceService } from '../../../services/CustomerInvoiceService';
import { useToast } from '../../../components/feedback/toast/Toast';
import {
  useCustomerInvoices,
  useCreateCustomerInvoice,
  useUpdateCustomerInvoice,
  usePostCustomerInvoice,
  useCancelCustomerInvoice,
  useCustomers,
} from '../hooks/useCustomerInvoices';
import { useProductList } from '../../../hooks/useProducts';
import { useBaseCurrency } from '../../../hooks/useBaseCurrency';
import { useSalesDeliveries } from '../../../modules/sales/hooks/useSales';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { DocPrintDialog, type DocLine } from '../../../components/feedback/DocPrintDialog';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { registerNumber, toInputDate } from '../../../lib/formNumber';
import { customerOption, productOption, deliveryOption } from '../../../lib/selectLabels';
import { statusLabelAr } from '../../../components/data-display/statusLabelsAr';
// C15: one numeral system for the whole module. Every bare
// `n.toLocaleString()` in this file rendered LATIN digits while the reports and
// the detail drawer rendered Arabic-Indic, so the same 1,150 read two different
// ways depending on the screen it appeared on.
import { fmtCurrency, fmtNum, toDateSafe } from '../../../lib/arLocale';
import type { CustomerInvoiceStatus, CustomerInvoiceLine, CustomerInvoice } from '../../../types/firebase/customer_invoices';
import { filterProductsForUse } from '../../../types/firebase/products';
import { DocumentChain } from '../../../components/documents/DocumentChain';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

const customerInvoiceColumnHelper = createColumnHelper<CustomerInvoice>();

/**
 * Warm action control shared by every row action.
 *
 * `min-h-[44px] min-w-[44px]` on touch widths (the mockup's 44px target) with
 * `lg:` collapsing back to the compact 36px used on desktop, where the pointer
 * is precise.
 */
const WARM_ACTION_BASE =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-warm border border-light-outline-variant px-2 font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary lg:min-h-[36px] lg:min-w-[36px]';

const WARM_PILL_ICON = 'h-3.5 w-3.5 shrink-0';

/** Warm status tone per customer-invoice lifecycle state (label stays shared). */
const INVOICE_STATUS_TONES: Record<string, string> = {
  draft:
    'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  posted:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  partially_paid:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  paid: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  cancelled:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

function InvoiceStatusIcon({ status }: { status: string }) {
  switch (status) {
    case 'posted':
      return <Send className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'partially_paid':
      return <Wallet className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'paid':
      return <CircleCheck className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'cancelled':
      return <Ban className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'draft':
      return <Pencil className={WARM_PILL_ICON} aria-hidden="true" />;
    default:
      return <Info className={WARM_PILL_ICON} aria-hidden="true" />;
  }
}

/** Status pill in the warm palette; the Arabic label comes from the shared map. */
function InvoiceStatusPill({ status }: { status: string }) {
  const key = status.toLowerCase();
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-warm-label text-warm-label-sm',
        INVOICE_STATUS_TONES[key] ?? INVOICE_STATUS_TONES.draft,
      )}
    >
      <InvoiceStatusIcon status={key} />
      {statusLabelAr(key)}
    </span>
  );
}

/**
 * Row-level post button with WI-2 pre-checks. Server-side customer posting
 * only flips status (reusing the delivery JE), and its meaningful gate is
 * the credit limit — checked here via the same assertion the server runs.
 */
function PostCustomerInvoiceButton({ inv }: { inv: CustomerInvoice }) {
  const postMutation = usePostCustomerInvoice();
  const { toast } = useToast();
  // ONE exposure read per customer (shared by every row of that customer for a
  // minute) instead of a full exposure query PER ROW keyed by each invoice's
  // balance. The block is then decided locally with the same arithmetic
  // `assertWithinCreditLimit` applies (no override), and the server re-checks
  // it authoritatively on post anyway.
  const credit = useQuery({
    queryKey: ['credit-exposure', inv.customerId],
    queryFn: () => customerInvoiceService.getCustomerExposure(inv.customerId),
    staleTime: 60 * 1000,
  });
  const blocked = credit.data?.limit != null
    && credit.data.total + inv.balance > credit.data.limit + 0.005;
  // A failed gate QUERY can be a raw Firestore 403; route it through the Arabic
  // renderer. The specific credit-limit wording is mapped in errorMessages.ts.
  const message = credit.error
    ? toUserMessage(credit.error, { fallback: 'تعذّر التحقق من حد الائتمان لهذا العميل.' })
    : blocked
      ? `تجاوز حد الائتمان: التعرض ${credit.data!.total} + ${inv.balance} أكبر من الحد ${credit.data!.limit}`
      : undefined;
  const handlePost = async () => {
    try {
      await postMutation.mutateAsync(inv.id);
      toast({ type: 'success', title: 'تم الترحيل', description: 'تم ترحيل الفاتورة.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل ترحيل الفاتورة' }) });
    }
  };
  return (
    <button
      type="button"
      onClick={handlePost}
      disabled={postMutation.isPending || credit.isPending || blocked}
      title={message}
      className={cn(
        WARM_ACTION_BASE,
        blocked
          ? ''
          : 'border-transparent bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container',
      )}
    >
      {blocked ? <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
      ترحيل
    </button>
  );
}

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'أدخل تاريخاً صحيحاً')
  .transform((s) => new Date(`${s}T00:00:00`));

const invoiceFormSchema = z.object({
  customerId: z.string().min(1, 'العميل مطلوب'),
  invoiceDate: dateString,
  dueDate: dateString,
  currency: z.string().min(1),
  exchangeRate: z.number({ message: 'الرجاء إدخال سعر صرف صحيح' }).min(0),
  paymentTerms: z.string(),
  deliveryId: z.string(),
  salesOrderId: z.string(),
  lines: z.array(z.object({
    productId: z.string().min(1, 'الصنف مطلوب'),
    productCode: z.string(),
    productName: z.string(),
    unit: z.string(),
    quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).positive('الكمية يجب أن تكون أكبر من صفر'),
    unitPrice: z.number({ message: 'الرجاء إدخال سعر وحدة صحيح' }).min(0, 'سعر الوحدة لا يكون سالباً'),
    totalPrice: z.number({ message: 'الرجاء إدخال سعر إجمالي صحيح' }),
    taxAmount: z.number({ message: 'الرجاء إدخال مبلغ ضريبة صحيح' }).optional(),
    taxRate: z.number({ message: 'الرجاء إدخال نسبة ضريبة صحيحة' }).optional(),
    discountAmount: z.number({ message: 'الرجاء إدخال مبلغ خصم صحيح' }).optional(),
    discountRate: z.number({ message: 'الرجاء إدخال نسبة خصم صحيحة' }).optional(),
    description: z.string().optional(),
  })).min(1, 'يجب إضافة صنف واحد على الأقل'),
  notes: z.string(),
});

type InvoiceFormData = z.output<typeof invoiceFormSchema>;
type InvoiceFormInput = z.input<typeof invoiceFormSchema>;

/**
 * Fresh-create defaults.
 *
 * `baseCurrency` is the CONFIGURED ledger currency. It was the literal `'SAR'`,
 * which labelled every customer invoice raised through this form as a FOREIGN
 * document against an EGP ledger — and since `'SAR' !== 'EGP'`, posting one
 * would take the exchange-rate branch on an amount that was always base
 * currency.
 */
const emptyDefaults = (baseCurrency: string): InvoiceFormInput => ({
  customerId: '',
  invoiceDate: toInputDate(new Date()),
  dueDate: toInputDate(new Date(Date.now() + 30 * 86400000)),
  currency: baseCurrency,
  exchangeRate: 1,
  paymentTerms: 'Net 30',
  deliveryId: '',
  salesOrderId: '',
  lines: [{ productId: '', productCode: '', productName: '', unit: 'unit', quantity: 1, unitPrice: 0, totalPrice: 0 }],
  notes: '',
});

function formatDate(ts: { toDate(): Date } | undefined): string {
  if (!ts) return '-';
  try { return ts.toDate().toLocaleDateString('ar-EG'); } catch { return '-'; }
}

export default function CustomerInvoicesPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('sales:write');
  const canPost = hasPermission('accounting:write') && hasPermission('accounting:post');
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerInvoiceStatus | ''>('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [printId, setPrintId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useCustomerInvoices({
    search: search || undefined,
    status: statusFilter || undefined,
    cursor,
    pageSize,
  });
  const invoices = listData?.data;
  const resetPaging = () => { setPage(0); setPageCursors({}); };

  useEffect(() => {
    if (listData?.nextCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.nextCursor }));
    }
  }, [listData?.nextCursor, page, isLoading]);
  const { data: customers } = useCustomers();
  const { data: deliveries } = useSalesDeliveries();
  const { data: productList } = useProductList({ pageSize: 500 });
  const createMutation = useCreateCustomerInvoice();
  const updateMutation = useUpdateCustomerInvoice();
  const postMutation = usePostCustomerInvoice();
  const cancelMutation = useCancelCustomerInvoice();

  // The configured ledger currency. `null` until the settings query resolves, and
  // it stays `null` when Accounting Settings has no currency — in which case
  // creating is refused rather than labelled with a guess.
  const baseCurrency = useBaseCurrency();

  const form = useForm<InvoiceFormInput, unknown, InvoiceFormData>({
    resolver: zodResolver(invoiceFormSchema),
    defaultValues: emptyDefaults(baseCurrency ?? ''),
  });

  const customerOptions = useMemo(() =>
    customers?.map((c) => customerOption(c)) ?? [],
  [customers]);

  const productOptions = useMemo(() => {
    // What an invoice to a customer can bill: the SELLABLE side.
    const rows = filterProductsForUse(productList?.data ?? [], 'sellable');
    return [{ value: '', label: 'اختر المنتج' }, ...rows.map(p => ({ ...productOption({ id: p.id, code: p.code, name: p.name, unit: p.unit }), code: p.code, name: p.name }))];
  }, [productList]);

  const handleLineProductPick = (idx: number, productId: string) => {
    const arr = [...(form.getValues('lines') ?? [])];
    const prev = arr[idx]!;
    const p = (productList?.data ?? []).find(x => x.id === productId);
    arr[idx] = { ...prev, productId, productCode: p?.code ?? '', productName: p?.name ?? '' };
    form.setValue('lines', arr);
  };

  const watchedCustomerId = form.watch('customerId');
  const watchedDeliveryId = form.watch('deliveryId');
  const watchedLines = form.watch('lines') ?? [];
  const watchedCurrency = form.watch('currency');
  const deliveryOptions = useMemo(() => {
    const mine = (deliveries ?? []).filter(d =>
      d.status === 'completed' && (!watchedCustomerId || d.customerId === watchedCustomerId),
    );
    const customerNameById = new Map((customers ?? []).map((c) => [c.id, c.name] as const));
    return [
      { value: '', label: 'بدون توصيلة' },
      ...mine.map(d => deliveryOption({ id: d.id, deliveryNumber: d.deliveryNumber }, customerNameById.get(d.customerId))),
    ];
  }, [deliveries, watchedCustomerId, customers]);

  // Picking a delivery links it (deliveryId/salesOrderId for the
  // duplicate-invoice guard + postedEntryId lookup) and copies its lines so
  // the invoice can't diverge from the posted delivery JE.
  const handleDeliveryPick = useCallback((deliveryId: string) => {
    if (!deliveryId) {
      form.setValue('deliveryId', '');
      form.setValue('salesOrderId', '');
      return;
    }
    const del = (deliveries ?? []).find(d => d.id === deliveryId);
    if (!del) return;
    form.setValue('deliveryId', del.id);
    form.setValue('salesOrderId', del.salesOrderId);
    form.setValue('lines', del.items.map(l => ({
      productId: l.productId,
      productCode: l.productCode,
      productName: l.productName,
      unit: l.unit,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      totalPrice: l.totalPrice,
      taxAmount: l.taxAmount,
      taxRate: l.taxRate,
      discountAmount: l.discountAmount,
      discountRate: l.discountRate,
    })));
  }, [deliveries, form]);

  const openCreate = useCallback(() => {
    setEditingId(null);
    setFormError(null);
    if (!baseCurrency) {
      form.reset(emptyDefaults(''));
      setFormOpen(true);
      setFormError(
        'لم يتم إعداد عملة الشركة. اضبط العملة من إعدادات المحاسبة قبل إنشاء فاتورة.',
      );
      return;
    }
    form.reset(emptyDefaults(baseCurrency));
    setFormOpen(true);
  }, [form, baseCurrency]);

  const openEdit = useCallback((inv: CustomerInvoice) => {
    setEditingId(inv.id);
    setFormError(null);
    form.reset({
      customerId: inv.customerId,
      invoiceDate: toInputDate(inv.invoiceDate),
      dueDate: toInputDate(inv.dueDate),
      currency: inv.currency,
      exchangeRate: inv.exchangeRate ?? 1,
      paymentTerms: inv.paymentTerms ?? '',
      deliveryId: inv.deliveryId ?? '',
      salesOrderId: inv.salesOrderId ?? '',
      lines: inv.lines.map((l: CustomerInvoiceLine) => ({
        productId: l.productId,
        productCode: l.productCode,
        productName: l.productName,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        totalPrice: l.totalPrice,
        taxAmount: l.taxAmount,
        taxRate: l.taxRate,
        discountAmount: l.discountAmount,
        discountRate: l.discountRate,
        description: l.description,
      })),
      notes: inv.notes ?? '',
    });
    setFormOpen(true);
  }, [form]);

  const handleSave = useCallback(async () => {
    setFormError(null);
    try {
      const values = invoiceFormSchema.parse(form.getValues());

      const payload = {
        customerId: values.customerId,
        invoiceDate: values.invoiceDate,
        dueDate: values.dueDate,
        currency: values.currency,
        exchangeRate: values.exchangeRate,
        paymentTerms: values.paymentTerms || undefined,
        deliveryId: values.deliveryId || undefined,
        salesOrderId: values.salesOrderId || undefined,
        lines: values.lines,
        notes: values.notes || undefined,
      };

      if (editingId) {
        // A draft edit is an UPDATE. This used to run the create mutation with
        // `{ id, data }`, which createInvoice cannot read (it expects the
        // invoice payload at the top level) - so saving an edited draft always
        // failed. `useUpdateCustomerInvoice` is the hook that maps to
        // `customerInvoiceService.updateInvoice`.
        await updateMutation.mutateAsync({ id: editingId, data: payload });
      } else {
        await createMutation.mutateAsync(payload);
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل حفظ الفاتورة' }));
    }
  }, [form, editingId, createMutation, updateMutation]);

  const handleConfirmCancel = async () => {
    if (!cancelId) return;
    try {
      await cancelMutation.mutateAsync(cancelId);
      setCancelId(null);
    } catch (e) {
      const message = toUserMessage(e, { fallback: 'فشل إلغاء الفاتورة' });
      setFormError(message);
      toast({ type: 'error', title: 'خطأ', description: message });
      setCancelId(null);
    }
  };

  const columns = [
    customerInvoiceColumnHelper.accessor('invoiceNumber', {
      header: 'رقم الفاتورة',
      // C13: a document number is a Latin identifier in an RTL cell, so it is
      // isolated, and `title` keeps the full value recoverable under the
      // truncate.
      cell: (info) => (
        <span
          dir="ltr"
          className="block max-w-[140px] truncate font-warm-mono text-warm-mono-md font-semibold text-light-on-surface dark:text-dark-on-surface"
          title={info.getValue()}
        >
          {info.getValue()}
        </span>
      ),
    }),
    customerInvoiceColumnHelper.accessor('customerName', {
      header: 'العميل',
      meta: { className: 'max-w-[200px]' },
      cell: (info) => {
        const inv = info.row.original;
        return (
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface" title={info.getValue()}>{info.getValue()}</span>
            {inv.customerTaxId ? (
              <span dir="ltr" className="truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                ضريبي: {inv.customerTaxId}
              </span>
            ) : null}
          </span>
        );
      },
    }),
    customerInvoiceColumnHelper.accessor('total', {
      header: 'المبلغ',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const inv = info.row.original;
        return <span className="font-warm-mono text-warm-mono-md tabular-nums whitespace-nowrap"><bdi dir="ltr">{fmtCurrency(info.getValue())} {inv.currency}</bdi></span>;
      },
    }),
    customerInvoiceColumnHelper.accessor('balance', {
      header: 'المتبقي',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const inv = info.row.original;
        const outstanding = info.getValue() > 0 && inv.status !== 'cancelled';
        return (
          <span
            className={cn(
              'font-warm-mono text-warm-mono-md tabular-nums whitespace-nowrap',
              outstanding
                ? 'font-semibold text-light-warning dark:text-dark-warning'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant',
            )}
            title={`المدفوع ${fmtCurrency(inv.paidAmount)}`}
          >
            <bdi dir="ltr">{fmtCurrency(info.getValue())} {inv.currency}</bdi>
          </span>
        );
      },
    }),
    // E2: nine columns cannot fit 272px, and this table now scrolls (the
    // actions column is pinned, so hiding a SECONDARY column is safe — the
    // actions stay reachable). Dates return at `md`, the delivery/sales-order
    // pair at `lg`.
    customerInvoiceColumnHelper.accessor((inv) => toDateSafe(inv.invoiceDate)?.getTime() ?? 0, {
      id: 'invoiceDate',
      header: 'التاريخ',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{formatDate(info.row.original.invoiceDate)}</bdi>,
    }),
    customerInvoiceColumnHelper.accessor((inv) => toDateSafe(inv.dueDate)?.getTime() ?? 0, {
      id: 'dueDate',
      header: 'الاستحقاق',
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{formatDate(info.row.original.dueDate)}</bdi>,
    }),
    customerInvoiceColumnHelper.display({
      id: 'delivery',
      header: 'التوصيلة / أمر البيع',
      meta: { className: 'hidden lg:table-cell max-w-[180px]' },
      cell: (info) => {
        const inv = info.row.original;
        return (
          <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant" title={`التوصيلة: ${inv.deliveryNumber ?? '-'} — أمر البيع: ${inv.salesOrderNumber ?? '-'}`}>
            <span className="block truncate">توصيلة: <bdi dir="ltr" className="font-warm-mono">{inv.deliveryNumber ?? '-'}</bdi></span>
            <span className="block truncate">بيع: <bdi dir="ltr" className="font-warm-mono">{inv.salesOrderNumber ?? '-'}</bdi></span>
          </span>
        );
      },
    }),
    customerInvoiceColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <InvoiceStatusPill status={info.getValue()} />,
    }),
    customerInvoiceColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const inv = info.row.original;
        return (
          /* E3: up to six controls in a non-wrapping row (~240px) inside the
             pinned actions column. `flex-wrap` lets them stack rather than
             overflow — collapsing into `ActionsMenu` was the alternative, but
             that changes the accessible control list, so the minimum fix is
             taken here. */
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            <button type="button" onClick={() => setDetailsId(inv.id)} className={WARM_ACTION_BASE}>
              <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              عرض
            </button>
            <button type="button" onClick={() => setPrintId(inv.id)} className={WARM_ACTION_BASE}>
              <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              طباعة
            </button>
            {inv.status === 'draft' && (
              <>
                {canWrite && (
                  <>
                    <button type="button" onClick={() => openEdit(inv)} className={WARM_ACTION_BASE}>
                      <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      تعديل
                    </button>
                    <button
                      type="button"
                      onClick={() => setCancelId(inv.id)}
                      disabled={cancelMutation.isPending}
                      className={cn(
                        WARM_ACTION_BASE,
                        'border-light-error/40 text-light-error hover:bg-light-error-container/30 dark:border-dark-error/40 dark:text-dark-error dark:hover:bg-dark-error-container/20',
                      )}
                    >
                      <Ban className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      إلغاء
                    </button>
                  </>
                )}
                {canPost && (
                  <PostCustomerInvoiceButton inv={inv} />
                )}
              </>
            )}
          </div>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: invoices ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? page + 2 : page + 1,
  });

  const detailsInv = detailsId ? invoices?.find(i => i.id === detailsId) : undefined;
  const cancelInv = cancelId ? invoices?.find(i => i.id === cancelId) : undefined;
  const cancelDescription = cancelInv
    ? `سيتم إلغاء الفاتورة ${cancelInv.invoiceNumber} للعميل ${cancelInv.customerName} بمبلغ ${fmtCurrency(cancelInv.total)} ${cancelInv.currency} (المتبقي ${fmtCurrency(cancelInv.balance)} ${cancelInv.currency}). ستصبح حالتها ملغي.`
    : 'سيتم إلغاء الفاتورة المحددة (—). ستصبح حالتها ملغي.';
  const detailsCurrency = detailsInv?.currency ?? '';
  const amountRows: Array<{ label: string; value: number; strong?: boolean; tone?: 'warning' | 'success' }> = detailsInv ? [
    { label: 'الصافي قبل الخصم والضريبة', value: detailsInv.subtotal },
    { label: 'الخصم', value: detailsInv.discountTotal },
    { label: 'الضريبة', value: detailsInv.taxTotal },
    { label: 'الإجمالي', value: detailsInv.total, strong: true },
    { label: 'المدفوع', value: detailsInv.paidAmount },
    // A remaining balance is actionable (collect it); a settled one is not.
    { label: 'المتبقي', value: detailsInv.balance, strong: true, tone: detailsInv.balance > 0.005 ? 'warning' : 'success' },
  ] : [];
  const detailsFields: DetailField[] = detailsInv ? [
    // ── The document itself ──────────────────────────────────────────────
    { section: 'بيانات الفاتورة', label: 'رقم الفاتورة', value: detailsInv.invoiceNumber },
    { section: 'بيانات الفاتورة', label: 'العميل', value: detailsInv.customerName },
    ...(detailsInv.customerTaxId ? [{ section: 'بيانات الفاتورة', label: 'الرقم الضريبي للعميل', value: detailsInv.customerTaxId }] : []),
    { section: 'بيانات الفاتورة', label: 'تاريخ الفاتورة', value: formatDate(detailsInv.invoiceDate) },
    { section: 'بيانات الفاتورة', label: 'تاريخ الاستحقاق', value: formatDate(detailsInv.dueDate) },
    // ── Lifecycle ────────────────────────────────────────────────────────
    { section: 'الحالة', label: 'الحالة', value: <InvoiceStatusPill status={detailsInv.status} /> },
    ...(detailsInv.postedEntryId ? [{ section: 'الحالة', label: 'قيد اليومية', value: <Link to={`/accounting/journal-entries/${detailsInv.postedEntryId}`} className="inline-flex items-center gap-1 text-primary hover:underline">عرض القيد<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline-block rtl:scale-x-[-1]"><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg></Link> }] : []),
    // ── Money: one card, currency stated once, balance toned ─────────────
    { section: 'المبالغ', label: 'الملخص', wide: true, value: (
      <dl className="overflow-hidden rounded-warm border border-light-outline-variant dark:border-dark-outline-variant">
        {detailsCurrency ? (
          <div className="flex items-center justify-between gap-3 bg-light-surface-container px-3 py-1.5 dark:bg-dark-surface-container">
            <dt className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">العملة</dt>
            <dd className="font-warm-mono text-warm-mono-sm" dir="ltr">{detailsCurrency}</dd>
          </div>
        ) : null}
        <div className="divide-y divide-light-outline-variant/60 dark:divide-dark-outline-variant/60">
          {amountRows.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-3 px-3 py-2">
              <dt className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{row.label}</dt>
              <dd className={cn(
                'font-warm-mono text-warm-mono-md tabular-nums',
                row.strong && 'font-semibold',
                row.tone === 'warning' && 'text-light-warning dark:text-dark-warning',
                row.tone === 'success' && 'text-light-success dark:text-dark-success',
              )}>
                <bdi dir="ltr">{fmtCurrency(row.value)}</bdi>
              </dd>
            </div>
          ))}
        </div>
      </dl>
    ) },
    // ── Lines ────────────────────────────────────────────────────────────
    { section: 'الأصناف', label: `الأصناف (${detailsInv.lines.length})`, wide: true, value: detailsInv.lines.length === 0 ? '-' : (
      <ul className="divide-y divide-light-outline-variant/70 overflow-hidden rounded-warm border border-light-outline-variant dark:divide-dark-outline-variant/70 dark:border-dark-outline-variant">
        {detailsInv.lines.map((line, index) => (
          <li key={`${line.id}-${index}`} className="flex items-start justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="truncate font-warm-body text-warm-body-md" title={line.productName}>{line.productName}</p>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <bdi dir="ltr">{fmtNum(line.quantity)}</bdi> {line.unit} × <bdi dir="ltr">{fmtCurrency(line.unitPrice)}</bdi>
                {(line.discountAmount ?? 0) > 0 ? <> · خصم <bdi dir="ltr">{fmtCurrency(line.discountAmount ?? 0)}</bdi></> : null}
                {(line.taxAmount ?? 0) > 0 ? <> · ضريبة <bdi dir="ltr">{fmtCurrency(line.taxAmount ?? 0)}</bdi></> : null}
              </p>
            </div>
            <bdi dir="ltr" className="shrink-0 font-warm-mono text-warm-mono-md font-semibold tabular-nums">{fmtCurrency(line.totalPrice)}</bdi>
          </li>
        ))}
      </ul>
    ) },
    // ── What it is tied to ───────────────────────────────────────────────
    { section: 'الربط', label: 'رقم التوصيلة', value: detailsInv.deliveryNumber ?? '-' },
    { section: 'الربط', label: 'رقم أمر البيع', value: detailsInv.salesOrderNumber ?? '-' },
    // ── References ───────────────────────────────────────────────────────
    { section: 'المراجع', label: 'ملاحظات', wide: true, value: detailsInv.notes ?? '-' },
    { section: 'المراجع', label: 'سلسلة المستندات', wide: true, value: <DocumentChain documentId={detailsInv.id} documentType="customer_invoice" /> },
  ] : [];

  const printInv = printId ? invoices?.find((i) => i.id === printId) : undefined;
  const fmtMoney = (n: number) => `${fmtCurrency(n)} ${printInv?.currency ?? ''}`.trim();
  const printLines: DocLine[] = (printInv?.lines ?? []).map((l) => ({
    code: l.productCode,
    name: l.productName,
    quantity: String(l.quantity),
    unit: l.unit,
    unitPrice: fmtCurrency(l.unitPrice),
    total: fmtCurrency(l.totalPrice),
  }));
  const printTotals = printInv
    ? [
        ...(printInv.discountTotal > 0 ? [{ label: 'الخصم', value: fmtMoney(printInv.discountTotal) }] : []),
        { label: 'الضريبة', value: fmtMoney(printInv.taxTotal) },
        { label: 'الإجمالي', value: fmtMoney(printInv.total), strong: true },
        ...(printInv.paidAmount > 0 ? [{ label: 'المدفوع', value: fmtMoney(printInv.paidAmount) }] : []),
        ...(printInv.balance > 0 ? [{ label: 'المتبقي', value: fmtMoney(printInv.balance) }] : []),
      ]
    : [];
  const printFields = printInv
    ? [
        { label: 'العميل', value: printInv.customerName },
        { label: 'الرقم الضريبي', value: printInv.customerTaxId ?? '-' },
        { label: 'تاريخ الفاتورة', value: formatDate(printInv.invoiceDate) },
        { label: 'تاريخ الاستحقاق', value: formatDate(printInv.dueDate) },
        { label: 'شروط الدفع', value: printInv.paymentTerms ?? '-' },
        ...(printInv.salesOrderNumber ? [{ label: 'أمر البيع', value: printInv.salesOrderNumber }] : []),
        ...(printInv.deliveryNumber ? [{ label: 'أمر التسليم', value: printInv.deliveryNumber }] : []),
      ]
    : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || postMutation.isPending || cancelMutation.isPending;
  const hasActiveFilters = search.length > 0 || statusFilter !== '';
  const resetFilters = () => { setSearch(''); setStatusFilter(''); resetPaging(); };

  // Live totals of what is being edited. Derived from the form's own lines —
  // never invented: the discount and tax come from each line's entered
  // amounts, and `totalPrice` is quantity × unit price.
  const formNet = watchedLines.reduce((sum, l) => sum + (l.totalPrice || 0), 0);
  const formDiscount = watchedLines.reduce((sum, l) => sum + (l.discountAmount || 0), 0);
  const formTax = watchedLines.reduce((sum, l) => sum + (l.taxAmount || 0), 0);
  const formTotal = formNet - formDiscount + formTax;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            فواتير العملاء
          </h1>
          <p className="mt-gutter-xs max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إنشاء وتعديل وترحيل وإلغاء الفواتير الضريبية للعملاء، مع إمكانية الإنشاء التلقائي من التوصيلات المكتملة
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <Plus className="h-[18px] w-[18px]" aria-hidden="true" />
            <span>إضافة فاتورة</span>
          </button>
        )}
      </header>

      {/* Toolbar: search + status filter */}
      <section
        aria-label="أدوات البحث والتصفية"
        className="grid grid-cols-1 items-end gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low md:grid-cols-12"
      >
        <div className="flex flex-col gap-1 md:col-span-6">
          <label htmlFor="customer-invoice-search" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بحث
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            />
            <input
              id="customer-invoice-search"
              type="search"
              value={search}
              onChange={e => { setSearch(e.target.value); resetPaging(); }}
              placeholder="بحث برقم الفاتورة..."
              className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-3 ps-10 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary"
            />
          </div>
        </div>
        <div className="flex flex-col gap-1 md:col-span-4">
          <label htmlFor="customer-invoice-status" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            الحالة
          </label>
          <select
            id="customer-invoice-status"
            value={statusFilter}
            onChange={e => { setStatusFilter(e.target.value as CustomerInvoiceStatus); resetPaging(); }}
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary"
          >
            <option value="">جميع الحالات</option>
            <option value="draft">مسودة</option>
            <option value="posted">مرحل</option>
            <option value="partially_paid">مدفوع جزئياً</option>
            <option value="paid">مدفوع</option>
            <option value="cancelled">ملغي</option>
          </select>
        </div>
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="customer-invoice-page-size" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            صفوف لكل صفحة
          </label>
          <select
            id="customer-invoice-page-size"
            value={pageSize}
            onChange={e => { setPageSize(Number(e.target.value)); resetPaging(); }}
            dir="ltr"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-mono text-warm-mono-md text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary"
          >
            {[10, 20, 30, 50].map(size => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>
      </section>

      {/* Content: loading skeleton -> error card -> empty state -> table */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل فواتير العملاء"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error-container bg-light-error-container/40 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/30"
        >
          <TriangleAlert className="h-8 w-8 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">خطأ في تحميل البيانات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(error, { fallback: 'تعذّر تحميل فواتير العملاء.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>حاول مرة أخرى</span>
          </button>
        </div>
      ) : (invoices ?? []).length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <ReceiptText className="h-5 w-5" aria-hidden="true" />
          </span>
          <h2 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">لا توجد فواتير عملاء مطابقة</h2>
          <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            جرّب تغيير عبارة البحث أو تصفية الحالة.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="mt-2 inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
            >
              إعادة تعيين التصفية
            </button>
          )}
        </div>
      ) : (
        <section
          aria-label="جدول فواتير العملاء"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-start" aria-label="جدول فواتير العملاء">
              <caption className="sr-only">جدول فواتير العملاء</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = header.column.id === 'actions';
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                          className={cn(
                            'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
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
                              {flexRender(header.column.columnDef.header, header.getContext())}
                            </button>
                          ) : (
                            flexRender(header.column.columnDef.header, header.getContext())
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    className="bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = cell.column.id === 'actions';
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-md align-middle',
                            metaClass,
                            sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest',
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
          <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
            <span>
              عرض <bdi dir="ltr" className="font-warm-mono font-semibold">{invoices?.length ?? 0}</bdi> فاتورة
            </span>
            <span>
              صفحة <bdi dir="ltr" className="font-warm-mono">{page + 1}</bdi>
              {listData?.hasMore ? ' (المزيد متاح)' : ''}
            </span>
          </footer>
        </section>
      )}

      <PaginationControls
        pageIndex={page}
        pageCount={listData?.hasMore ? page + 2 : page + 1}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(size) => { setPageSize(size); resetPaging(); }}
      />

      <FormDialog open={formOpen} onOpenChange={open => { setFormOpen(open); if (!open) { setEditingId(null); setFormError(null); } }} title={editingId ? 'تعديل فاتورة' : 'إضافة فاتورة عملاء'} onSave={handleSave} saveLabel="حفظ الفاتورة" isLoading={mutationLoading} error={formError} size="lg">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="العميل" options={customerOptions} value={form.watch('customerId')} onChange={e => form.setValue('customerId', e.target.value)} placeholder="اختر العميل" />
          <SelectField label="التوصيلة" options={deliveryOptions} value={form.watch('deliveryId')} onChange={e => handleDeliveryPick(e.target.value)} placeholder="اختياري — بدون توصيلة" />
          <TextField label="شروط الدفع" {...form.register('paymentTerms')} placeholder="Net 30" />
          <TextField label="تاريخ الفاتورة" type="date" {...form.register('invoiceDate')} />
          <TextField label="تاريخ الاستحقاق" type="date" {...form.register('dueDate')} />
          <TextField
            label="العملة"
            {...form.register('currency')}
            placeholder={baseCurrency ?? 'غير محددة'}
          />
          <TextField label="سعر الصرف" type="number" {...form.register('exchangeRate', registerNumber)} />
        </div>

        <div className="flex items-start gap-2 rounded-warm border border-light-info/30 bg-light-info-container/40 p-3 dark:border-dark-info/30 dark:bg-dark-info-container/25">
          <Info className="mt-0.5 h-[18px] w-[18px] shrink-0 text-light-info dark:text-dark-info" aria-hidden="true" />
          <p className="font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
            {watchedDeliveryId
              ? 'الفاتورة مربوطة بتوصيلة — تُنسخ البنود والضريبة من التوصيلة كما هي ولا يمكن تعديل الضريبة/الخصم هنا.'
              : 'بدون توصيلة — يمكن إدخال ضريبة/خصم لكل سطر، أو اختيار توصيلة مكتملة لنسخ بنودها وقفل نسب الضريبة والخصم.'}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-warm-label text-warm-label-lg text-light-on-surface dark:text-dark-on-surface">بنود الفاتورة</h3>
            <button
              type="button"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-warm border border-light-outline-variant px-3 font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
              onClick={() => form.setValue('lines', [...(form.getValues('lines') ?? []), { productId: '', productCode: '', productName: '', unit: 'unit', quantity: 1, unitPrice: 0, totalPrice: 0 }])}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              إضافة بند
            </button>
          </div>
          <div className="flex flex-col divide-y divide-light-outline-variant rounded-warm border border-light-outline-variant dark:divide-dark-outline-variant dark:border-dark-outline-variant">
          {(form.watch('lines') ?? []).map((line, idx) => (
            /* B25. The row was `flex gap-2 items-end` with no wrap: a `flex-1`
               product SelectField plus `w-20`/`w-24` qty/price/tax/discount
               fields and a total span ≈450px, inside a 240px dialog body at
               320px. Tax, discount and the delete control were simply off
               screen. The SelectField also has no `min-w-0`, so it could not
               shrink below its longest option label. Now: the picker takes a
               full line below `sm` and is allowed to shrink, the numeric
               fields sit in a 2/4-column grid, and the total + delete get their
               own line. */
            <div key={idx} className="flex flex-wrap items-end gap-2 p-2">
              {/* `flex-1` is `basis: 0%`, so the picker and the numeric block
                  could each be squeezed below the width of their own content.
                  Real bases make a cramped row WRAP instead, and the inputs now
                  fill their cell (`w-full`) instead of keeping a fixed `w-20`
                  that overflowed the neighbouring cell and drew borders on top
                  of the next field. */}
              <SelectField label="المنتج" options={productOptions} value={line.productId} onChange={e => handleLineProductPick(idx, e.target.value)} className="min-w-0 basis-full sm:basis-[13rem] sm:grow" />
              <div className={cn('grid w-full grid-cols-2 gap-2 sm:basis-[18rem] sm:grow', watchedDeliveryId ? 'sm:grid-cols-2' : 'sm:grid-cols-4')}>
                <TextField label="الكمية" type="number" value={line.quantity} onChange={e => { const arr = [...(form.getValues('lines') ?? [])]; const prev = arr[idx]!; const qty = parseFloat(e.target.value) || 0; arr[idx] = { productId: prev.productId, productCode: prev.productCode, productName: prev.productName, unit: prev.unit, quantity: qty, unitPrice: prev.unitPrice, totalPrice: qty * prev.unitPrice, taxAmount: prev.taxAmount, taxRate: prev.taxRate, discountAmount: prev.discountAmount, discountRate: prev.discountRate, description: prev.description }; form.setValue('lines', arr); }} className="w-full min-w-0" />
                <TextField label="السعر" type="number" value={line.unitPrice} onChange={e => { const arr = [...(form.getValues('lines') ?? [])]; const prev = arr[idx]!; const price = parseFloat(e.target.value) || 0; arr[idx] = { productId: prev.productId, productCode: prev.productCode, productName: prev.productName, unit: prev.unit, quantity: prev.quantity, unitPrice: price, totalPrice: prev.quantity * price, taxAmount: prev.taxAmount, taxRate: prev.taxRate, discountAmount: prev.discountAmount, discountRate: prev.discountRate, description: prev.description }; form.setValue('lines', arr); }} className="w-full min-w-0" />
                {!watchedDeliveryId && (
                  <>
                    <TextField label="الضريبة" type="number" value={line.taxAmount ?? 0} onChange={e => { const arr = [...(form.getValues('lines') ?? [])]; const prev = arr[idx]!; arr[idx] = { ...prev, taxAmount: parseFloat(e.target.value) || 0 }; form.setValue('lines', arr); }} className="w-full min-w-0" />
                    <TextField label="الخصم" type="number" value={line.discountAmount ?? 0} onChange={e => { const arr = [...(form.getValues('lines') ?? [])]; const prev = arr[idx]!; arr[idx] = { ...prev, discountAmount: parseFloat(e.target.value) || 0 }; form.setValue('lines', arr); }} className="w-full min-w-0" />
                  </>
                )}
              </div>
              {/* C10: `text-right` is a PHYSICAL utility — in this RTL app it
                  coincides with `text-start`, so the line total was left-aligned
                  while every other money cell in the module is `text-end`. A
                  hard `w-24` also broke the moment the figure grew. */}
              <div className="flex w-full items-center justify-between gap-2 sm:w-auto">
                <span className="min-w-[6rem] shrink-0 whitespace-nowrap text-end font-mono text-sm tabular-nums" title={`الصافي ${fmtCurrency(line.totalPrice)} — الخصم ${fmtCurrency(line.discountAmount ?? 0)} — الضريبة ${fmtCurrency(line.taxAmount ?? 0)}`}>
                  <bdi dir="ltr">{fmtCurrency(line.totalPrice)}</bdi>
                </span>
                <button type="button" aria-label="حذف البند" onClick={() => form.setValue('lines', (form.getValues('lines') ?? []).filter((_, i) => i !== idx))} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-warm text-light-error transition-colors hover:bg-light-error-container/30 dark:text-dark-error dark:hover:bg-dark-error-container/20">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
          </div>
        </div>

        <div className="grid items-start gap-4 md:grid-cols-2">
          <TextAreaField label="ملاحظات" {...form.register('notes')} />
          <div className="flex flex-col gap-1.5 rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex justify-between font-warm-body text-warm-body-md">
              <span>الصافي:</span>
              <span className="font-warm-mono" dir="ltr">{fmtCurrency(formNet)} {watchedCurrency}</span>
            </div>
            <div className="flex justify-between font-warm-body text-warm-body-md">
              <span>الخصم:</span>
              <span className="font-warm-mono" dir="ltr">{fmtCurrency(formDiscount)} {watchedCurrency}</span>
            </div>
            <div className="flex justify-between font-warm-body text-warm-body-md">
              <span>ضريبة القيمة المضافة:</span>
              <span className="font-warm-mono" dir="ltr">{fmtCurrency(formTax)} {watchedCurrency}</span>
            </div>
            <div className="flex justify-between border-t border-light-outline-variant pt-2 font-warm-headline text-warm-title-md dark:border-dark-outline-variant">
              <span>الإجمالي النهائي:</span>
              <span className="font-warm-mono text-light-primary dark:text-dark-primary" dir="ltr">{fmtCurrency(formTotal)} {watchedCurrency}</span>
            </div>
          </div>
        </div>
      </FormDialog>

      <ConfirmDialog open={!!cancelId} onOpenChange={() => setCancelId(null)} title="إلغاء الفاتورة" description={cancelDescription} confirmLabel="تأكيد الإلغاء" variant="destructive" onConfirm={handleConfirmCancel} isLoading={cancelMutation.isPending} />

      <DetailsDrawer open={!!detailsId} onOpenChange={() => setDetailsId(null)} title={detailsInv?.invoiceNumber ?? 'تفاصيل الفاتورة'} fields={detailsFields} />
      <DocPrintDialog
        open={!!printInv}
        onClose={() => setPrintId(null)}
        title="فاتورة ضريبية"
        docNumber={`رقم الفاتورة: ${printInv?.invoiceNumber ?? ''}`}
        reportCode="tax-invoice-print"
        fields={printFields}
        lines={printLines}
        totals={printTotals}
        notes={printInv?.notes}
      />
    </div>
  );
}
