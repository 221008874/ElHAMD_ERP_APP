import { useState, useEffect, useMemo, useCallback, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { useStockLevelList, useUpdateStockMinimum } from '../hooks/useInventory';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useSparePartList, useSparePartUsageList } from '../../assets/hooks/useAsset';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { toUserMessage } from '../../../lib/errorMessages';
import { pushModal, popModal, isTopModal, createModalId } from '../../../lib/modalStack';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { cn } from '../../../lib/utils';
import type { StockLevel } from '../../../types/firebase/stock_levels';
import { applyProductIdFilter } from '../lib/stockLevelFilters';

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The shared DataTable / TableToolbar / PaginationControls / ConfirmDialog are
 * cool-toned and app-wide; the warm design applies only to this screen, so the
 * warm table, toolbar and dialog shell live here instead of restyling shared
 * infrastructure every other page depends on.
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

function CheckCircleIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <path d="m22 4-10 10.01-3-3" />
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

function CloudOffIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m2 2 20 20" />
      <path d="M5.78 5.78A7 7 0 0 0 9 19h8a5 5 0 0 0 4.24-2.36" />
      <path d="M18 14a5 5 0 0 0-3.5-4.77" />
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

/**
 * A warm modal dialog shell that keeps the app's modal contract: it registers
 * on the shared modal stack (so a nested confirm does not close this one), locks
 * body scroll, traps Tab, closes on Escape when not busy, and restores focus.
 */
function WarmDialog({
  open,
  onOpenChange,
  title,
  description,
  isLoading,
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  isLoading?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const uid = useId();
  const titleId = `warm-dialog-title-${uid}`;
  const descId = `warm-dialog-desc-${uid}`;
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
        node.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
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
      // Prefer the first field (the reason the dialog was opened); the close
      // button is only the fallback for a dialog with no fields.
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
        aria-describedby={description ? descId : undefined}
        className="relative z-50 flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-2xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
      >
        <header className="flex shrink-0 items-start justify-between gap-gutter-md border-b border-light-outline-variant px-gutter-xl py-gutter-lg dark:border-dark-outline-variant">
          <div className="min-w-0">
            <h2 id={titleId} title={title} className="truncate font-warm-headline text-warm-headline-sm">
              {title}
            </h2>
            {description && (
              <p
                id={descId}
                className="mt-1 max-h-[28dvh] overflow-y-auto font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            aria-label="إغلاق"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            <CloseIcon className="h-[18px] w-[18px]" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-gutter-xl py-gutter-lg">{children}</div>

        {footer && (
          <footer className="flex shrink-0 flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-xl py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Status pill: colour + icon + the shared Arabic label (never colour alone). */
function StockStatusPill({ status }: { status: 'out_of_stock' | 'low_stock' | 'in_stock' }) {
  const styles: Record<typeof status, string> = {
    out_of_stock:
      'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
    low_stock:
      'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
    in_stock:
      'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  };
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-gutter-sm py-1 font-warm-label text-warm-label-sm',
        styles[status],
      )}
    >
      {status === 'in_stock' ? <CheckCircleIcon className="h-4 w-4" /> : <AlertIcon className="h-4 w-4" />}
      {statusLabelsAr[status]}
    </span>
  );
}

export default function StockLevelsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  // Backwards-compatible deep-link readers (same pattern as BomsPage): seed the
  // existing search state from ?search=, and isolate one product from
  // ?productId= (exact client-side match — the server query only supports a
  // productName prefix search, so it cannot isolate a product by id).
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [productFilter, setProductFilter] = useState(() => searchParams.get('productId') ?? '');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  // Seeded from the URL because the dashboard's "low stock" drill-down links
  // here with ?lowStock=true. It was local-only, so every such link landed on
  // the UNFILTERED list — the user asked for the low-stock rows and got all of
  // them, with the toggle visibly off.
  const [lowStockOnly, setLowStockOnly] = useState(() => searchParams.get('lowStock') === 'true');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [editingLevel, setEditingLevel] = useState<StockLevel | null>(null);
  const [minInput, setMinInput] = useState('');
  const [minError, setMinError] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState(20);

  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');
  const updateMinimum = useUpdateStockMinimum();
  const { toast } = useToast();

  const { data: listData, isLoading, error, refetch } = useStockLevelList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    lowStockOnly,
    warehouseId: warehouseFilter || undefined,
  });

  const { data: spareParts } = useSparePartList({ limit: 500 });
  const { data: sparePartUsage } = useSparePartUsageList({ limit: 1000 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });

  const warehouseMap = useMemo(() => {
    const map: Record<string, string> = {};
    (warehousesData?.data ?? []).forEach((w) => { map[w.id] = w.name; });
    return map;
  }, [warehousesData]);

  const sparePartByProductId = useMemo(() => {
    const map: Record<string, { id: string; code: string; name: string }> = {};
    for (const sp of spareParts ?? []) {
      if (sp.linkedProductId) map[sp.linkedProductId] = { id: sp.id, code: sp.code, name: sp.name };
    }
    return map;
  }, [spareParts]);

  const usageBySparePartId = useMemo(() => {
    const stats: Record<string, { totalUsed: number; workOrderCount: number }> = {};
    for (const u of sparePartUsage ?? []) {
      const entry = stats[u.sparePartId] ?? (stats[u.sparePartId] = { totalUsed: 0, workOrderCount: 0 });
      entry.totalUsed += u.quantityUsed;
      entry.workOrderCount += 1;
    }
    return stats;
  }, [sparePartUsage]);

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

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

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handleWarehouseChange = useCallback((value: string) => {
    setWarehouseFilter(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handleLowStockToggle = useCallback(() => {
    const next = !lowStockOnly;
    setLowStockOnly(next);
    // Mirror into the URL so the toggle survives a refresh / Back and can be
    // shared; the dashboard links here with ?lowStock=true and the page used to
    // ignore it.
    const params = new URLSearchParams(searchParams);
    if (next) params.set('lowStock', 'true'); else params.delete('lowStock');
    setSearchParams(params, { replace: true });
    setPage(0);
    setPageCursors({});
  }, [lowStockOnly, searchParams, setSearchParams]);

  const clearProductFilter = useCallback(() => {
    setProductFilter('');
    const params = new URLSearchParams(searchParams);
    params.delete('productId');
    setSearchParams(params, { replace: true });
    setPage(0);
    setPageCursors({});
  }, [searchParams, setSearchParams]);

  const resetFilters = useCallback(() => {
    setSearch('');
    setLowStockOnly(false);
    setWarehouseFilter('');
    const params = new URLSearchParams(searchParams);
    params.delete('lowStock');
    params.delete('search');
    params.delete('productId');
    setSearchParams(params, { replace: true });
    setPage(0);
    setPageCursors({});
  }, [searchParams, setSearchParams]);

  // An eleven-column table with no column hidden at any breakpoint (audit
  // E2/E12). `meta.className` is applied by the renderer to BOTH the `th` and
  // the `td`, so these columns are removed outright below the breakpoint
  // instead of being squeezed. Always-visible: المنتج (identity), الكمية/متاح
  // (the figures the page exists for), الحالة and الإجراءات.
  const SECONDARY = 'hidden lg:table-cell' as const;
  const SECONDARY_MD = 'hidden md:table-cell' as const;
  // D21: the three adjacent quantity columns had NO numeric treatment at all,
  // so the digits did not line up down the column and a multi-digit value
  // wrapped mid-number. `text-end` + `tabular-nums` + `whitespace-nowrap` for all
  // of them.
  const NUMERIC = 'text-end tabular-nums whitespace-nowrap' as const;

  const columns = useMemo<ColumnDef<StockLevel>[]>(() => [
    { accessorKey: 'productName', header: 'المنتج', enableSorting: true, cell: ({ row }) => row.original.productName || row.original.productId },
    { accessorKey: 'productCode', header: 'الكود', enableSorting: true, meta: { className: SECONDARY_MD }, cell: ({ row }) => (row.original.productCode ? <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{row.original.productCode}</bdi> : '—') },
    {
      id: 'warehouse',
      header: 'المستودع',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => warehouseMap[row.original.warehouseId] ?? '—',
    },
    { accessorKey: 'quantity', header: 'الكمية', enableSorting: true, meta: { className: NUMERIC }, cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono">{row.original.quantity}</bdi> },
    { accessorKey: 'reservedQuantity', header: 'محجوز', enableSorting: true, meta: { className: `${SECONDARY_MD} ${NUMERIC}` }, cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono">{row.original.reservedQuantity}</bdi> },
    {
      id: 'available',
      header: 'متاح',
      enableSorting: true,
      meta: { className: NUMERIC },
      cell: ({ row }) => {
        const avail = row.original.availableQuantity;
        return (
          <bdi
            dir="ltr"
            className={cn('font-warm-mono', avail < 0 && 'font-semibold text-light-error dark:text-dark-error')}
          >
            {avail}
          </bdi>
        );
      },
    },
    {
      id: 'status',
      header: 'الحالة',
      enableSorting: true,
      cell: ({ row }) => {
        const qty = row.original.quantity;
        const min = row.original.minimumStockLevel;
        // English enum keys: the pill resolves label + icon from these.
        // Passing the Arabic text ('نفذ'/'منخفض'/'متوفر') would miss the label
        // map, so all three states rendered identically.
        if (qty <= 0) return <StockStatusPill status="out_of_stock" />;
        if (qty <= min) return <StockStatusPill status="low_stock" />;
        return <StockStatusPill status="in_stock" />;
      },
    },
    {
      accessorKey: 'minimumStockLevel',
      header: 'الحد الأدنى',
      enableSorting: true,
      meta: { className: NUMERIC },
      cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono">{row.original.minimumStockLevel ?? '-'}</bdi>,
    },
    {
      id: 'maintenanceUsage',
      header: 'الاستهلاك (صيانة)',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => {
        const sparePart = sparePartByProductId[row.original.productId];
        if (!sparePart) return <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
        const usage = usageBySparePartId[sparePart.id];
        if (!usage) return (
          <Link to="/assets/spare-parts" className="text-warm-body-sm text-light-secondary hover:underline dark:text-dark-secondary">
            قطعة غيار (<bdi dir="ltr">{sparePart.code}</bdi>)
          </Link>
        );
        return (
          <Link
            to="/assets/spare-parts"
            className="flex items-center gap-1.5 text-warm-body-sm text-light-info hover:underline dark:text-dark-info"
            title={`${usage.workOrderCount} أوامر عمل — ${usage.totalUsed} وحدة مستهلكة`}
          >
            <span className="font-medium tabular-nums">{usage.totalUsed}</span>
            <span className="text-light-on-surface-variant tabular-nums dark:text-dark-on-surface-variant">
              (<bdi dir="ltr">{usage.workOrderCount}</bdi> أمر)
            </span>
          </Link>
        );
      },
    } as ColumnDef<StockLevel>,
    ...(canWrite
      ? [{
          id: 'actions',
          header: 'إجراءات',
          cell: ({ row }: { row: { original: StockLevel } }) => (
            <button
              onClick={() => {
                setMinInput(String(row.original.minimumStockLevel ?? 0));
                setMinError(null);
                setEditingLevel(row.original);
              }}
              className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              تحديد الحد الأدنى
            </button>
          ),
        } as ColumnDef<StockLevel>]
      : []),
    {
      id: 'history',
      header: 'السجل',
      cell: () => (
        <Link
          to="/inventory/movements"
          className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-warm px-gutter-sm font-warm-label text-warm-label-sm text-light-secondary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-secondary dark:focus-visible:ring-dark-primary"
        >
          عرض الحركات
        </Link>
      ),
    } as ColumnDef<StockLevel>,
  ], [canWrite, sparePartByProductId, usageBySparePartId, warehouseMap]);

  // ?productId= deep links land on the specific product: exact client-side
  // match over the fetched page (server search is a productName prefix only).
  const displayedRows = useMemo(
    () => applyProductIdFilter(listData?.data ?? [], productFilter),
    [listData?.data, productFilter],
  );

  // Name for the product filter chip, when the loaded page can resolve it.
  const productFilterName = useMemo(
    () => (productFilter
      ? (listData?.data ?? []).find((r) => r.productId === productFilter)?.productName ?? null
      : null),
    [listData?.data, productFilter],
  );

  const table = useReactTable({
    data: displayedRows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount: listData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const handleConfirmMinimum = () => {
    if (!editingLevel) return;
    const raw = minInput.trim();
    // `Number('')` is 0, so clearing the field and pressing حفظ silently wrote a
    // minimum of 0 — an empty input became a real limit change. Empty is now an
    // error, not a zero.
    if (raw === '') {
      setMinError('أدخل قيمة الحد الأدنى.');
      return;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      setMinError('الرجاء إدخال رقم صحيح لا يقل عن صفر.');
      return;
    }
    setMinError(null);
    const target = editingLevel;
    // Close only on SUCCESS. The dialog used to unmount on the same tick it
    // fired the mutation, so `isLoading` could never render and a rejection
    // discarded the typed value with no confirmation either way.
    updateMinimum
      .mutateAsync({ id: target.id, minimum: value })
      .then(() => {
        setEditingLevel(null);
        toast({ type: 'success', title: 'تم الحفظ', description: 'تم تحديث الحد الأدنى للمخزون.' });
      })
      .catch(() => { /* reason already surfaced by the hook; keep the dialog for retry */ });
  };

  const effectiveError = error
    ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  const hasActiveFilters = search !== '' || lowStockOnly || warehouseFilter !== '' || productFilter !== '';
  const rows = table.getRowModel().rows;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            أرصدة المخزون
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            متابعة الكميات المتاحة، المحجوزة للإنتاج، والكميات تحت حد إعادة الطلب عبر المستودعات.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <Link
            to="/inventory/transfers"
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
          >
            تحويل مخزني
          </Link>
          <Link
            to="/inventory/adjustments"
            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            تسوية جردية
          </Link>
        </div>
      </header>

      {/* Search, filters & view state bar */}
      <section
        aria-label="البحث والتصفية"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="relative flex w-full items-center sm:w-[260px]">
            <SearchIcon className="pointer-events-none absolute start-gutter-md h-[18px] w-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <input
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث في المنتجات..."
              aria-label="بحث في المنتجات"
              className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-10 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearch('')}
                aria-label="مسح البحث"
                className="absolute end-gutter-xs inline-flex h-8 w-8 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="تصفية المستودع"
            value={warehouseFilter}
            onChange={(e) => handleWarehouseChange(e.target.value)}
            className="min-h-[44px] rounded-warm border border-light-outline-variant bg-light-surface-container-low px-gutter-md font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
          >
            <option value="">كل المستودعات</option>
            {(warehousesData?.data ?? []).map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>

          <div role="group" aria-label="تصفية الأرصدة" className="flex flex-wrap items-center gap-gutter-xs">
            <button
              type="button"
              aria-pressed={!lowStockOnly}
              onClick={() => { if (lowStockOnly) handleLowStockToggle(); }}
              className={cn(
                'min-h-[40px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                !lowStockOnly
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
              )}
            >
              الكل
            </button>
            <button
              type="button"
              aria-pressed={lowStockOnly}
              onClick={handleLowStockToggle}
              className={cn(
                'inline-flex min-h-[40px] items-center gap-1 rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                lowStockOnly
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
              )}
            >
              <AlertIcon className="h-4 w-4" />
              تحت حد الأمان
            </button>
          </div>

          {productFilter && (
            <span className="inline-flex min-w-0 max-w-full items-center gap-gutter-sm rounded-full border border-light-primary/40 bg-light-primary/5 px-gutter-md py-1.5 font-warm-label text-warm-label-sm text-light-on-surface dark:border-dark-primary/40 dark:bg-dark-primary/10 dark:text-dark-on-surface">
              تصفية المنتج:
              {/* C13/D5: the value can be a 20-char Firestore product id. Without a
                  cap it widened the whole filter bar and pushed the "مسح" button
                  out of the toolbar; `truncate` alone would make the id
                  unrecoverable, hence the `title`. The chip used to render
                  `search || productFilter`, so with both params present a filter
                  labelled "تصفية المنتج" displayed the SEARCH term. It now shows
                  the product's own name when the page can resolve it, else the id. */}
              <span className="min-w-0 truncate" title={productFilterName ?? productFilter}>
                {productFilterName ? productFilterName : <bdi dir="ltr">{productFilter}</bdi>}
              </span>
              <button
                onClick={clearProductFilter}
                className="shrink-0 text-light-primary hover:underline dark:text-dark-primary"
                title="إزالة تصفية المنتج"
                aria-label="إزالة تصفية المنتج"
              >
                ✕ مسح
              </button>
            </span>
          )}
        </div>
      </section>

      {/* Loading / error / empty / data */}
      {isLoading && !stalled ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل أرصدة المخزون"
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
        </section>
      ) : effectiveError ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error-container bg-light-error-container/40 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/30"
        >
          <CloudOffIcon className="h-10 w-10 text-light-error dark:text-dark-error" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
              تعذر مزامنة أرصدة المستودع
            </h2>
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
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <BoxIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
              لا توجد أصناف مطابقة للبحث
            </h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              جرّب تعديل البحث أو المرشحات، أو اعرض كل الأرصدة.
            </p>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              إظهار كل الأرصدة
            </button>
          )}
        </div>
      ) : (
        <section className="overflow-x-auto rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <table className="w-full min-w-[720px] border-collapse text-start" aria-label="جدول أرصدة المخزون">
            <caption className="sr-only">جدول أرصدة المخزون</caption>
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
              {rows.map((row) => (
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
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Pagination footer */}
      <nav
        aria-label="التنقل بين الصفحات"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container"
      >
        <div className="flex flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <span id="stock-levels-page-size">صفوف لكل صفحة</span>
          <select
            aria-labelledby="stock-levels-page-size"
            value={pageSize}
            // Was `() => {}`: the selector rendered, was keyboard-operable, and
            // silently discarded the choice.
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(0);
              setPageCursors({});
            }}
            className="min-h-[36px] rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 font-warm-mono text-warm-mono-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-1">
          <span role="status" className="px-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            الصفحة <strong className="text-light-on-surface dark:text-dark-on-surface">{page + 1}</strong> من{' '}
            <strong className="text-light-on-surface dark:text-dark-on-surface">{Math.max(pageCount, 1)}</strong>
          </span>
          <button
            type="button"
            onClick={() => setPage(0)}
            disabled={page === 0}
            aria-label="الصفحة الأولى"
            className={warmPagerButton(page === 0)}
          >
            <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
          </button>
          <button
            type="button"
            onClick={() => setPage(page - 1)}
            disabled={page === 0}
            aria-label="الصفحة السابقة"
            className={warmPagerButton(page === 0)}
          >
            <ChevronIcon direction="start" />
          </button>
          <button
            type="button"
            onClick={() => setPage(page + 1)}
            disabled={page >= Math.max(pageCount, 1) - 1}
            aria-label="الصفحة التالية"
            className={warmPagerButton(page >= Math.max(pageCount, 1) - 1)}
          >
            <ChevronIcon direction="end" />
          </button>
          <button
            type="button"
            onClick={() => setPage(Math.max(pageCount, 1) - 1)}
            disabled={page >= Math.max(pageCount, 1) - 1}
            aria-label="الصفحة الأخيرة"
            className={warmPagerButton(page >= Math.max(pageCount, 1) - 1)}
          >
            <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="13 17 18 12 13 7" /><polyline points="6 17 11 12 6 7" /></svg>
          </button>
        </div>
      </nav>

      {/* Minimum stock dialog */}
      <WarmDialog
        open={editingLevel !== null}
        onOpenChange={(open) => { if (!open) { setEditingLevel(null); setMinError(null); } }}
        title="تحديد الحد الأدنى"
        // A5: the record facts used to be one 250-character header sentence.
        // The dialog header clamps now, but the facts belong in the scrollable
        // body as a definition list. NOTHING is dropped — every fact the old
        // sentence carried is below, and the header keeps the instruction.
        description={editingLevel
          ? 'أدخل الحد الأدنى الجديد. يُستخدم الحد الأدنى في تنبيهات انخفاض المخزون.'
          : ''}
        isLoading={updateMinimum.isPending}
        footer={
          <>
            <button
              type="button"
              onClick={() => { setEditingLevel(null); setMinError(null); }}
              disabled={updateMinimum.isPending}
              className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleConfirmMinimum}
              disabled={updateMinimum.isPending}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 sm:flex-none dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              {updateMinimum.isPending ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              ) : (
                'حفظ'
              )}
            </button>
          </>
        }
      >
        <dl className="mb-gutter-md flex flex-col gap-1 rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <div className="flex gap-gutter-sm">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج</dt>
            <dd className="min-w-0 flex-1 break-words">{editingLevel?.productName || editingLevel?.productId || '—'}</dd>
          </div>
          <div className="flex gap-gutter-sm">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المستودع</dt>
            <dd className="min-w-0 flex-1 break-words">
              {editingLevel?.warehouseId ? (warehouseMap[editingLevel.warehouseId] ?? '—') : '—'}
            </dd>
          </div>
          <div className="flex gap-gutter-sm">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الحد الحالي</dt>
            <dd><bdi dir="ltr" className="font-warm-mono tabular-nums">{editingLevel?.minimumStockLevel ?? '—'}</bdi></dd>
          </div>
        </dl>
        <label htmlFor="min-stock-input" className="block font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
          الحد الأدنى
        </label>
        <input
          id="min-stock-input"
          type="number"
          min={0}
          value={minInput}
          onChange={(e) => { setMinInput(e.target.value); setMinError(null); }}
          className="mt-1.5 block min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-mono text-warm-mono-md tabular-nums text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
        />
        {minError && (
          <p role="alert" className="mt-1.5 font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
            {minError}
          </p>
        )}
      </WarmDialog>
    </div>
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
