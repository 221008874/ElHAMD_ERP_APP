import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useStockLevelList, useUpdateStockMinimum } from '../hooks/useInventory';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useSparePartList, useSparePartUsageList } from '../../assets/hooks/useAsset';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import type { StockLevel } from '../../../types/firebase/stock_levels';
import { applyProductIdFilter } from '../lib/stockLevelFilters';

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

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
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

  // An eleven-column table with no column hidden at any breakpoint (audit
  // E2/E12). `meta.className` is applied by `DataTable` to BOTH the `th` and the
  // `td`, so these columns are removed outright below the breakpoint instead of
  // being squeezed. Always-visible: المنتج (identity), الكمية/متاح (the figures
  // the page exists for), الحالة and الإجراءات.
  const SECONDARY = 'hidden lg:table-cell' as const;
  const SECONDARY_MD = 'hidden md:table-cell' as const;
  // D21: the three adjacent quantity columns had NO numeric treatment at all, so
  // the digits did not line up down the column and a multi-digit value wrapped
  // mid-number. `text-end` + `tabular-nums` + `whitespace-nowrap` for all of them.
  const NUMERIC = 'text-end tabular-nums whitespace-nowrap' as const;

  const columns = useMemo<ColumnDef<StockLevel>[]>(() => [
    { accessorKey: 'productName', header: 'المنتج', enableSorting: true, cell: ({ row }) => row.original.productName || row.original.productId },
    { accessorKey: 'productCode', header: 'الكود', enableSorting: true, meta: { className: SECONDARY_MD } },
    {
      id: 'warehouse',
      header: 'المستودع',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => warehouseMap[row.original.warehouseId] ?? '—',
    },
    { accessorKey: 'quantity', header: 'الكمية', enableSorting: true, meta: { className: NUMERIC }, cell: ({ row }) => <bdi dir="ltr">{row.original.quantity}</bdi> },
    { accessorKey: 'reservedQuantity', header: 'محجوز', enableSorting: true, meta: { className: SECONDARY_MD }, cell: ({ row }) => <bdi dir="ltr">{row.original.reservedQuantity}</bdi> },
    {
      id: 'available',
      header: 'متاح',
      enableSorting: true,
      meta: { className: NUMERIC },
      cell: ({ row }) => {
        const avail = row.original.availableQuantity;
        return <bdi dir="ltr" className={avail < 0 ? 'font-medium text-red-600' : undefined}>{avail}</bdi>;
      },
    },
    {
      id: 'status',
      header: 'الحالة',
      enableSorting: true,
      cell: ({ row }) => {
        const qty = row.original.quantity;
        const min = row.original.minimumStockLevel;
        // English enum keys: the shared badge resolves variant + Arabic label
        // from these. Passing the Arabic text ('نفذ'/'منخفض'/'متوفر') missed both
        // maps, so all three states rendered identically grey with a ⚠ triangle
        // — the out-of-stock row was indistinguishable from the healthy one.
        if (qty <= 0) return <StatusBadge status="out_of_stock" />;
        if (qty <= min) return <StatusBadge status="low_stock" />;
        return <StatusBadge status="in_stock" />;
      },
    },
    {
      accessorKey: 'minimumStockLevel',
      header: 'الحد الأدنى',
      enableSorting: true,
      meta: { className: NUMERIC },
      cell: ({ row }) => <bdi dir="ltr">{row.original.minimumStockLevel ?? '-'}</bdi>,
    },
    {
      id: 'maintenanceUsage',
      header: 'الاستهلاك (صيانة)',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => {
        const sparePart = sparePartByProductId[row.original.productId];
        if (!sparePart) return <span className="text-muted-foreground">—</span>;
        const usage = usageBySparePartId[sparePart.id];
        if (!usage) return (
          <Link to="/assets/spare-parts" className="text-xs text-emerald-600 hover:underline dark:text-emerald-400">
            قطعة غيار (<bdi dir="ltr">{sparePart.code}</bdi>)
          </Link>
        );
        return (
          <Link to="/assets/spare-parts" className="flex items-center gap-1.5 text-xs text-blue-600 hover:underline dark:text-blue-400" title={`${usage.workOrderCount} أوامر عمل — ${usage.totalUsed} وحدة مستهلكة`}>
            <span className="font-medium tabular-nums">{usage.totalUsed}</span>
            <span className="text-muted-foreground tabular-nums">(<bdi dir="ltr">{usage.workOrderCount}</bdi> أمر)</span>
          </Link>
        );
      },
    } as ColumnDef<StockLevel>,
    ...(canWrite
      ? [{
          id: 'actions',
          header: 'إجراءات',
          cell: ({ row }) => (
            <button
              onClick={() => {
                setMinInput(String(row.original.minimumStockLevel ?? 0));
                setMinError(null);
                setEditingLevel(row.original);
              }}
              className="inline-flex min-h-[44px] items-center text-xs text-blue-600 hover:underline sm:min-h-8"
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
        <Link to="/inventory/movements" className="inline-flex min-h-[44px] items-center text-xs text-blue-600 hover:underline dark:text-blue-400 sm:min-h-8">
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

  return (
    <EntityPageLayout
      title="أرصدة المخزون"
      description="متابعة الكميات المتاحة، المحجوزة للإنتاج، والكميات تحت حد إعادة الطلب عبر المستودعات."
      actions={
        <div className="flex flex-wrap gap-2">
          <Link
            to="/inventory/transfers"
            className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-outline-variant bg-surface-container-lowest px-4 text-label-lg text-foreground transition-colors hover:bg-surface-container"
          >
            تحويل مخزني
          </Link>
          <Link
            to="/inventory/adjustments"
            className="inline-flex min-h-[44px] items-center justify-center rounded-md bg-primary px-4 text-label-lg text-primary-foreground transition-colors hover:bg-primary/90"
          >
            تسوية جردية
          </Link>
        </div>
      }
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في المنتجات..." />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {productFilter && (
          <span className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-1.5 text-xs font-medium">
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
            <button onClick={clearProductFilter} className="shrink-0 text-primary hover:underline" title="إزالة تصفية المنتج">
              ✕ مسح
            </button>
          </span>
        )}
        <button
          onClick={handleLowStockToggle}
          aria-pressed={lowStockOnly}
          className={`rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
            lowStockOnly
              ? 'border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400'
              : 'bg-card hover:bg-accent'
          }`}
        >
          ⚠️ منخفض فقط
        </button>
      </div>
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        // Was `() => {}`: the selector rendered, was keyboard-operable, and
        // silently discarded the choice.
        onPageSizeChange={(size) => { setPageSize(size); setPage(0); setPageCursors({}); }}
      />
      <ConfirmDialog
        open={editingLevel !== null}
        onOpenChange={(open) => { if (!open) { setEditingLevel(null); setMinError(null); } }}
        title="تحديد الحد الأدنى"
        // A5: the record facts used to be one 250-character header sentence. The
        // shared dialog clamps the header now, so it is no longer a dead end, but
        // the facts belong in the scrollable body as a definition list. NOTHING
        // is dropped — every fact the old sentence carried is below, and the
        // header keeps the instruction.
        description={editingLevel
          ? 'أدخل الحد الأدنى الجديد. يُستخدم الحد الأدنى في تنبيهات انخفاض المخزون.'
          : ''}
        onConfirm={handleConfirmMinimum}
        confirmLabel="حفظ"
        isLoading={updateMinimum.isPending}
      >
        <dl className="mb-3 space-y-1 rounded-md border bg-muted/30 p-3 text-sm">
          <div className="flex gap-2">
            <dt className="text-muted-foreground">المنتج</dt>
            <dd className="min-w-0 flex-1 break-words">{editingLevel?.productName || editingLevel?.productId || '—'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">المستودع</dt>
            <dd className="min-w-0 flex-1 break-words">
              {editingLevel?.warehouseId ? (warehouseMap[editingLevel.warehouseId] ?? '—') : '—'}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">الحد الحالي</dt>
            <dd><bdi dir="ltr" className="tabular-nums">{editingLevel?.minimumStockLevel ?? '—'}</bdi></dd>
          </div>
        </dl>
        <label htmlFor="min-stock-input" className="block text-sm font-medium text-muted-foreground">الحد الأدنى</label>
        <input
          id="min-stock-input"
          type="number"
          min={0}
          value={minInput}
          onChange={(e) => { setMinInput(e.target.value); setMinError(null); }}
          className="mt-1.5 block w-full rounded-md border border-input bg-background px-3 py-2 text-sm tabular-nums ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {minError && <p role="alert" className="mt-1.5 text-sm text-destructive">{minError}</p>}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
