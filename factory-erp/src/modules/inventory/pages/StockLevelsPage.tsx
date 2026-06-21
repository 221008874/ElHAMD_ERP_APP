import { useState, useEffect, useMemo, useCallback } from 'react';
import { useReactTable, getCoreRowModel, type ColumnDef } from '@tanstack/react-table';
import { useStockLevelList } from '../hooks/useInventory';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import type { StockLevel } from '../../../types/firebase/stock_levels';

export default function StockLevelsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});

  const pageSize = 20;

  const { data: listData, isLoading, error, refetch } = useStockLevelList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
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

  const columns = useMemo<ColumnDef<StockLevel>[]>(() => [
    { accessorKey: 'productName', header: 'Product', enableSorting: true, cell: ({ row }) => row.original.productName || row.original.productId },
    { accessorKey: 'productCode', header: 'Code' },
    { accessorKey: 'quantity', header: 'Quantity', cell: ({ row }) => row.original.quantity },
    { accessorKey: 'reservedQuantity', header: 'Reserved' },
    {
      id: 'available',
      header: 'Available',
      cell: ({ row }) => {
        const avail = row.original.availableQuantity;
        return <span className={avail < 0 ? 'text-red-600 font-medium' : ''}>{avail}</span>;
      },
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => {
        const qty = row.original.quantity;
        const min = row.original.minimumStockLevel;
        if (qty <= 0) return <StatusBadge status="out of stock" />;
        if (qty <= min) return <StatusBadge status="low stock" />;
        return <StatusBadge status="in stock" />;
      },
    },
    {
      accessorKey: 'minimumStockLevel',
      header: 'Min Stock',
      cell: ({ row }) => row.original.minimumStockLevel ?? '-',
    },
  ], []);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  return (
    <EntityPageLayout
      title="Stock Levels"
      description="Product inventory quantities across warehouses"
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="Search products..." />
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />
    </EntityPageLayout>
  );
}
