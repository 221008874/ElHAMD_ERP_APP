import { useState, useMemo, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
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
import { useSupplierList, useSupplier, useCreateSupplier, useUpdateSupplier, useDeleteSupplier } from '../../../hooks/useSuppliers';
import { supplierFormSchema, type SupplierFormData } from '../../../schemas/supplierSchema';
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
import { isCodeTakenError, nextCode } from '../../../lib/codeGenerator';
import { registerNumber } from '../../../lib/formNumber';
import {
  canonicalSupplierPaymentTerms,
  supplierPaymentTermsForForm,
  supplierPaymentTermsLabel,
  type Supplier,
} from '../../../types/firebase/suppliers';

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

function SupplierIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M3 21h18" />
      <path d="M5 21V7l7-4 7 4v14" />
      <path d="M9 9h1" />
      <path d="M14 9h1" />
      <path d="M9 13h1" />
      <path d="M14 13h1" />
      <path d="M10 21v-4h4v4" />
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
 * Warm palette for the two supplier states. Applied as a `className` override
 * on `StatusBadge`, which keeps the canonical Arabic label as the only thing
 * that carries the status meaning - colour is decoration on top of the text.
 */
const STATUS_PILL_CLASSES: Record<string, string> = {
  active:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  inactive:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

const supplierPaymentTermTypeOptions = [
  { value: 'cash', label: 'نقدي' },
  { value: 'net', label: 'صافي' },
  { value: 'custom', label: 'أخرى' },
];

export default function SuppliersPage() {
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
  const canWrite = hasPermission('suppliers:write');

  const { data: listData, isLoading, isFetching, error, refetch } = useSupplierList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsSupplier } = useSupplier(detailsId);

  const createMutation = useCreateSupplier();
  const updateMutation = useUpdateSupplier();
  const deleteMutation = useDeleteSupplier();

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

  const form = useForm<SupplierFormData>({
    resolver: zodResolver(supplierFormSchema),
    defaultValues: {
      code: '', name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', city: '', country: '' },
      taxId: '', paymentTerms: { type: '', days: 0 }, notes: '',
    },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    const autoCode = nextCode((listData?.data ?? []).map((s) => s.code), { prefix: 'SUP' });
    form.reset({
      code: autoCode, name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      taxId: '', paymentTerms: { type: '', days: 0 }, notes: '',
    });
    setFormOpen(true);
  }, [form, listData]);

  const openEdit = useCallback((sup: Supplier) => {
    setEditingId(sup.id);
    form.reset({
      code: sup.code,
      name: sup.name,
      contactPerson: sup.contactPerson,
      email: sup.email ?? '',
      phone: sup.phone,
      address: {
        line1: sup.address.line1,
        line2: sup.address.line2 ?? '',
        city: sup.address.city,
        state: sup.address.state ?? '',
        postalCode: sup.address.postalCode ?? '',
        country: sup.address.country,
      },
      taxId: sup.taxId ?? '',
      paymentTerms: supplierPaymentTermsForForm(sup.paymentTerms ?? sup.paymentTermsText),
      notes: sup.notes ?? '',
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
    const paymentTerms = canonicalSupplierPaymentTerms(values.paymentTerms);
    const hasPaymentTerms = Boolean(
      values.paymentTerms?.type?.trim()
      || (values.paymentTerms?.days ?? 0) > 0
      || values.paymentTerms?.discountPercent !== undefined,
    );
    const payload: Record<string, unknown> = { ...values };
    if (paymentTerms && hasPaymentTerms) payload.paymentTerms = paymentTerms;
    else delete payload.paymentTerms;
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    if (editingId) {
      try {
        await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حفظ المورد.' }) });
        return;
      }
    } else {
      try {
        await createMutation.mutateAsync({ values: { ...payload, isActive: true }, userId, userEmail });
      } catch (e) {
        if (isCodeTakenError(e)) {
          form.setError('code', { message: toUserMessage(e, { fallback: 'الكود مستخدم بالفعل.' }) });
          return;
        }
        toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حفظ المورد.' }) });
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
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حذف المورد.' }) });
    }
  }, [deleteId, user, deleteMutation, toast]);

  const columns = useMemo<ColumnDef<Supplier>[]>(() => [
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
    // E2/E5 column ladder. Identity (code) + name + status + actions are always
    // visible; everything else steps in as the viewport widens. The email used
    // to come BACK at `lg` (1024px) — exactly the width where this table is
    // still overflowing — while the phone only needed `md`, so the ladder was
    // INVERTED. Email is now `xl` and phone `lg`, which is also the ladder
    // `CustomersPage` converges on.
    {
      accessorKey: 'email',
      header: 'البريد الإلكتروني',
      meta: { className: 'hidden xl:table-cell' } as unknown as Record<string, unknown>,
      // C13/C15: a Latin address in an RTL cell. `dir="ltr"` anchors it against
      // the correct edge, and `truncate` only engages on a BLOCK element — a
      // `truncate`d inline `<span>` inside an auto-layout `<td>` is never given
      // a width constraint and never ellipsises, so the cell simply grew and the
      // `title` tooltip never had to appear.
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
        return <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-sm">{phone}</bdi>;
      },
    },
    {
      id: 'paymentTerms',
      header: 'شروط الدفع',
      meta: { className: 'hidden lg:table-cell' } as unknown as Record<string, unknown>,
      cell: ({ row }) => {
        return supplierPaymentTermsLabel(row.original.paymentTerms, row.original.paymentTermsText) || '-';
      },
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
      // E3: three inline `h-8` text buttons in a non-wrapping `justify-end` row
      // are ≈150px of permanent actions column. The shared `ActionsMenu`
      // collapses that to one 40px trigger and is already portalled out of the
      // table's `overflow-x-auto`, so the panel can never be clipped.
      cell: ({ row }) => {
        const supplier = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(supplier.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(supplier) });
          items.push({ label: 'حذف', onClick: () => setDeleteId(supplier.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit]);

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

  const detailsFields: DetailField[] = detailsSupplier ? [
    { label: 'الكود', value: detailsSupplier.code },
    { label: 'الاسم', value: detailsSupplier.name },
    { label: 'جهة الاتصال', value: detailsSupplier.contactPerson },
    { label: 'البريد الإلكتروني', value: detailsSupplier.email ?? '-' },
    { label: 'الهاتف', value: detailsSupplier.phone },
    { label: 'العنوان', value: formatAddress(detailsSupplier.address) },
    { label: 'الرقم الضريبي', value: detailsSupplier.taxId ?? '-' },
    { label: 'شروط الدفع', value: supplierPaymentTermsLabel(detailsSupplier.paymentTerms, detailsSupplier.paymentTermsText) || '-' },
    { label: 'ملاحظات', value: detailsSupplier.notes ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsSupplier.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  // Display-only: name + consequence. Open POs/invoices are NOT loaded on
  // this page (blocked: no purchase-order or invoice query here), so the
  // dialog states that explicitly instead of implying a check.
  const deleteSupplier = (listData?.data ?? []).find((s) => s.id === deleteId) ?? null;
  const deleteDescription = deleteSupplier
    ? `سيتم حذف المورد "${deleteSupplier.name}" (${deleteSupplier.code}). قد تكون له أوامر شراء أو فواتير مفتوحة — تحقق قبل الحذف (غير معروض هنا). يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا المورد. يمكن استعادته لاحقاً.';

  const rangeFrom = rows.length === 0 ? 0 : page * pageSize + 1;
  const rangeTo = page * pageSize + rows.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            الموردون
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة بيانات الموردين، جهات الاتصال، البيانات الضريبية، وشروط الدفع والخصم المبكر
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <BulkImportLink targetId="suppliers" />
            <button
              type="button"
              onClick={() => { openCreate(); handleFormOpenChange(true); }}
              className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              <span>إضافة مورد</span>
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
          <label htmlFor="suppliers-search" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بحث
          </label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute start-gutter-md top-1/2 h-[20px] w-[20px] -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <input
              id="suppliers-search"
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث باسم المورد..."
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
          <label htmlFor="suppliers-page-size" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            صفوف لكل صفحة
          </label>
          <select
            id="suppliers-page-size"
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
                تعذّر تحميل قائمة الموردين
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
          aria-label="جدول الموردين"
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
              <SupplierIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <h2 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                لا يوجد موردون مطابقون
              </h2>
              <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لم يتم العثور على موردين يطابقون عبارة البحث الحالية.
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
              مورد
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
        title={editingId ? 'تعديل مورد' : 'إضافة مورد'}
        onSave={handleSave}
        isLoading={mutationLoading}
        size="lg"
      >
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="الكود" error={form.formState.errors.code?.message} {...form.register('code')} title="يُنشأ تلقائياً، ويمكنك تعديله" />
            <TextField label="الهاتف" error={form.formState.errors.phone?.message} {...form.register('phone')} />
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
            <SelectField
              label="شروط الدفع"
              placeholder="اختر شروط الدفع..."
              error={form.formState.errors.paymentTerms?.type?.message}
              options={supplierPaymentTermTypeOptions}
              {...form.register('paymentTerms.type')}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField
              label="عدد أيام السداد"
              type="number"
              min={0}
              step={1}
              error={form.formState.errors.paymentTerms?.days?.message}
              {...form.register('paymentTerms.days', registerNumber)}
            />
            <TextField
              label="نسبة الخصم المبكر %"
              type="number"
              min={0}
              max={100}
              step="any"
              error={form.formState.errors.paymentTerms?.discountPercent?.message}
              {...form.register('paymentTerms.discountPercent', registerNumber)}
            />
          </div>
          <TextAreaField label="ملاحظات" {...form.register('notes')} />
        </>
      </FormDialog>

      {/* Delete confirm */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف المورد"
        description={deleteDescription}
        confirmLabel="حذف"
        variant="destructive"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      {/* Details drawer */}
      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsSupplier?.name ?? 'تفاصيل المورد'}
        fields={detailsFields}
      />
    </div>
  );
}
