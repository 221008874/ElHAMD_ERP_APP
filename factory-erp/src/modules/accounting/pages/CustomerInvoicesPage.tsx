import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { customerInvoiceService } from '../../../services/CustomerInvoiceService';
import { useToast } from '../../../components/feedback/toast/Toast';
import {
  useCustomerInvoices,
  useCreateCustomerInvoice,
  usePostCustomerInvoice,
  useCancelCustomerInvoice,
  useCustomers,
} from '../hooks/useCustomerInvoices';
import { useProductList } from '../../../hooks/useProducts';
import { useBaseCurrency } from '../../../hooks/useBaseCurrency';
import { useSalesDeliveries } from '../../../modules/sales/hooks/useSales';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { DocPrintDialog, type DocLine } from '../../../components/feedback/DocPrintDialog';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { registerNumber, toInputDate } from '../../../lib/formNumber';
import { customerOption, productOption, deliveryOption } from '../../../lib/selectLabels';
// C15: one numeral system for the whole module. Every bare
// `n.toLocaleString()` in this file rendered LATIN digits while the reports and
// the detail drawer rendered Arabic-Indic, so the same 1,150 read two different
// ways depending on the screen it appeared on.
import { fmtCurrency, toDateSafe } from '../../../lib/arLocale';
import type { CustomerInvoiceStatus, CustomerInvoiceLine, CustomerInvoice } from '../../../types/firebase/customer_invoices';
import { DocumentChain } from '../../../components/documents/DocumentChain';
import { toUserMessage } from '../../../lib/errorMessages';

const customerInvoiceColumnHelper = createColumnHelper<CustomerInvoice>();

/**
 * Row-level post button with WI-2 pre-checks. Server-side customer posting
 * only flips status (reusing the delivery JE), and its meaningful gate is
 * the credit limit — checked here via the same assertion the server runs.
 */
function PostCustomerInvoiceButton({ inv }: { inv: CustomerInvoice }) {
  const postMutation = usePostCustomerInvoice();
  const { toast } = useToast();
  const credit = useQuery({
    queryKey: ['credit-gate', inv.customerId, inv.balance],
    queryFn: () => customerInvoiceService.assertWithinCreditLimit(inv.customerId, inv.balance),
    staleTime: 60 * 1000,
  });
  const blocked = credit.isError;
  // The gate throws English ("Credit limit exceeded for customer: exposure …")
  // and a failed gate QUERY can be a raw Firestore 403; both went verbatim into
  // the button tooltip. Route both through the Arabic renderer — the specific
  // credit-limit wording is mapped in errorMessages.ts BUSINESS_RULES.
  const message = credit.error
    ? toUserMessage(credit.error, { fallback: 'تعذّر التحقق من حد الائتمان لهذا العميل.' })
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
      onClick={handlePost}
      disabled={postMutation.isPending || credit.isPending || blocked}
      title={message}
      className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-green-600 hover:bg-green-50 disabled:pointer-events-none disabled:opacity-50"
    >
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
    productId: z.string(),
    productCode: z.string(),
    productName: z.string(),
    unit: z.string(),
    quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }),
    unitPrice: z.number({ message: 'الرجاء إدخال سعر وحدة صحيح' }),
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
    const rows = productList?.data ?? [];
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
        await createMutation.mutateAsync({ id: editingId, data: payload });
      } else {
        await createMutation.mutateAsync(payload);
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل حفظ الفاتورة' }));
    }
  }, [form, editingId, createMutation]);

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
      cell: (info) => <span dir="ltr" className="block max-w-[140px] truncate font-mono text-xs text-muted-foreground" title={info.getValue()}>{info.getValue()}</span>,
    }),
    customerInvoiceColumnHelper.accessor('customerName', {
      header: 'العميل',
      meta: { className: 'max-w-[200px]' },
      cell: (info) => <span className="min-w-0 truncate" title={info.getValue()}>{info.getValue()}</span>,
    }),
    customerInvoiceColumnHelper.accessor('total', {
      header: 'المبلغ',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const inv = info.row.original;
        return <span className="font-mono tabular-nums whitespace-nowrap"><bdi dir="ltr">{fmtCurrency(info.getValue())} {inv.currency}</bdi></span>;
      },
    }),
    customerInvoiceColumnHelper.accessor('balance', {
      header: 'المتبقي',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const inv = info.row.original;
        return <span className="font-mono tabular-nums whitespace-nowrap" title={`المدفوع ${fmtCurrency(inv.paidAmount)}`}><bdi dir="ltr">{fmtCurrency(info.getValue())} {inv.currency}</bdi></span>;
      },
    }),
    // E2: nine columns cannot fit 272px, and this table now scrolls (the
    // shared DataTable pins the actions column, so hiding a SECONDARY column is
    // safe — the actions stay reachable). Dates return at `md`, the
    // delivery/sales-order pair at `lg`.
    customerInvoiceColumnHelper.accessor((inv) => toDateSafe(inv.invoiceDate)?.getTime() ?? 0, {
      id: 'invoiceDate',
      header: 'التاريخ',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => <bdi dir="ltr">{formatDate(info.row.original.invoiceDate)}</bdi>,
    }),
    customerInvoiceColumnHelper.accessor((inv) => toDateSafe(inv.dueDate)?.getTime() ?? 0, {
      id: 'dueDate',
      header: 'الاستحقاق',
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
      cell: (info) => <bdi dir="ltr">{formatDate(info.row.original.dueDate)}</bdi>,
    }),
    customerInvoiceColumnHelper.display({
      id: 'delivery',
      header: 'التوصيلة / أمر البيع',
      meta: { className: 'hidden lg:table-cell max-w-[180px]' },
      cell: (info) => {
        const inv = info.row.original;
        return (
          <span className="text-xs text-muted-foreground" title={`التوصيلة: ${inv.deliveryNumber ?? '-'} — أمر البيع: ${inv.salesOrderNumber ?? '-'}`}>
            <span className="block truncate">توصيلة: <bdi dir="ltr">{inv.deliveryNumber ?? '-'}</bdi></span>
            <span className="block truncate">بيع: <bdi dir="ltr">{inv.salesOrderNumber ?? '-'}</bdi></span>
          </span>
        );
      },
    }),
    customerInvoiceColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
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
            <button onClick={() => setDetailsId(inv.id)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">عرض</button>
            <button onClick={() => setPrintId(inv.id)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">طباعة</button>
            {inv.status === 'draft' && (
              <>
                {canWrite && (
                  <>
                    <button onClick={() => openEdit(inv)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">تعديل</button>
                    <button onClick={() => setCancelId(inv.id)} disabled={cancelMutation.isPending} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-destructive hover:bg-destructive/10">إلغاء</button>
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
  const detailsFields: DetailField[] = detailsInv ? [
    { label: 'رقم الفاتورة', value: detailsInv.invoiceNumber },
    { label: 'العميل', value: detailsInv.customerName },
    { label: 'تاريخ الفاتورة', value: formatDate(detailsInv.invoiceDate) },
    { label: 'تاريخ الاستحقاق', value: formatDate(detailsInv.dueDate) },
    { label: 'العملة', value: detailsInv.currency },
    { label: 'الصافي قبل الخصم والضريبة', value: `${fmtCurrency(detailsInv.subtotal)} ${detailsInv.currency}` },
    { label: 'الخصم', value: `${fmtCurrency(detailsInv.discountTotal)} ${detailsInv.currency}` },
    { label: 'الضريبة', value: `${fmtCurrency(detailsInv.taxTotal)} ${detailsInv.currency}` },
    { label: 'الإجمالي', value: `${fmtCurrency(detailsInv.total)} ${detailsInv.currency}` },
    { label: 'المدفوع', value: `${fmtCurrency(detailsInv.paidAmount)} ${detailsInv.currency}` },
    { label: 'المتبقي', value: `${fmtCurrency(detailsInv.balance)} ${detailsInv.currency}` },
    { label: 'الحالة', value: <StatusBadge status={detailsInv.status} /> },
    ...(detailsInv.postedEntryId ? [{ label: 'قيد اليومية', value: <Link to={`/accounting/journal-entries/${detailsInv.postedEntryId}`} className="inline-flex items-center gap-1 text-primary hover:underline">عرض القيد<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline-block rtl:scale-x-[-1]"><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg></Link> }] : []),
    { label: 'رقم التوصيلة', value: detailsInv.deliveryNumber ?? '-' },
    { label: 'رقم أمر البيع', value: detailsInv.salesOrderNumber ?? '-' },
    { label: 'الأصناف', value: detailsInv.lines.map(l => `${l.productName} ×${l.quantity} بسعر ${fmtCurrency(l.unitPrice)} = ${fmtCurrency(l.totalPrice)}${(l.discountAmount ?? 0) > 0 ? ` (خصم ${fmtCurrency(l.discountAmount ?? 0)})` : ''}${(l.taxAmount ?? 0) > 0 ? ` (ضريبة ${fmtCurrency(l.taxAmount ?? 0)})` : ''}`).join('؛ ') || '-' },
     { label: 'ملاحظات', value: detailsInv.notes ?? '-' },
     { label: 'سلسلة المستندات', value: <DocumentChain documentId={detailsInv.id} documentType="customer_invoice" /> },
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

  const mutationLoading = createMutation.isPending || postMutation.isPending || cancelMutation.isPending;

  return (
    <EntityPageLayout
      title="فواتير العملاء"
      description="إدارة فواتير العملاء — الإنشاء والترحيل والتوزيع"
      actions={
        <>
          {canWrite && (
            <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
              إضافة فاتورة
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <input value={search} onChange={e => { setSearch(e.target.value); resetPaging(); }} placeholder="بحث برقم الفاتورة أو اسم العميل..." className="h-9 w-full rounded-md border bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:w-64" />
        <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value as CustomerInvoiceStatus); resetPaging(); }} className="h-9 rounded-md border bg-background px-3 py-2 text-sm">
          <option value="">جميع الحالات</option>
          <option value="draft">مسودة</option>
          <option value="posted">مرحل</option>
          <option value="partially_paid">مدفوع جزئياً</option>
          <option value="paid">مدفوع</option>
          <option value="cancelled">ملغي</option>
        </select>
      </div>

      <DataTable
        table={table}
        isLoading={isLoading}
        error={error instanceof Error ? error : null}
        onRefresh={() => refetch()}
        ariaLabel="جدول فواتير العملاء"
        emptyMessage="لا توجد فواتير عملاء"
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

      <FormDialog open={formOpen} onOpenChange={open => { setFormOpen(open); if (!open) { setEditingId(null); setFormError(null); } }} title={editingId ? 'تعديل فاتورة' : 'إضافة فاتورة عملاء'} onSave={handleSave} isLoading={mutationLoading} error={formError} size="lg">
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
        <div className="space-y-2">
          <label className="text-sm font-medium">الأصناف</label>
          {watchedDeliveryId ? (
            <p className="text-xs text-muted-foreground">الفاتورة مربوطة بتوصيلة — تُنسخ البنود والضريبة من التوصيلة كما هي ولا يمكن تعديل الضريبة/الخصم هنا.</p>
          ) : (
            <p className="text-xs text-muted-foreground">بدون توصيلة — يمكن إدخال ضريبة/خصم لكل سطر.</p>
          )}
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
            <div key={idx} className="flex flex-wrap items-end gap-2 rounded border p-2">
              <SelectField label="المنتج" options={productOptions} value={line.productId} onChange={e => handleLineProductPick(idx, e.target.value)} className="min-w-0 basis-full sm:basis-auto sm:flex-1" />
              <div className="grid w-full grid-cols-2 gap-2 sm:flex-1 sm:grid-cols-4">
                <TextField label="الكمية" type="number" value={line.quantity} onChange={e => { const arr = [...(form.getValues('lines') ?? [])]; const prev = arr[idx]!; const qty = parseFloat(e.target.value) || 0; arr[idx] = { productId: prev.productId, productCode: prev.productCode, productName: prev.productName, unit: prev.unit, quantity: qty, unitPrice: prev.unitPrice, totalPrice: qty * prev.unitPrice, taxAmount: prev.taxAmount, taxRate: prev.taxRate, discountAmount: prev.discountAmount, discountRate: prev.discountRate, description: prev.description }; form.setValue('lines', arr); }} className="w-full sm:w-20" />
                <TextField label="السعر" type="number" value={line.unitPrice} onChange={e => { const arr = [...(form.getValues('lines') ?? [])]; const prev = arr[idx]!; const price = parseFloat(e.target.value) || 0; arr[idx] = { productId: prev.productId, productCode: prev.productCode, productName: prev.productName, unit: prev.unit, quantity: prev.quantity, unitPrice: price, totalPrice: prev.quantity * price, taxAmount: prev.taxAmount, taxRate: prev.taxRate, discountAmount: prev.discountAmount, discountRate: prev.discountRate, description: prev.description }; form.setValue('lines', arr); }} className="w-full sm:w-24" />
                {!watchedDeliveryId && (
                  <>
                    <TextField label="الضريبة" type="number" value={line.taxAmount ?? 0} onChange={e => { const arr = [...(form.getValues('lines') ?? [])]; const prev = arr[idx]!; arr[idx] = { ...prev, taxAmount: parseFloat(e.target.value) || 0 }; form.setValue('lines', arr); }} className="w-full sm:w-20" />
                    <TextField label="الخصم" type="number" value={line.discountAmount ?? 0} onChange={e => { const arr = [...(form.getValues('lines') ?? [])]; const prev = arr[idx]!; arr[idx] = { ...prev, discountAmount: parseFloat(e.target.value) || 0 }; form.setValue('lines', arr); }} className="w-full sm:w-20" />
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
                <button type="button" onClick={() => form.setValue('lines', (form.getValues('lines') ?? []).filter((_, i) => i !== idx))} className="shrink-0 text-xs text-destructive hover:text-destructive/80">حذف</button>
              </div>
            </div>
          ))}
          <button type="button" className="text-sm text-primary hover:underline" onClick={() => form.setValue('lines', [...(form.getValues('lines') ?? []), { productId: '', productCode: '', productName: '', unit: 'unit', quantity: 1, unitPrice: 0, totalPrice: 0 }])}>+ إضافة صنف</button>
        </div>
        <TextAreaField label="ملاحظات" {...form.register('notes')} />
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
    </EntityPageLayout>
  );
}
