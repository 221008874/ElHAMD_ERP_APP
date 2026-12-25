import { useState, useMemo, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { deleteField } from 'firebase/firestore';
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
import { useWarehouseList, useWarehouse, useCreateWarehouse, useUpdateWarehouse, useDeleteWarehouse, useSetWarehouseActive } from '../../../hooks/useWarehouses';
import { warehouseFormSchema, type WarehouseFormData } from '../../../schemas/warehouseSchema';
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
import type { Warehouse } from '../../../types/firebase/warehouses';
import { WAREHOUSE_TYPES, WAREHOUSE_TYPE_LABELS, type WarehouseType } from '../../../types/firebase/warehouses';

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
 * primitives (modal stack, focus trap, Escape handling) exactly as before.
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

function BoxIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5" />
      <path d="M12 22V12" />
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

/** Tri-state negative-stock policy; matches the form's stored values. */
type PolicyKey = 'allow' | 'forbid' | 'inherit';

/** Mockup pill icon: warning for allow, block for forbid, tree for inherit. */
function PolicyIcon({ policy, className = '' }: { policy: PolicyKey; className?: string }) {
  if (policy === 'allow') {
    return (
      <svg {...iconProps} className={className}>
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </svg>
    );
  }
  if (policy === 'forbid') {
    return (
      <svg {...iconProps} className={className}>
        <circle cx="12" cy="12" r="9" />
        <path d="m5.6 5.6 12.8 12.8" />
      </svg>
    );
  }
  return (
    <svg {...iconProps} className={className}>
      <rect x="9" y="3" width="6" height="5" rx="1" />
      <rect x="2" y="16" width="6" height="5" rx="1" />
      <rect x="16" y="16" width="6" height="5" rx="1" />
      <path d="M12 8v4" />
      <path d="M5 16v-2h14v2" />
    </svg>
  );
}

const POLICY_PILL_CLASSES: Record<PolicyKey, string> = {
  allow:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  forbid:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  inherit:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
};

/** Short pill label (the mockup's wording); the full policy stays in `title`. */
const POLICY_SHORT_LABEL: Record<PolicyKey, string> = {
  allow: 'السماح',
  forbid: 'المنع',
  inherit: 'وراثة',
};

/** Stored per-warehouse override -> tri-state form value (undefined = inherit). */
function policyToForm(wh: Pick<Warehouse, 'allowNegativeStock'>): PolicyKey {
  return wh.allowNegativeStock === true ? 'allow' : wh.allowNegativeStock === false ? 'forbid' : 'inherit';
}

/** Tri-state form value -> the stored override (undefined = inherit global). */
function policyToPayload(p: string | undefined): boolean | undefined {
  return p === 'allow' ? true : p === 'forbid' ? false : undefined;
}

/**
 * Display-only: human label for the stored per-warehouse override
 * (undefined = inherit global). Used by the table indicator, the drawer,
 * and the delete dialog — all read the same stored field.
 */
function policyLabel(wh: Pick<Warehouse, 'allowNegativeStock'>): string {
  return wh.allowNegativeStock === true ? 'السماح بالسالب' : wh.allowNegativeStock === false ? 'المنع' : 'وراثة الإعداد العام';
}

function PolicyPill({ policy, fullLabel }: { policy: PolicyKey; fullLabel: string }) {
  return (
    <span
      title={fullLabel}
      aria-label={fullLabel}
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 font-warm-label text-warm-label-sm',
        POLICY_PILL_CLASSES[policy],
      )}
    >
      <PolicyIcon policy={policy} className="h-3.5 w-3.5" />
      {POLICY_SHORT_LABEL[policy]}
    </span>
  );
}

/**
 * Warm palette for the two warehouse states. Applied as a `className` override
 * on `StatusBadge`, which keeps the canonical Arabic label as the only thing
 * that carries the status meaning - colour is decoration on top of the text.
 */
const STATUS_PILL_CLASSES: Record<string, string> = {
  active:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  inactive:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

/** Pager button: warm outline, 40px square, disabled at the ends. */
function warmPagerButton(disabled: boolean): string {
  return cn(
    'inline-flex h-10 w-10 items-center justify-center rounded-warm border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
    disabled
      ? 'cursor-not-allowed border-light-outline-variant text-light-on-surface-variant opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant'
      : 'border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
  );
}

export default function WarehousesPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  /** Warehouse whose active/inactive status is being toggled (confirm dialog). */
  const [activeTarget, setActiveTarget] = useState<Warehouse | null>(null);

  const [pageSize, setPageSize] = useState(20);
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('warehouses:write');
  const { toast } = useToast();

  const [searchParams, setSearchParams] = useSearchParams();

  const { data: listData, isLoading, isFetching, error, refetch } = useWarehouseList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsWarehouse } = useWarehouse(detailsId);

  const createMutation = useCreateWarehouse();
  const updateMutation = useUpdateWarehouse();
  const deleteMutation = useDeleteWarehouse();
  const setActiveMutation = useSetWarehouseActive();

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

  const form = useForm<WarehouseFormData>({
    resolver: zodResolver(warehouseFormSchema),
    defaultValues: {
      code: '', name: '',
      address: { line1: '', city: '', country: '' },
      notes: '',
      warehouseType: 'mixed',
      negativeStockPolicy: 'inherit',
    },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    const autoCode = nextCode((listData?.data ?? []).map((w) => w.code), { prefix: 'WH' });
    form.reset({
      code: autoCode, name: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      notes: '',
      warehouseType: 'mixed',
      negativeStockPolicy: 'inherit',
    });
    setFormOpen(true);
  }, [form, listData]);

  const openEdit = useCallback((wh: Warehouse) => {
    setEditingId(wh.id);
    form.reset({
      code: wh.code,
      name: wh.name,
      address: {
        line1: wh.address.line1,
        line2: wh.address.line2 ?? '',
        city: wh.address.city,
        state: wh.address.state ?? '',
        postalCode: wh.address.postalCode ?? '',
        country: wh.address.country,
      },
      notes: wh.notes ?? '',
      warehouseType: wh.warehouseType ?? 'mixed',
      negativeStockPolicy: policyToForm(wh),
    });
    setFormOpen(true);
  }, [form]);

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
    const { negativeStockPolicy, ...values } = form.getValues();
    const allowNegativeStock = policyToPayload(negativeStockPolicy);
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    // `negativeStockPolicy` is FORM-ONLY and must never reach the document.
    // Choosing "وراثة" has to REMOVE a stored per-warehouse override, but
    // `undefined` is dropped by `ignoreUndefinedProperties`, so the old
    // true/false survived while the UI showed "inherit" - deleteField() is the
    // only write that actually clears it.
    const payload = {
      ...values,
      ...(editingId
        ? { allowNegativeStock: allowNegativeStock === undefined ? deleteField() : allowNegativeStock }
        : allowNegativeStock === undefined ? {} : { allowNegativeStock }),
    } as unknown as Record<string, unknown>;
    try {
      if (editingId) {
        await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
        toast({ type: 'success', title: 'تم التحديث', description: 'تم تحديث بيانات المستودع بنجاح.' });
      } else {
        await createMutation.mutateAsync({ values: { ...payload, isActive: true }, userId, userEmail });
        toast({ type: 'success', title: 'تمت الإضافة', description: 'تمت إضافة المستودع بنجاح.' });
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      if (!editingId && isCodeTakenError(e)) {
        form.setError('code', { message: toUserMessage(e, { fallback: 'الكود مستخدم بالفعل.' }) });
        return;
      }
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حفظ المخزن.' }) });
    }
  }, [form, editingId, user, createMutation, updateMutation, toast]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      toast({ type: 'success', title: 'تم الحذف', description: 'تم حذف المستودع بنجاح.' });
      setDeleteId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حذف المخزن.' }) });
    }
  }, [deleteId, user, deleteMutation, toast]);

  const handleSetActive = useCallback(async () => {
    if (!activeTarget) return;
    const next = !activeTarget.isActive;
    try {
      await setActiveMutation.mutateAsync({
        id: activeTarget.id,
        isActive: next,
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      toast({
        type: 'success',
        title: next ? 'تم التفعيل' : 'تم التعطيل',
        description: next
          ? `تم تفعيل المستودع "${activeTarget.name}".`
          : `تم تعطيل المستودع "${activeTarget.name}" — لن يُقبل في حركات المخزون الجديدة.`,
      });
      setActiveTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تغيير حالة المستودع.' }) });
    }
  }, [activeTarget, setActiveMutation, user, toast]);

  const columns = useMemo<ColumnDef<Warehouse>[]>(() => [
    {
      accessorKey: 'code',
      header: 'الكود',
      enableSorting: true,
      cell: ({ row }) => (
        <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-md text-light-primary dark:text-dark-primary">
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
    {
      id: 'city',
      header: 'المدينة',
      cell: ({ row }) => (
        <span className="whitespace-nowrap">{row.original.address.city}</span>
      ),
      meta: { className: 'whitespace-nowrap' },
    },
    {
      id: 'warehouseType',
      header: 'نوع المستودع',
      cell: ({ row }) => {
        const type = row.original.warehouseType ?? 'mixed';
        return (
          <span className="inline-flex whitespace-nowrap rounded-full bg-light-surface-container-high px-2.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            {WAREHOUSE_TYPE_LABELS[type]}
          </span>
        );
      },
      meta: { className: 'whitespace-nowrap' },
    },
    {
      id: 'policy',
      header: 'سياسة السالب',
      cell: ({ row }) => (
        <PolicyPill policy={policyToForm(row.original)} fullLabel={policyLabel(row.original)} />
      ),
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
      meta: { className: 'whitespace-nowrap' },
    },
    {
      id: 'actions',
      header: 'إجراءات',
      cell: ({ row }) => {
        const warehouse = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(warehouse.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(warehouse) });
          items.push({
            label: warehouse.isActive ? 'تعطيل' : 'تفعيل',
            onClick: () => setActiveTarget(warehouse),
          });
          items.push({ label: 'حذف', onClick: () => setDeleteId(warehouse.id), variant: 'destructive' });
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
  // forever, so the error branch would be unreachable. After LOADING_TIMEOUT_MS
  // the stall is reported as an error instead.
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

  const detailsFields: DetailField[] = detailsWarehouse ? [
    { label: 'الكود', value: <bdi dir="ltr" className="font-warm-mono">{detailsWarehouse.code}</bdi> },
    { label: 'الاسم', value: detailsWarehouse.name },
    { label: 'العنوان', value: formatAddress(detailsWarehouse.address) },
    { label: 'نوع المستودع', value: WAREHOUSE_TYPE_LABELS[detailsWarehouse.warehouseType ?? 'mixed'] },
    {
      label: 'سياسة المخزون السالب',
      value: <PolicyPill policy={policyToForm(detailsWarehouse)} fullLabel={policyLabel(detailsWarehouse)} />,
    },
    { label: 'ملاحظات', value: detailsWarehouse.notes ?? '-' },
    {
      label: 'الحالة',
      value: (
        <StatusBadge
          status={detailsWarehouse.isActive ? 'active' : 'inactive'}
          className={STATUS_PILL_CLASSES[detailsWarehouse.isActive ? 'active' : 'inactive']}
        />
      ),
    },
  ] : [];

  // The service checks usage (stock levels, open transfers, open purchase /
  // production orders) and refuses the delete with a specific reason, so the
  // dialog states the check instead of asking the user to perform it.
  const deleteWarehouse = (listData?.data ?? []).find((w) => w.id === deleteId) ?? null;
  const deleteDescription = deleteWarehouse
    ? `سيتم حذف المستودع "${deleteWarehouse.name}" (${deleteWarehouse.code}, سياسة السالب: ${policyLabel(deleteWarehouse)}). لن يتم الحذف إذا كان يحتوي مخزوناً أو تحويلات أو أوامر شراء/إنتاج مفتوحة. يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا المستودع. يمكن استعادته لاحقاً.';

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  const rangeFrom = rows.length === 0 ? 0 : page * pageSize + 1;
  const rangeTo = page * pageSize + rows.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            المستودعات
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة المستودعات، مواقعها الجغرافية، وسياسات الصرف بالسالب
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <BulkImportLink targetId="warehouses" />
            <button
              type="button"
              onClick={() => { openCreate(); handleFormOpenChange(true); }}
              className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              <span>إضافة مستودع</span>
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
          <label htmlFor="warehouses-search" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بحث
          </label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute end-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <input
              id="warehouses-search"
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث في المستودعات..."
              className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-10 ps-3 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
            />
          </div>
        </div>
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="warehouses-page-size" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            صفوف لكل صفحة
          </label>
          <select
            id="warehouses-page-size"
            value={pageSize}
            onChange={(e) => table.setPageSize(Number(e.target.value))}
            dir="ltr"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-mono text-warm-mono-md text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col justify-end gap-1 md:col-span-2">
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
                تعذّر تحميل قائمة المستودعات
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
          aria-label="جدول المستودعات"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-start" aria-label="جدول المستودعات">
              <caption className="sr-only">جدول المستودعات</caption>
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
                      {table.getVisibleLeafColumns().map((column) => (
                        <td key={column.id} className="px-gutter-md py-gutter-md">
                          <div className="h-4 w-full max-w-[140px] rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                        </td>
                      ))}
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
              <BoxIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <h2 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                لا توجد مستودعات مطابقة
              </h2>
              <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لم يتم العثور على مستودعات تطابق عبارة البحث الحالية.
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
              مستودع
            </span>

            <div className="flex flex-wrap items-center justify-center gap-1">
              <span role="status" className="px-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                صفحة <strong className="text-light-on-surface dark:text-dark-on-surface">{page + 1}</strong> من{' '}
                <strong className="text-light-on-surface dark:text-dark-on-surface">{displayPageCount}</strong> صفحات محملة
              </span>
              <button type="button" onClick={() => table.setPageIndex(0)} disabled={page === 0} aria-label="الصفحة الأولى" className={warmPagerButton(page === 0)}>
                <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
              </button>
              <button type="button" onClick={() => table.setPageIndex(page - 1)} disabled={page === 0} aria-label="الصفحة السابقة" className={warmPagerButton(page === 0)}>
                <ChevronIcon direction="start" />
              </button>
              <button type="button" onClick={() => table.setPageIndex(page + 1)} disabled={!listData?.hasMore || isFetching} aria-label="الصفحة التالية" className={warmPagerButton(!listData?.hasMore || isFetching)}>
                <ChevronIcon direction="end" />
              </button>
              <button type="button" onClick={() => table.setPageIndex(displayPageCount - 1)} disabled={page >= displayPageCount - 1} aria-label="آخر صفحة محملة" className={warmPagerButton(page >= displayPageCount - 1)}>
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
        title={editingId ? 'تعديل مستودع' : 'إضافة مستودع'}
        onSave={handleSave}
        isLoading={mutationLoading}
        size="lg"
      >
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField
              label="الكود"
              error={form.formState.errors.code?.message}
              disabled={!!editingId}
              title={editingId ? 'لا يمكن تغيير كود المستودع بعد الإنشاء' : 'يُنشأ تلقائياً، ويمكنك تعديله'}
              {...form.register('code')}
            />
            <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
          </div>
          <fieldset className="space-y-4 rounded-warm-md border border-light-outline-variant p-4 dark:border-dark-outline-variant">
            <legend className="px-1 font-warm-label text-warm-label-sm">العنوان</legend>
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
          <TextAreaField label="ملاحظات" {...form.register('notes')} />
          <SelectField
            label="نوع المستودع"
            options={WAREHOUSE_TYPES.map((type) => ({ value: type, label: WAREHOUSE_TYPE_LABELS[type] }))}
            value={form.watch('warehouseType') ?? 'mixed'}
            onChange={(e) => form.setValue('warehouseType', e.target.value as WarehouseType)}
          />
          <SelectField
            label="سياسة المخزون السالب"
            options={[
              { value: 'inherit', label: 'وراثة (من إعدادات النظام)' },
              { value: 'forbid', label: 'المنع (رفض الصرف عند نفاد الرصيد)' },
              { value: 'allow', label: 'السماح (السماح برصيد سالب مؤقت)' },
            ]}
            value={form.watch('negativeStockPolicy') ?? 'inherit'}
            onChange={(e) => form.setValue('negativeStockPolicy', e.target.value as PolicyKey)}
          />
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تحدد هذه السياسة ما إذا كان يُسمح بترحيل حركات صرف تتجاوز الرصيد المتاح في المستودع، أو وراثة القاعدة العامة للنظام.
          </p>
        </>
      </FormDialog>

      {/* Delete confirm */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف المستودع"
        description={deleteDescription}
        confirmLabel="حذف"
        variant="destructive"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      {/* Activate / deactivate confirm */}
      <ConfirmDialog
        open={!!activeTarget}
        onOpenChange={(open) => { if (!open) setActiveTarget(null); }}
        title={activeTarget?.isActive ? 'تعطيل المستودع' : 'تفعيل المستودع'}
        description={
          !activeTarget
            ? ''
            : activeTarget.isActive
              ? `سيتم تعطيل المستودع "${activeTarget.name}" (${activeTarget.code}). لن يُقبل في حركات المخزون أو أوامر الشراء الجديدة، وتبقى أرصدته كما هي. يمكن تفعيله لاحقاً.`
              : `سيتم تفعيل المستودع "${activeTarget.name}" (${activeTarget.code}) وسيعود متاحاً لحركات المخزون.`
        }
        confirmLabel={activeTarget?.isActive ? 'تعطيل' : 'تفعيل'}
        variant={activeTarget?.isActive ? 'destructive' : 'default'}
        onConfirm={handleSetActive}
        isLoading={setActiveMutation.isPending}
      />

      {/* Details drawer */}
      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsWarehouse?.name ?? 'تفاصيل المستودع'}
        fields={detailsFields}
      />
    </div>
  );
}
