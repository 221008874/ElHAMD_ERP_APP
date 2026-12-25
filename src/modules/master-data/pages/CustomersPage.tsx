import { useState, useMemo, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { deleteField } from 'firebase/firestore';
import { customerInvoiceService } from '../../../services/CustomerInvoiceService';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type PaginationState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useCustomerList, useCustomer, useCreateCustomer, useUpdateCustomer, useDeleteCustomer } from '../../../hooks/useCustomers';
import { customerFormSchema, type CustomerFormData } from '../../../schemas/customerSchema';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { BulkImportLink } from '../components/BulkImportLink';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { paymentTermsOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { isCodeTakenError, nextCode } from '../../../lib/codeGenerator';
import type { Customer } from '../../../types/firebase/customers';

import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The shared DataTable / TableToolbar / PaginationControls are cool-toned and
 * app-wide; the warm design applies only to the redesigned screens, so the warm
 * table, toolbar and pagination live here instead of restyling shared
 * infrastructure every other page depends on. The create/edit dialog, the
 * delete confirm and the details drawer keep the shared, behaviour-tested
 * primitives exactly as before.
 * ------------------------------------------------------------------------- */

/** Mirrors `DataTable`'s stall guard: a read that never resolves must surface. */
const LOADING_TIMEOUT_MS = 15_000;

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100] as const;

const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function SearchIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function CloseIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function RefreshIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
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

function CustomerIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function ChevronIcon({ direction, className = '' }: { direction: 'start' | 'end'; className?: string }) {
  return (
    <svg {...iconProps} className={cn('rtl:scale-x-[-1]', className)}>
      {direction === 'start' ? <polyline points="15 18 9 12 15 6" /> : <polyline points="9 18 15 12 9 6" />}
    </svg>
  );
}

/** Sorted-column marker (the state is also exposed via `aria-sort`). */
function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg {...iconProps} className="ms-1 h-3.5 w-3.5">
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

/** Pager button: warm outline, 40px square, disabled at the ends. */
function warmPagerButton(disabled: boolean): string {
  return cn(
    'inline-flex h-10 w-10 items-center justify-center rounded-warm border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
    disabled
      ? 'cursor-not-allowed border-light-outline-variant text-light-on-surface-variant opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant'
      : 'border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
  );
}

/**
 * Warm palette for the two customer states. Applied as a `className` override
 * on `StatusBadge`, which keeps the canonical Arabic label as the only thing
 * that carries the status meaning - colour is decoration on top of the text.
 */
const STATUS_PILL_CLASSES: Record<string, string> = {
  active:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  inactive:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

export default function CustomersPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const [pageSize, setPageSize] = useState(20);
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('customers:write');
  // `getCustomerExposure` reads customer_invoices / sales_orders / deliveries,
  // which `firestore.rules` gates on sales:read or accounting:read - NOT on
  // customers:read, the only permission this route requires. Ungated, the read
  // was denied and the drawer showed "loading" forever.
  const canReadExposure = hasPermission('sales:read') || hasPermission('accounting:read');
  const fmtCurrency = useFormatCurrency();

  const { data: listData, isLoading, isFetching, error, refetch } = useCustomerList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsCustomer } = useCustomer(detailsId);
  const { data: exposure, error: exposureError } = useQuery({
    queryKey: ['customerExposure', detailsId],
    queryFn: () => customerInvoiceService.getCustomerExposure(detailsId!),
    enabled: !!detailsId && canReadExposure,
    staleTime: 30_000,
  });

  // Display-only: the record pending deletion + its open exposure (same
  // getCustomerExposure read already used for the details drawer).
  const deleteCustomer = (listData?.data ?? []).find((c) => c.id === deleteId) ?? null;
  const { data: deleteExposure } = useQuery({
    queryKey: ['customerExposure', deleteId],
    queryFn: () => customerInvoiceService.getCustomerExposure(deleteId!),
    enabled: !!deleteId && canReadExposure,
    staleTime: 30_000,
  });
  const deleteDescription = deleteCustomer
    ? deleteExposure && deleteExposure.total > 0
      ? `سيتم حذف العميل "${deleteCustomer.name}" (${deleteCustomer.code}). عليه رصيد مفتوح ${fmtCurrency(deleteExposure.total)} (ذمم ${fmtCurrency(deleteExposure.arOpen)} + طلبات ${fmtCurrency(deleteExposure.ordersOpen)}) — سيبقى هذا الرصيد بلا طرف بعد الحذف. يمكن استعادته لاحقاً.`
      : `سيتم حذف العميل "${deleteCustomer.name}" (${deleteCustomer.code}).${deleteExposure ? ' لا يوجد عليه رصيد مفتوح حالياً.' : ' جارٍ التحقق من الرصيد المفتوح…'} يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا العميل. يمكن استعادته لاحقاً.';

  const createMutation = useCreateCustomer();
  const updateMutation = useUpdateCustomer();
  const deleteMutation = useDeleteCustomer();

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handlePaginationChange = useCallback((updater: Updater<PaginationState>) => {
    const previous = { pageIndex: page, pageSize };
    const next = typeof updater === 'function' ? updater(previous) : updater;
    if (next.pageSize !== previous.pageSize) {
      setPageSize(next.pageSize);
      setPage(0);
      setPageCursors({});
      return;
    }
    if (next.pageIndex > previous.pageIndex && listData?.lastCursor) {
      setPageCursors((current) => ({ ...current, [previous.pageIndex]: listData.lastCursor }));
    }
    setPage(next.pageIndex);
  }, [listData?.lastCursor, page, pageSize]);

  const form = useForm<CustomerFormData>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: {
      code: '', name: '', contactPerson: '', email: '', phone: '', mobile: '',
      address: { line1: '', city: '', country: '' },
      taxId: '', creditLimit: undefined, paymentTerms: '', notes: '',
    },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    const autoCode = nextCode((listData?.data ?? []).map((c) => c.code), { prefix: 'CUS' });
    form.reset({
      code: autoCode, name: '', contactPerson: '', email: '', phone: '', mobile: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      taxId: '', creditLimit: undefined, paymentTerms: '', notes: '',
    });
    setFormOpen(true);
  }, [form, listData]);

  const openEdit = useCallback((cust: Customer) => {
    setEditingId(cust.id);
    form.reset({
      code: cust.code,
      name: cust.name,
      contactPerson: cust.contactPerson,
      email: cust.email ?? '',
      phone: cust.phone,
      mobile: cust.mobile ?? '',
      address: {
        line1: cust.address.line1,
        line2: cust.address.line2 ?? '',
        city: cust.address.city,
        state: cust.address.state ?? '',
        postalCode: cust.address.postalCode ?? '',
        country: cust.address.country,
      },
      taxId: cust.taxId ?? '',
      creditLimit: cust.creditLimit,
      paymentTerms: cust.paymentTerms ?? '',
      notes: cust.notes ?? '',
    });
    setFormOpen(true);
  }, [form]);

  const { toast } = useToast();

  const [searchParams, setSearchParams] = useSearchParams();

  /**
   * Closes the form and consumes the `?create=1` deep link on the way out
   * (the same contract `PageTemplate` provided).
   */
  const clearCreateParam = useCallback(() => {
    setSearchParams(
      (prev) => {
        if (!prev.has('create')) return prev;
        const cleaned = new URLSearchParams(prev);
        cleaned.delete('create');
        return cleaned;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const handleFormOpenChange = useCallback((open: boolean) => {
    if (!open) clearCreateParam();
    setFormOpen(open);
  }, [clearCreateParam]);

  const createRequested = searchParams.get('create') === '1';

  // Deep link (quick-create FAB, dashboard): ?create=1 opens the same create
  // dialog as the page's own create button, then the param is consumed.
  useEffect(() => {
    if (createRequested && canWrite && !formOpen) {
      openCreate();
      setFormOpen(true);
      clearCreateParam();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequested, canWrite]);

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    if (editingId) {
      try {
        // An emptied credit limit must DELETE the stored value; `undefined`
        // never reaches Firestore (ignoreUndefinedProperties).
        const payload = {
          ...values,
          ...(values.creditLimit === undefined ? { creditLimit: deleteField() } : {}),
        } as unknown as Record<string, unknown>;
        await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حفظ العميل.' }) });
        return;
      }
    } else {
      try {
        await createMutation.mutateAsync({ values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
      } catch (e) {
        if (isCodeTakenError(e)) {
          form.setError('code', { message: toUserMessage(e, { fallback: 'الكود مستخدم بالفعل.' }) });
          return;
        }
        toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حفظ العميل.' }) });
        return;
      }
    }
    setFormOpen(false);
    setEditingId(null);
  }, [form, editingId, user, createMutation, updateMutation, toast]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      setDeleteId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حذف العميل.' }) });
    }
  }, [deleteId, user, deleteMutation, toast]);

  const columns = useMemo<ColumnDef<Customer>[]>(() => [
    {
      accessorKey: 'code',
      header: 'الكود',
      enableSorting: true,
      cell: ({ row }) => (
        <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-md font-semibold text-light-primary dark:text-dark-primary">
          {row.original.code}
        </bdi>
      ),
    },
    {
      accessorKey: 'name',
      header: 'الاسم',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="font-semibold" title={row.original.name}>{row.original.name}</span>
      ),
    },
    { accessorKey: 'contactPerson', header: 'جهة الاتصال', meta: { className: 'hidden md:table-cell' } as unknown as Record<string, unknown> },
    // E6: this page did not hide the email at all while the structurally
    // identical `SuppliersPage` did — two master-data lists over the same data
    // behaving differently at 320–1023px, one of them necessarily wrong.
    // Converged on the SuppliersPage ladder (identity + name + status + actions
    // always visible; email at `xl`, phone/credit/terms at `lg`).
    {
      accessorKey: 'email',
      header: 'البريد الإلكتروني',
      meta: { className: 'hidden xl:table-cell' } as unknown as Record<string, unknown>,
      // C13: Latin identifier in an RTL cell — `dir="ltr"` + BLOCK `truncate`
      // + `max-w` + `title`. `truncate` on an inline span inside an auto-layout
      // cell never engages, so the cell grew instead of ellipsising.
      cell: (info) => {
        const email = (info.getValue() as string | undefined) ?? '';
        if (!email) return '—';
        return <span dir="ltr" title={email} className="block max-w-[160px] truncate">{email}</span>;
      },
    },
    {
      accessorKey: 'phone',
      header: 'الهاتف',
      meta: { className: 'hidden lg:table-cell' } as unknown as Record<string, unknown>,
      cell: (info) => {
        const phone = (info.getValue() as string | undefined) ?? '';
        if (!phone) return '—';
        return <span dir="ltr" title={phone} className="block max-w-[140px] truncate">{phone}</span>;
      },
    },
    {
      id: 'creditLimit',
      header: 'حد الائتمان',
      // D21: money column — `text-end tabular-nums whitespace-nowrap`.
      meta: { className: 'hidden lg:table-cell text-end tabular-nums whitespace-nowrap' } as unknown as Record<string, unknown>,
      cell: ({ row }) => (
        row.original.creditLimit != null
          ? <bdi dir="ltr" className="block whitespace-nowrap text-end font-warm-mono tabular-nums">{fmtCurrency(row.original.creditLimit)}</bdi>
          : '-'
      ),
    },
    {
      id: 'paymentTerms',
      header: 'شروط الدفع',
      meta: { className: 'hidden lg:table-cell' } as unknown as Record<string, unknown>,
      cell: ({ row }) => row.original.paymentTerms ?? '-',
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.isActive ? 'active' : 'inactive'}
          className={STATUS_PILL_CLASSES[row.original.isActive ? 'active' : 'inactive']}
        />
      ),
    },
    {
      id: 'actions',
      header: 'إجراءات',
      // E3: three inline `h-8` text buttons ≈150px of permanent actions column
      // in a non-wrapping row → the shared, portalled `ActionsMenu`.
      cell: ({ row }) => {
        const customer = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(customer.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(customer) });
          items.push({ label: 'حذف', onClick: () => setDeleteId(customer.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit, fmtCurrency]);

  const displayPageCount = Math.max(page + 1, ...Object.keys(pageCursors).map((key) => Number(key) + 2));
  const pageCount = Math.max(displayPageCount, listData?.hasMore ? page + 2 : page + 1);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting, pagination: { pageIndex: page, pageSize } },
    onSortingChange: setSorting,
    onPaginationChange: handlePaginationChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount,
    manualPagination: true,
    autoResetPageIndex: false,
  });

  const rows = table.getRowModel().rows;

  // A read that never settles (offline against an empty cache) stays `pending`
  // forever, so the error branch would be unreachable. Same guard DataTable
  // applied: after LOADING_TIMEOUT_MS the stall is reported as an error.
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
      setStalled(false);
    };
  }, [isLoading]);

  const effectiveError = error
    ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  const formatAddress = (a: { line1: string; city: string; country: string }) => `${a.line1}, ${a.city}, ${a.country}`;

  const detailsFields: DetailField[] = detailsCustomer ? [
    { label: 'الكود', value: detailsCustomer.code },
    { label: 'الاسم', value: detailsCustomer.name },
    { label: 'جهة الاتصال', value: detailsCustomer.contactPerson },
    { label: 'البريد الإلكتروني', value: detailsCustomer.email ?? '-' },
    { label: 'الهاتف', value: detailsCustomer.phone },
    { label: 'العنوان', value: formatAddress(detailsCustomer.address) },
    { label: 'الرقم الضريبي', value: detailsCustomer.taxId ?? '-' },
    { label: 'حد الائتمان', value: detailsCustomer.creditLimit ? fmtCurrency(detailsCustomer.creditLimit) : '-' },
    {
      label: 'التعرض الائتماني',
      value: exposure
        ? `${fmtCurrency(exposure.total)} (ذمم ${fmtCurrency(exposure.arOpen)} + طلبات ${fmtCurrency(exposure.ordersOpen)})${exposure.limit != null && exposure.total > exposure.limit ? ' — متجاوز للحد!' : ''}`
        : !canReadExposure
          ? 'غير متاح — يتطلب صلاحية قراءة المبيعات أو المحاسبة'
          : exposureError
            ? 'تعذّر تحميل التعرض الائتماني'
            : 'جارٍ تحميل التعرض الائتماني…',
    },
    { label: 'شروط الدفع', value: detailsCustomer.paymentTerms ?? '-' },
    { label: 'ملاحظات', value: detailsCustomer.notes ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsCustomer.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  const rangeFrom = rows.length === 0 ? 0 : page * pageSize + 1;
  const rangeTo = page * pageSize + rows.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            العملاء
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة حسابات العملاء، حدود الائتمان، شروط الدفع، ومراقبة الرصيد المكشوف
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <BulkImportLink targetId="customers" />
            <button
              type="button"
              onClick={() => { openCreate(); handleFormOpenChange(true); }}
              className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              <span>إضافة عميل</span>
            </button>
          </div>
        )}
      </header>

      {/* Search toolbar */}
      <section
        aria-label="البحث والتصفية"
        className="grid grid-cols-1 items-end gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md md:grid-cols-12 dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex flex-col gap-1 md:col-span-8">
          <label htmlFor="customers-search" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بحث
          </label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute start-gutter-md top-1/2 h-[20px] w-[20px] -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <input
              id="customers-search"
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث باسم العميل..."
              className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-gutter-md ps-10 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearch('')}
                aria-label="مسح البحث"
                className="absolute end-gutter-xs top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="customers-page-size" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            صفوف لكل صفحة
          </label>
          <select
            id="customers-page-size"
            value={pageSize}
            onChange={(e) => table.setPageSize(Number(e.target.value))}
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-mono text-warm-mono-md text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface"
            dir="ltr"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>
        <div className="md:col-span-2">
          <button
            type="button"
            onClick={() => { void refetch(); }}
            aria-label="تحديث القائمة"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            <RefreshIcon className={cn('h-4 w-4', isLoading && 'animate-spin')} />
            <span>تحديث</span>
          </button>
        </div>
      </section>

      {/* Error card */}
      {effectiveError ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-between gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/30 p-gutter-xl text-center sm:flex-row sm:text-start dark:border-dark-error dark:bg-dark-error-container/30"
        >
          <div className="flex flex-col items-center gap-gutter-md sm:flex-row">
            <AlertIcon className="h-8 w-8 shrink-0 text-light-error dark:text-dark-error" />
            <div>
              <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
                تعذّر تحميل قائمة العملاء
              </h2>
              <p className="mt-1 font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {toUserMessage(effectiveError, { fallback: 'حدث خطأ مؤقت أثناء الاتصال بخادم البيانات الأساسية. يرجى المحاولة مرة أخرى.' })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { void refetch(); }}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : (
        <section
          aria-label="جدول العملاء"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-start" aria-label="جدول البيانات">
              <caption className="sr-only">جدول البيانات</caption>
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
                              {headerContent}
                            </button>
                          ) : headerContent}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {isLoading && !stalled ? (
                  Array.from({ length: 5 }).map((_, rowIndex) => (
                    <tr key={`skeleton-${rowIndex}`} className="animate-pulse">
                      {table.getVisibleLeafColumns().map((column) => {
                        const metaClass = (column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                        return (
                          <td key={column.id} className={cn('px-gutter-md py-gutter-md', metaClass)}>
                            <div className="h-4 w-full max-w-[140px] rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                          </td>
                        );
                      })}
                    </tr>
                  ))
                ) : (
                  rows.map((row) => (
                    <tr
                      key={row.id}
                      className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                    >
                      {row.getVisibleCells().map((cell) => {
                        const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                        const sticky = cell.column.id === 'actions';
                        return (
                          <td
                            key={cell.id}
                            className={cn(
                              'px-gutter-md py-gutter-md align-middle font-warm-body text-warm-body-md',
                              metaClass,
                              sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                            )}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Empty state */}
          {!isLoading && rows.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-gutter-sm p-section text-center">
              <CustomerIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <h2 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                لا يوجد عملاء مطابقون
              </h2>
              <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لم يتم العثور على عملاء يطابقون عبارة البحث الحالية.
              </p>
              {search && (
                <button
                  type="button"
                  onClick={() => handleSearch('')}
                  className="mt-2 inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
                >
                  مسح البحث
                </button>
              )}
            </div>
          )}

          {/* Pagination footer */}
          <nav
            aria-label="التنقل بين الصفحات"
            className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container"
          >
            <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              عرض{' '}
              <bdi dir="ltr" className="font-warm-mono font-semibold">
                {rows.length === 0 ? '0' : `${rangeFrom}–${rangeTo}`}
              </bdi>{' '}
              عميل
            </span>

            <div className="flex flex-wrap items-center justify-center gap-1">
              <span role="status" className="px-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                الصفحة <strong className="text-light-on-surface dark:text-dark-on-surface">{page + 1}</strong> من{' '}
                <strong className="text-light-on-surface dark:text-dark-on-surface">{displayPageCount}</strong> صفحات محملة
              </span>
              <button
                type="button"
                onClick={() => table.setPageIndex(0)}
                disabled={page === 0}
                aria-label="الصفحة الأولى"
                className={warmPagerButton(page === 0)}
              >
                <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
              </button>
              <button
                type="button"
                onClick={() => table.setPageIndex(page - 1)}
                disabled={page === 0}
                aria-label="الصفحة السابقة"
                className={warmPagerButton(page === 0)}
              >
                <ChevronIcon direction="start" />
              </button>
              <button
                type="button"
                onClick={() => table.setPageIndex(page + 1)}
                disabled={!listData?.hasMore || isFetching}
                aria-label="الصفحة التالية"
                className={warmPagerButton(!listData?.hasMore || isFetching)}
              >
                <ChevronIcon direction="end" />
              </button>
              <button
                type="button"
                onClick={() => table.setPageIndex(displayPageCount - 1)}
                disabled={page >= displayPageCount - 1}
                aria-label="آخر صفحة محملة"
                className={warmPagerButton(page >= displayPageCount - 1)}
              >
                <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="13 17 18 12 13 7" /><polyline points="6 17 11 12 6 7" /></svg>
              </button>
            </div>
          </nav>
        </section>
      )}

      {/* Create / edit dialog */}
      <FormDialog
        open={formOpen}
        onOpenChange={handleFormOpenChange}
        title={editingId ? 'تعديل عميل' : 'إضافة عميل'}
        onSave={handleSave}
        isLoading={mutationLoading}
        size="lg"
      >
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="الكود" error={form.formState.errors.code?.message} {...form.register('code')} title="يُنشأ تلقائياً، ويمكنك تعديله" />
            <TextField label="الهاتف" error={form.formState.errors.phone?.message} {...form.register('phone')} />
            <TextField label="الجوال" error={form.formState.errors.mobile?.message} {...form.register('mobile')} />
          </div>
          <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="جهة الاتصال" error={form.formState.errors.contactPerson?.message} {...form.register('contactPerson')} />
            <TextField label="البريد الإلكتروني" error={form.formState.errors.email?.message} {...form.register('email')} />
          </div>
          <fieldset className="space-y-4 rounded-warm border p-4">
            <legend className="text-sm font-medium">العنوان</legend>
            <TextField label="العنوان سطر 1" error={form.formState.errors.address?.line1?.message} {...form.register('address.line1')} />
            <TextField label="العنوان سطر 2" {...form.register('address.line2')} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField label="المدينة" error={form.formState.errors.address?.city?.message} {...form.register('address.city')} />
              <TextField label="المنطقة" {...form.register('address.state')} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField label="الرمز البريدي" {...form.register('address.postalCode')} />
              <TextField label="الدولة" error={form.formState.errors.address?.country?.message} {...form.register('address.country')} />
            </div>
          </fieldset>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="الرقم الضريبي" {...form.register('taxId')} />
            <SelectField label="شروط الدفع" options={(() => {
              const cur = String(form.watch('paymentTerms') ?? '');
              const opts = [...paymentTermsOptions];
              if (cur && !opts.some((o) => o.value === cur)) opts.push({ value: cur, label: cur });
              return opts;
            })()} {...form.register('paymentTerms')} />
          </div>
          <TextField label="حد الائتمان" type="number" error={form.formState.errors.creditLimit?.message} {...form.register('creditLimit', registerNumber)} />
          <TextAreaField label="ملاحظات" {...form.register('notes')} />
        </>
      </FormDialog>

      {/* Delete confirm (shows open exposure) */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف العميل"
        description={deleteDescription}
        confirmLabel="حذف"
        variant="destructive"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      {/* Details drawer (credit exposure + over-limit warning) */}
      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsCustomer?.name ?? 'تفاصيل العميل'}
        fields={detailsFields}
      />
    </div>
  );
}
