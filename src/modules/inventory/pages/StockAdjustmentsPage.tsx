import { useState, useEffect, useMemo, useCallback, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { useMovementList, useCreateAdjustment, useStockLevel } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { useUserList } from '../../../hooks/useUsers';
import { TextField } from '../../../components/forms/TextField';
import { registerNumber } from '../../../lib/formNumber';
import { SelectField } from '../../../components/forms/SelectField';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { arDate } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { pushModal, popModal, isTopModal, createModalId } from '../../../lib/modalStack';
import { cn } from '../../../lib/utils';
import type { StockMovement } from '../../../types/firebase/stock_movements';

const adjustmentSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  newQuantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).min(0, 'لا يمكن أن تكون الكمية سالبة'),
  reason: z.enum(['DAMAGE', 'LOSS', 'COUNT_CORRECTION', 'PRODUCTION_USAGE', 'OTHER']),
  notes: z.string().optional(),
});

type AdjustmentFormData = z.infer<typeof adjustmentSchema>;

const reasonOptions = [
  { value: 'DAMAGE', label: 'تلف' },
  { value: 'LOSS', label: 'خسارة' },
  { value: 'COUNT_CORRECTION', label: 'تصحيح العد' },
  { value: 'PRODUCTION_USAGE', label: 'استخدام إنتاجي' },
  { value: 'OTHER', label: 'أخرى' },
];

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The shared DataTable / TableToolbar / PaginationControls / FormDialog are
 * cool-toned and app-wide; the warm design applies only to the redesigned
 * screens, so the warm table shell, dialog and pager live here instead of
 * restyling shared infrastructure every other page depends on.
 * ------------------------------------------------------------------------- */

/** Mirrors `DataTable`'s stall guard: a read that never resolves must surface. */
const LOADING_TIMEOUT_MS = 15_000;

/** Sorted-column marker (the state is also exposed via `aria-sort`). */
function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="ms-1 h-3 w-3 shrink-0"
    >
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

/**
 * Warm modal shell that keeps the app's modal contract: it registers on the
 * shared modal stack (a nested dialog does not close this one), traps Tab,
 * closes on Escape when not busy, and restores focus on close.
 */
function WarmDialog({
  open,
  onOpenChange,
  title,
  isLoading,
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  isLoading?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const uid = useId();
  const titleId = `adjustment-dialog-title-${uid}`;
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onOpenChange);
  const loadingRef = useRef(isLoading);

  useEffect(() => {
    closeRef.current = onOpenChange;
    loadingRef.current = isLoading;
  });

  useEffect(() => {
    if (!open) return;
    const id = createModalId();
    pushModal(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopModal(id)) return;
      if (e.key === 'Escape') {
        if (!loadingRef.current) closeRef.current(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const node = panelRef.current;
      if (!node) return;
      const items = Array.from(
        node.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => !el.hasAttribute('disabled'));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    const timer = window.setTimeout(() => {
      if (!isTopModal(id)) return;
      const target = panelRef.current?.querySelector<HTMLElement>('input, select, textarea')
        ?? panelRef.current?.querySelector<HTMLElement>('button');
      target?.focus();
    }, 50);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      window.clearTimeout(timer);
      popModal(id);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div
        className="fixed inset-0 bg-light-scrim/60 backdrop-blur-sm dark:bg-dark-scrim/60"
        onClick={() => !isLoading && onOpenChange(false)}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="stitch-warm relative z-50 flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-2xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
      >
        <header className="flex shrink-0 items-center justify-between gap-gutter-md border-b border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <h2 id={titleId} className="min-w-0 truncate font-warm-headline text-warm-title-lg">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            aria-label="إغلاق"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
          >
            <X className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-gutter-lg py-gutter-lg">{children}</div>

        {footer && (
          <footer className="flex shrink-0 flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Adjustment-type pill: warm warning tone with an icon and the label. */
function AdjustmentTypeBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-light-warning-container px-2.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
      تعديل
    </span>
  );
}

/** Pager button: warm outline, 44px square (touch target), disabled at the ends. */
function warmPagerButton(disabled: boolean): string {
  return cn(
    'inline-flex h-11 w-11 items-center justify-center rounded-warm border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
    disabled
      ? 'cursor-not-allowed border-light-outline-variant text-light-on-surface-variant opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant'
      : 'border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
  );
}

/** Warm styling for the shared form controls used inside the dialog. */
const warmTriggerClass = 'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface dark:border-dark-outline-variant dark:bg-dark-surface';

const warmInputClass = 'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:border-light-primary focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus-visible:border-dark-primary dark:focus-visible:ring-dark-primary';

export default function StockAdjustmentsPage() {
  const [search, setSearch] = useState('');
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write')
    // A stock adjustment posts a journal entry, so the form is only offered to
    // someone who can actually post it (the service enforces the same set).
    && hasPermission('accounting:write')
    && hasPermission('accounting:post');

  const { data: listData, isLoading, error, refetch } = useMovementList({
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    movementType: 'adjustment',
    search: search || undefined,
  });

  const adjustMutation = useCreateAdjustment();

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });
  const defaultWarehouseId = useDefaultWarehouseId();

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  useEffect(() => {
    // Deep-link support (display only): prefill the existing local search from
    // ?search=. Absent/empty param preserves current behavior (empty search).
    const q = searchParams.get('search') ?? '';
    if (q) {
      setSearch(q);
      setPage(0);
    }
  }, [searchParams]);

  const form = useForm<AdjustmentFormData>({
    resolver: zodResolver(adjustmentSchema),
    defaultValues: { productId: '', warehouseId: '', newQuantity: 0, reason: 'COUNT_CORRECTION', notes: '' },
  });

  const { toast } = useToast();

  // Prefill the configured default warehouse (General Settings) on every open.
  const openForm = useCallback(() => {
    form.reset({ productId: '', warehouseId: defaultWarehouseId ?? '', newQuantity: 0, reason: 'COUNT_CORRECTION', notes: '' });
    setFormOpen(true);
  }, [form, defaultWarehouseId]);

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    try {
      const values = form.getValues();
      const product = productsData?.data?.find((p) => p.id === values.productId);
      await adjustMutation.mutateAsync({
        productId: values.productId,
        warehouseId: values.warehouseId,
        newQuantity: values.newQuantity,
        reason: values.reason,
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
        notes: values.notes,
        productName: product?.name,
        productCode: product?.code,
      });
      setFormOpen(false);
      form.reset();
      toast({ type: 'success', title: 'تم التسجيل', description: 'تم إنشاء تسوية المخزون بنجاح.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء التسوية.' }) });
    }
  }, [form, user, adjustMutation, productsData, toast]);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  /** Product lookup kept in one place so every cell reads the same source. */
  const productById = useMemo(() => {
    const map = new Map<string, { name: string; code?: string; unit: string }>();
    (productsData?.data ?? []).forEach((p) => {
      map.set(p.id, { name: p.name, code: p.code, unit: p.unit || p.baseUnit || '' });
    });
    return map;
  }, [productsData]);

  const warehouseById = useMemo(() => {
    const map = new Map<string, string>();
    (warehousesData?.data ?? []).forEach((w) => map.set(w.id, w.name));
    return map;
  }, [warehousesData]);

  const userById = useMemo(() => {
    const map = new Map<string, string>();
    (userList?.data ?? []).forEach((u) => {
      if (u.id) map.set(u.id, u.displayName ?? u.id);
      if (u.email) map.set(u.email, u.displayName ?? u.email);
    });
    return map;
  }, [userList]);

  // Read-only on-hand context for the selected product+warehouse (display only).
  const watchedProductId = form.watch('productId');
  const watchedWarehouseId = form.watch('warehouseId');
  const watchedNewQuantity = form.watch('newQuantity');
  const { data: currentLevel, isLoading: levelLoading } = useStockLevel(
    watchedProductId || null,
    watchedWarehouseId || null,
  );
  const selectedUnit = productById.get(watchedProductId)?.unit ?? '';
  const currentQty = currentLevel?.quantity ?? 0;
  const newQtyNumber = Number(watchedNewQuantity) || 0;
  const deltaPreview = newQtyNumber - currentQty;

  // Prefill newQuantity with current quantity when product/warehouse changes
  useEffect(() => {
    if (watchedProductId && watchedWarehouseId && !levelLoading) {
      form.setValue('newQuantity', currentQty, { shouldValidate: false });
    }
  }, [watchedProductId, watchedWarehouseId, currentQty, levelLoading, form]);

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

  // A ten-column table with no column hidden at any breakpoint (audit E2/E12).
  // `meta.className` is applied to BOTH the `th` and the `td`.
  // Always-visible: النوع (identity), المنتج, the change + before/after figures,
  // and the notes column stays reachable via its `title`.
  const SECONDARY = 'hidden lg:table-cell' as const;
  const SECONDARY_MD = 'hidden md:table-cell' as const;

  const columns = useMemo<ColumnDef<StockMovement>[]>(() => [
    {
      id: 'type',
      header: 'النوع',
      cell: () => <AdjustmentTypeBadge />,
    },
    {
      id: 'product',
      header: 'المنتج',
      enableSorting: true,
      cell: ({ row }) => {
        const product = productById.get(row.original.productId);
        return (
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
              {product?.name ?? '—'}
            </span>
            {product?.code && (
              <span className="truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <bdi dir="ltr">{product.code}</bdi>
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: 'warehouse',
      header: 'المستودع',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {warehouseById.get(row.original.warehouseId) ?? row.original.warehouseId}
        </span>
      ),
    },
    {
      id: 'quantity',
      header: 'التغيير',
      enableSorting: true,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: ({ row }) => {
        const q = row.original.quantity;
        const unit = productById.get(row.original.productId)?.unit ?? '';
        return (
          <span className={cn('font-warm-mono text-warm-mono-md font-bold', q >= 0 ? 'text-light-success dark:text-dark-success' : 'text-light-error dark:text-dark-error')}>
            {/*
              C3 (CRITICAL): the SIGN goes inside the same `dir="ltr"` isolate as
              the digits. A bidi-neutral `-` in front of a Latin digit run inside
              an RTL paragraph is placed on the WRONG side: a stock WRITE-OFF of 5
              rendered `5-` and read as a stock increase.
            */}
            <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{q > 0 ? '+' : ''}{q}</bdi>
            {unit ? ` ${unit}` : ''}
          </span>
        );
      },
    },
    {
      id: 'beforeAfter',
      // C12: the bare `←` was replaced by an SVG chevron with
      // `rtl:scale-x-[-1]`, so the "before → after" direction is unambiguous in
      // RTL. (A `←` used as a direction cue is also mirrored by the bidi
      // algorithm when it sits inside an RTL run, so it pointed the wrong way.)
      header: () => (
        <span className="inline-flex items-center gap-1">
          <span>قبل</span>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="shrink-0 rtl:scale-x-[-1]"
          >
            <line x1="5" y1="12" x2="19" y2="12" />
            <polyline points="12 5 19 12 12 19" />
          </svg>
          <span>بعد</span>
        </span>
      ),
      enableSorting: true,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: ({ row }) => {
        const { oldQuantity, newQuantity } = row.original;
        if (typeof oldQuantity !== 'number' || !Number.isFinite(oldQuantity)
          || typeof newQuantity !== 'number' || !Number.isFinite(newQuantity)) {
          return <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
        }
        const unit = productById.get(row.original.productId)?.unit ?? '';
        // Flex (not raw text): keeps old/arrow/new order deterministic under
        // RTL bidi when the unit is an Arabic word mixed with digits.
        return (
          <span className="inline-flex items-center justify-end gap-1 font-warm-mono text-warm-mono-sm">
            <bdi dir="ltr">{oldQuantity}{unit ? ` ${unit}` : ''}</bdi>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0 rtl:scale-x-[-1]"
            >
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="12 5 19 12 12 19" />
            </svg>
            <bdi dir="ltr">{newQuantity}{unit ? ` ${unit}` : ''}</bdi>
          </span>
        );
      },
    },
    {
      id: 'referenceType',
      header: 'نوع المرجع',
      enableSorting: true,
      meta: { className: SECONDARY_MD },
      cell: ({ row }) => {
        const refType = row.original.referenceType;
        if (!refType) return '—';
        if (refType === 'stock_adjustment') return <span className="text-xs">تسوية مخزون</span>;
        return <span className="text-xs"><bdi dir="ltr">{refType}</bdi></span>;
      },
    },
    {
      id: 'referenceId',
      header: 'رقم المرجع',
      enableSorting: true,
      meta: { className: 'max-w-[10rem]' },
      cell: ({ row }) => {
        const refId = row.original.referenceId;
        if (!refId) return '—';
        if (row.original.referenceType === 'stock_adjustment') {
          return (
            <Link
              to={`/inventory/movements?referenceId=${encodeURIComponent(refId)}`}
              className="block truncate font-warm-mono text-warm-mono-sm text-light-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
              title={refId}
            >
              <bdi dir="ltr">{refId}</bdi>
            </Link>
          );
        }
        return <span className="block truncate font-warm-mono text-warm-mono-sm" title={refId}><bdi dir="ltr">{refId}</bdi></span>;
      },
    },
    {
      // E7: free text with no cap — ONE long note used to set the width of the
      // entire 10-column table. `truncate` on the cell + `title` with the full
      // text (a `truncate` without a `title` is a dead end: audit D5).
      accessorKey: 'notes',
      header: 'ملاحظات',
      enableSorting: true,
      meta: { className: 'max-w-[220px]' },
      cell: ({ row }) => (
        <span className="block truncate" title={row.original.notes || undefined}>{row.original.notes || '-'}</span>
      ),
    },
    {
      accessorKey: 'createdBy',
      header: 'بواسطة',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => {
        const by = row.original.createdBy;
        if (!by) return '—';
        const name = userById.get(by) ?? by;
        return <span className="block max-w-[10rem] truncate" title={name}>{name}</span>;
      },
    },
    {
      id: 'createdAt',
      header: 'التاريخ',
      enableSorting: true,
      meta: { className: SECONDARY_MD },
      cell: ({ row }) => (
        <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums">{arDate(row.original.createdAt)}</span>
      ),
    },
  ], [productById, warehouseById, userById]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount: listData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const rows = table.getRowModel().rows;
  const hasNextPage = listData?.hasMore === true;
  const stallError = stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null;
  const effectiveError = (error instanceof Error ? error : null) ?? stallError;
  const showSkeleton = isLoading && !stalled;
  const columnCount = table.getVisibleLeafColumns().length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header + primary action */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            التسويات
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تسوية أرصدة المخزون بالزيادة أو العجز مع الترحيل الآلي إلى دفتر حركات المخزون
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openForm}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <SlidersHorizontal className="h-5 w-5" aria-hidden />
            <span>تعديل جديد</span>
          </button>
        )}
      </header>

      {/* Search toolbar */}
      <section
        aria-label="أدوات البحث"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute start-gutter-md top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="بحث في التعديلات..."
            aria-label="بحث في التعديلات"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-12 ps-10 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              aria-label="مسح البحث"
              className="absolute end-1 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
        <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          البحث يطابق رقم المرجع والمنتج والمستودع
        </p>
      </section>

      {effectiveError ? (
        /* Error card with retry */
        <section
          role="alert"
          className="flex flex-col items-start justify-between gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/30 p-gutter-xl sm:flex-row sm:items-center dark:border-dark-error dark:bg-dark-error-container/30"
        >
          <div className="flex items-center gap-gutter-md">
            <AlertTriangle className="h-8 w-8 shrink-0 text-light-error dark:text-dark-error" aria-hidden />
            <div className="min-w-0">
              <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
                تعذّر تحميل التسويات
              </h2>
              <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {toUserMessage(effectiveError, { fallback: 'حدث خطأ أثناء جلب التسويات. يرجى إعادة المحاولة.' })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:hover:bg-dark-error/90 dark:focus-visible:ring-dark-error"
          >
            إعادة المحاولة
          </button>
        </section>
      ) : (
        <section
          aria-label="جدول التسويات"
          aria-busy={showSkeleton || undefined}
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
        >
          {(!showSkeleton && rows.length === 0) ? null : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] border-collapse" aria-label="جدول التسويات">
                <caption className="sr-only">جدول التسويات</caption>
                <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  {table.getHeaderGroups().map((headerGroup) => (
                    <tr key={headerGroup.id}>
                      {headerGroup.headers.map((header) => {
                        const canSort = header.column.getCanSort();
                        const sorted = header.column.getIsSorted();
                        const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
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
                              'whitespace-nowrap px-gutter-md py-gutter-md align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                              metaClass,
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
                  {showSkeleton
                    ? Array.from({ length: 5 }).map((_, i) => (
                        <tr key={`skeleton-${i}`} aria-hidden="true">
                          {Array.from({ length: columnCount }).map((__, j) => (
                            <td key={j} className="px-gutter-md py-gutter-md">
                              <div className="h-4 w-full max-w-[8rem] animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                            </td>
                          ))}
                        </tr>
                      ))
                    : rows.map((row) => (
                        <tr
                          key={row.id}
                          className="bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                        >
                          {row.getVisibleCells().map((cell) => {
                            const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                            return (
                              <td
                                key={cell.id}
                                className={cn('px-gutter-md py-gutter-md align-middle font-warm-body text-warm-body-md', metaClass)}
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
          )}

          {/* Empty state */}
          {!showSkeleton && rows.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-gutter-sm p-section text-center">
              <ClipboardList className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden />
              <h2 className="font-warm-headline text-warm-title-md">لا توجد تسويات مطابقة</h2>
              <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {search ? 'لا توجد تسويات تطابق البحث الحالي.' : 'لم تُسجَّل أي تسوية مخزون بعد.'}
              </p>
              {search && (
                <button
                  type="button"
                  onClick={() => handleSearch('')}
                  className="mt-2 min-h-[44px] rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-md transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                >
                  عرض كل التسويات
                </button>
              )}
            </div>
          )}

          {/* Footer: count + pager */}
          <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              عرض <bdi dir="ltr" className="font-warm-mono font-semibold tabular-nums">{rows.length}</bdi> تسوية
            </span>
            <nav aria-label="التنقل بين الصفحات" className="flex items-center gap-1">
              <span role="status" className="px-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                الصفحة <strong className="text-light-on-surface dark:text-dark-on-surface"><bdi dir="ltr">{page + 1}</bdi></strong>
              </span>
              <button
                type="button"
                onClick={() => setPage(0)}
                disabled={page === 0}
                aria-label="الصفحة الأولى"
                className={warmPagerButton(page === 0)}
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:scale-x-[-1]">
                  <polyline points="11 17 6 12 11 7" />
                  <polyline points="18 17 13 12 18 7" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => setPage(page - 1)}
                disabled={page === 0}
                aria-label="الصفحة السابقة"
                className={warmPagerButton(page === 0)}
              >
                <ChevronLeft className="h-4 w-4 rtl:scale-x-[-1]" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => setPage(page + 1)}
                disabled={!hasNextPage}
                aria-label="الصفحة التالية"
                className={warmPagerButton(!hasNextPage)}
              >
                <ChevronRight className="h-4 w-4 rtl:scale-x-[-1]" aria-hidden />
              </button>
            </nav>
          </footer>
        </section>
      )}

      {/* Create adjustment dialog */}
      <WarmDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="تعديل مخزني جديد"
        isLoading={adjustMutation.isPending}
        footer={
          <>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              disabled={adjustMutation.isPending}
              className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              // A zero delta is not a movement: InventoryTransactionService
              // refuses a non-zero-quantity movement, so the button used to be
              // enabled next to a preview that said «لا يوجد تغيير» and then
              // failed on submit.
              disabled={adjustMutation.isPending || deltaPreview === 0}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 sm:flex-none dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              {adjustMutation.isPending ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              ) : (
                'حفظ وترحيل التسوية'
              )}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-md">
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <SelectField
              label="المنتج"
              options={productOptions}
              error={form.formState.errors.productId?.message}
              {...form.register('productId')}
              placeholder="اختر المنتج"
              triggerClassName={warmTriggerClass}
            />
            <SelectField
              label="المستودع"
              options={warehouseOptions}
              error={form.formState.errors.warehouseId?.message}
              {...form.register('warehouseId')}
              placeholder="اختر المستودع"
              triggerClassName={warmTriggerClass}
            />
          </div>

          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <TextField
              label="الكمية الجديدة"
              type="number"
              min={0}
              error={form.formState.errors.newQuantity?.message}
              {...form.register('newQuantity', registerNumber)}
              className={cn(warmInputClass, 'font-warm-mono tabular-nums')}
            />
            <SelectField
              label="سبب التسوية"
              options={reasonOptions}
              error={form.formState.errors.reason?.message}
              {...form.register('reason')}
              triggerClassName={warmTriggerClass}
            />
          </div>

          {/* Live preview: current on-hand → delta → resulting movement */}
          {watchedProductId && watchedWarehouseId ? (
            <div className="grid grid-cols-1 gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md text-center sm:grid-cols-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
              <div>
                <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">الكمية الحالية</div>
                <div className="mt-1 font-warm-mono text-warm-title-md">
                  {levelLoading ? (
                    'جارٍ التحميل...'
                  ) : (
                    <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{currentQty}{selectedUnit ? ` ${selectedUnit}` : ''}</bdi>
                  )}
                  {!levelLoading && !currentLevel ? (
                    <span className="block font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      (لا يوجد رصيد بعد — سيُنشأ مستوى جديد)
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="border-light-outline-variant sm:border-x dark:border-dark-outline-variant">
                <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">الفرق</div>
                <div
                  className={cn(
                    'mt-1 font-warm-mono text-warm-title-md font-bold',
                    deltaPreview > 0
                      ? 'text-light-success dark:text-dark-success'
                      : deltaPreview < 0
                        ? 'text-light-error dark:text-dark-error'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant',
                  )}
                >
                  {/*
                    C3 (CRITICAL): the sign is INSIDE the `dir="ltr"` isolate with
                    the digits; a neutral sign before a Latin digit run in an RTL
                    paragraph renders on the wrong side (−5 → `5-`).
                  */}
                  <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{deltaPreview > 0 ? '+' : ''}{deltaPreview}</bdi>
                </div>
                {/* C12/C3: one LTR isolate around the whole `new − current`
                    expression pins both operands and the operator in order. */}
                <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  (<bdi dir="ltr" className="tabular-nums whitespace-nowrap">{`${newQtyNumber} − ${currentQty}`}</bdi>)
                </div>
              </div>
              <div>
                <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">سيتم ترحيل حركة</div>
                <div
                  className={cn(
                    'mt-1 font-warm-label text-warm-label-md',
                    deltaPreview > 0
                      ? 'text-light-success dark:text-dark-success'
                      : deltaPreview < 0
                        ? 'text-light-error dark:text-dark-error'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant',
                  )}
                >
                  {deltaPreview === 0 ? 'لا يوجد تغيير' : deltaPreview > 0 ? 'وارد تسوية' : 'صادر تسوية'}{' '}
                  {deltaPreview !== 0 && (
                    <bdi dir="ltr" className="tabular-nums whitespace-nowrap">({deltaPreview > 0 ? '+' : ''}{deltaPreview})</bdi>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <p className="rounded-warm-md border border-dashed border-light-outline-variant p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
              اختر المنتج والمستودع لعرض الكمية الحالية والفرق قبل الحفظ.
            </p>
          )}

          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            سيؤدي الحفظ إلى ترحيل حركة مخزون موقعة بقيمة الفرق.
          </p>

          <TextAreaField
            label="ملاحظات"
            error={form.formState.errors.notes?.message}
            {...form.register('notes')}
            placeholder="ملاحظات التعديل"
            className={cn(warmInputClass, 'min-h-[80px]')}
          />
        </div>
      </WarmDialog>
    </div>
  );
}
