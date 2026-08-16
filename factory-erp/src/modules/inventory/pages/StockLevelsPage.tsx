import { useState, useEffect, useMemo, useCallback } from 'react';
import { useReactTable, getCoreRowModel, type ColumnDef } from '@tanstack/react-table';
import { useStockLevelList, useUpdateStockMinimum } from '../hooks/useInventory';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import type { StockLevel } from '../../../types/firebase/stock_levels';

export default function StockLevelsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [editingLevel, setEditingLevel] = useState<StockLevel | null>(null);
  const [minInput, setMinInput] = useState('');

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
    { accessorKey: 'productCode', header: 'الكود' },
    { accessorKey: 'quantity', header: 'الكمية', cell: ({ row }) => row.original.quantity },
    { accessorKey: 'reservedQuantity', header: 'محجوز' },
    {
      id: 'available',
      header: 'متاح',
      cell: ({ row }) => {
        const avail = row.original.availableQuantity;
        return <span className={avail < 0 ? 'text-red-600 font-medium' : ''}>{avail}</span>;
      },
    },
    {
      id: 'status',
      header: 'الحالة',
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
      cell: ({ row }) => row.original.minimumStockLevel ?? '-',
    },
    ...(canWrite
      ? [{
          id: 'actions',
          header: 'إجراءات',
          cell: ({ row }) => (
            <button
              onClick={() => {
                setMinInput(String(row.original.minimumStockLevel ?? 0));
                setEditingLevel(row.original);
              }}
              className="text-xs text-blue-600 hover:underline"
            >
              تحديد
            </button>
          ),
        } as ColumnDef<StockLevel>]
      : []),
  ], [canWrite]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const handleConfirmMinimum = () => {
    if (!editingLevel) return;
    const value = Number(minInput);
    if (!Number.isFinite(value) || value < 0) return;
    updateMinimum.mutate({ id: editingLevel.id, minimum: value });
    setEditingLevel(null);
  };

  return (
    <EntityPageLayout
      title="مستويات المخزون"
      description="كميات المخزون عبر المستودعات"
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في المنتجات..." />
      <div className="mb-3 flex items-center gap-2">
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
        onOpenChange={(open) => { if (!open) setEditingLevel(null); }}
        title="تحديد الحد الأدنى"
        description={editingLevel ? `${editingLevel.productName || editingLevel.productId} — أدخل الحد الأدنى للمخزون` : ''}
        onConfirm={handleConfirmMinimum}
        confirmLabel="حفظ"
        isLoading={updateMinimum.isPending}
      >
        <label className="block text-sm font-medium text-muted-foreground">الحد الأدنى</label>
        <input
          type="number"
          min={0}
          value={minInput}
          onChange={(e) => setMinInput(e.target.value)}
          className="mt-1.5 block w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
