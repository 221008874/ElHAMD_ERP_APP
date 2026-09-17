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
import { useAuthStore } from '../../../stores/authStore';
import type { StockLevel } from '../../../types/firebase/stock_levels';
import { applyProductIdFilter } from '../lib/stockLevelFilters';

export default function StockLevelsPage() {
  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link readers (same pattern as BomsPage): seed the
  // existing search state from ?search=, and isolate one product from
  // ?productId= (exact client-side match — the server query only supports a
  // productName prefix search, so it cannot isolate a product by id).
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [productFilter, setProductFilter] = useState(() => searchParams.get('productId') ?? '');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [editingLevel, setEditingLevel] = useState<StockLevel | null>(null);
  const [minInput, setMinInput] = useState('');
  const [minError, setMinError] = useState<string | null>(null);

  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');
  const updateMinimum = useUpdateStockMinimum();

  const pageSize = 20;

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
    setLowStockOnly((prev) => !prev);
    setPage(0);
    setPageCursors({});
  }, []);

  const columns = useMemo<ColumnDef<StockLevel>[]>(() => [
    { accessorKey: 'productName', header: 'المنتج', enableSorting: true, cell: ({ row }) => row.original.productName || row.original.productId },
    { accessorKey: 'productCode', header: 'الكود', enableSorting: true },
    {
      id: 'warehouse',
      header: 'المستودع',
      enableSorting: true,
      cell: ({ row }) => warehouseMap[row.original.warehouseId] ?? '—',
    },
    { accessorKey: 'quantity', header: 'الكمية', enableSorting: true, cell: ({ row }) => row.original.quantity },
    { accessorKey: 'reservedQuantity', header: 'محجوز', enableSorting: true },
    {
      id: 'available',
      header: 'متاح',
      enableSorting: true,
      cell: ({ row }) => {
        const avail = row.original.availableQuantity;
        return <span className={avail < 0 ? 'text-red-600 font-medium' : ''}>{avail}</span>;
      },
    },
    {
      id: 'status',
      header: 'الحالة',
      enableSorting: true,
      cell: ({ row }) => {
        const qty = row.original.quantity;
        const min = row.original.minimumStockLevel;
        if (qty <= 0) return <StatusBadge status="نفذ" />;
        if (qty <= min) return <StatusBadge status="منخفض" />;
        return <StatusBadge status="متوفر" />;
      },
    },
    {
      accessorKey: 'minimumStockLevel',
      header: 'الحد الأدنى',
      enableSorting: true,
      cell: ({ row }) => row.original.minimumStockLevel ?? '-',
    },
    {
      id: 'maintenanceUsage',
      header: 'الاستهلاك (صيانة)',
      enableSorting: true,
      cell: ({ row }) => {
        const sparePart = sparePartByProductId[row.original.productId];
        if (!sparePart) return <span className="text-muted-foreground">—</span>;
        const usage = usageBySparePartId[sparePart.id];
        if (!usage) return (
          <Link to="/assets/spare-parts" className="text-xs text-emerald-600 hover:underline dark:text-emerald-400">
            قطعة غيار ({sparePart.code})
          </Link>
        );
        return (
          <Link to="/assets/spare-parts" className="flex items-center gap-1.5 text-xs text-blue-600 hover:underline dark:text-blue-400" title={`${usage.workOrderCount} أوامر عمل — ${usage.totalUsed} وحدة مستهلكة`}>
            <span className="font-medium">{usage.totalUsed}</span>
            <span className="text-muted-foreground">({usage.workOrderCount} أمر)</span>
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
              className="text-xs text-blue-600 hover:underline"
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
        <Link to="/inventory/movements" className="text-xs text-blue-600 hover:underline dark:text-blue-400">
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

  const table = useReactTable({
    data: displayedRows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const handleConfirmMinimum = () => {
    if (!editingLevel) return;
    const value = Number(minInput);
    if (!Number.isFinite(value) || value < 0) {
      setMinError('الرجاء إدخال رقم صحيح لا يقل عن صفر.');
      return;
    }
    setMinError(null);
    updateMinimum.mutate({ id: editingLevel.id, minimum: value });
    setEditingLevel(null);
  };

  return (
    <EntityPageLayout
      title="مستويات المخزون"
      description="كميات المخزون عبر المستودعات"
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في المنتجات..." />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {productFilter && (
          <span className="inline-flex items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-1.5 text-xs font-medium">
            تصفية المنتج: {search || productFilter}
            <button onClick={() => setProductFilter('')} className="text-primary hover:underline" title="إزالة تصفية المنتج">
              ✕ مسح
            </button>
          </span>
        )}
        <button
          onClick={handleLowStockToggle}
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
        onPageSizeChange={() => {}}
      />
      <ConfirmDialog
        open={editingLevel !== null}
        onOpenChange={(open) => { if (!open) { setEditingLevel(null); setMinError(null); } }}
        title="تحديد الحد الأدنى"
        description={editingLevel ? `${editingLevel.productName || editingLevel.productId} — المستودع: ${editingLevel.warehouseId ? (warehouseMap[editingLevel.warehouseId] ?? '—') : '—'} — الحد الحالي: ${editingLevel.minimumStockLevel ?? '—'} — أدخل الحد الأدنى الجديد. يُستخدم الحد الأدنى في تنبيهات انخفاض المخزون.` : ''}
        onConfirm={handleConfirmMinimum}
        confirmLabel="حفظ"
        isLoading={updateMinimum.isPending}
      >
        <label className="block text-sm font-medium text-muted-foreground">الحد الأدنى</label>
        <input
          type="number"
          min={0}
          value={minInput}
          onChange={(e) => { setMinInput(e.target.value); setMinError(null); }}
          className="mt-1.5 block w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {minError && <p role="alert" className="mt-1.5 text-sm text-destructive">{minError}</p>}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
