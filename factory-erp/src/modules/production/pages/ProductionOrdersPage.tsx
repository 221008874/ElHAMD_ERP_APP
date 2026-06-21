import { useState, useEffect } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import {
  useProductionOrderList, useCreateProductionOrder,
  useApproveProductionOrder, useStartProduction,
  useCompleteProduction, useCancelProductionOrder,
  useActiveBoms,
} from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ProductionOrderForm } from '../components/ProductionOrderForm';
import { TextField } from '../../../components/forms';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { ProductionOrder } from '../../../types/firebase/production_orders';
import type { ProductionOrderFormData } from '../../../schemas/productionOrderSchema';

const columnHelper = createColumnHelper<ProductionOrder>();

export default function ProductionOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('production:write');

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [startId, setStartId] = useState<string | null>(null);
  const [completeId, setCompleteId] = useState<string | null>(null);
  const [completeQty, setCompleteQty] = useState<number>(0);
  const [completeWarehouse, setCompleteWarehouse] = useState<string>('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useProductionOrderList({ cursor, pageSize, status: statusFilter || undefined });
  const { data: productsData } = useProductList({ pageSize: 200 });
  const { data: activeBoms } = useActiveBoms();
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });

  const productOptions = (productsData?.data ?? []).map((p) => ({
    value: p.id,
    label: `${p.name} (${p.code})`,
  }));

  const bomOptions = (activeBoms ?? []).map((b) => ({
    value: b.id,
    label: `${b.name} v${b.version}`,
  }));

  const warehouseOptions = (warehousesData?.data ?? []).map((w) => ({
    value: w.id,
    label: w.name,
  }));

  const createMutation = useCreateProductionOrder();
  const approveMutation = useApproveProductionOrder();
  const startMutation = useStartProduction();
  const completeMutation = useCompleteProduction();
  const cancelMutation = useCancelProductionOrder();

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleCreate = async (data: ProductionOrderFormData) => {
    if (!user) return;
    await createMutation.mutateAsync({
      data: {
        productId: data.productId,
        bomId: data.bomId,
        quantity: data.quantity,
        startDate: data.startDate ? new Date(data.startDate) : undefined,
        assignedTo: data.assignedTo || undefined,
        notes: data.notes,
      },
      userId: user.id,
      userEmail: user.email,
    });
    setFormOpen(false);
  };

  const handleApprove = async () => {
    if (!user || !approveId) return;
    await approveMutation.mutateAsync({ id: approveId, userId: user.id, userEmail: user.email });
    setApproveId(null);
  };

  const handleStart = async () => {
    if (!user || !startId) return;
    await startMutation.mutateAsync({ id: startId, userId: user.id, userEmail: user.email });
    setStartId(null);
  };

  const handleComplete = async () => {
    if (!user || !completeId || completeQty <= 0 || !completeWarehouse) return;
    await completeMutation.mutateAsync({
      id: completeId,
      producedQuantity: completeQty,
      warehouseId: completeWarehouse,
      userId: user.id,
      userEmail: user.email,
    });
    setCompleteId(null);
    setCompleteQty(0);
    setCompleteWarehouse('');
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
    setCancelId(null);
  };

  const isMutationLoading = createMutation.isPending || approveMutation.isPending || startMutation.isPending || completeMutation.isPending || cancelMutation.isPending;

  const columns = [
    columnHelper.accessor('orderNumber', { header: 'Order #', enableSorting: true }),
    columnHelper.accessor('quantity', { header: 'Quantity' }),
    columnHelper.accessor('producedQuantity', { header: 'Produced' }),
    columnHelper.accessor('status', {
      header: 'Status',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('createdAt', {
      header: 'Created',
      cell: (info) => {
        const val = info.getValue();
        return val?.toDate ? val.toDate().toLocaleDateString() : '';
      },
    }),
    columnHelper.display({
      id: 'actions',
      header: 'Actions',
      cell: (info) => {
        const row = info.row.original;
        return (
          <div className="flex gap-2">
            {row.status === 'pending' && canWrite && (
              <button onClick={() => setApproveId(row.id)} className="text-xs text-green-600 hover:underline">Approve</button>
            )}
            {row.status === 'approved' && canWrite && (
              <button onClick={() => setStartId(row.id)} className="text-xs text-blue-600 hover:underline">Start</button>
            )}
            {row.status === 'processing' && canWrite && (
              <button
                onClick={() => { setCompleteId(row.id); setCompleteQty(row.quantity); setCompleteWarehouse(''); }}
                className="text-xs text-green-600 hover:underline"
              >
                Complete
              </button>
            )}
            {(row.status === 'pending' || row.status === 'approved' || row.status === 'processing') && canWrite && (
              <button onClick={() => setCancelId(row.id)} className="text-xs text-red-600 hover:underline">Cancel</button>
            )}
          </div>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? -1 : 1,
  });

  const pageCount = listData?.hasMore ? -1 : 1;

  return (
    <EntityPageLayout
      title="Production Orders"
      description="Manage production orders"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            New Production Order
          </button>
        )
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        searchPlaceholder="Search orders..."
      >
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
          className="rounded-md border bg-background px-3 py-1.5 text-sm"
        >
          <option value="">All Status</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="processing">Processing</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <button
          onClick={() => refetch()}
          className="rounded-md border bg-background px-3 py-1.5 text-sm hover:bg-accent"
        >
          Refresh
        </button>
      </TableToolbar>
      <DataTable table={table} isLoading={isLoading} error={error as Error | null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="Create Production Order"
        isLoading={isMutationLoading}
      >
        <ProductionOrderForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
          productOptions={productOptions}
          bomOptions={bomOptions}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!approveId}
        onOpenChange={() => setApproveId(null)}
        title="Approve Production Order"
        description="Are you sure you want to approve this production order?"
        onConfirm={handleApprove}
      />

      <ConfirmDialog
        open={!!startId}
        onOpenChange={() => setStartId(null)}
        title="Start Production"
        description="Are you sure you want to start this production order?"
        onConfirm={handleStart}
      />

      <ConfirmDialog
        open={!!completeId}
        onOpenChange={() => setCompleteId(null)}
        title="Complete Production"
        description="Enter the quantity actually produced and select the warehouse to receive the finished goods."
        onConfirm={handleComplete}
      >
        <div className="mb-4 space-y-3">
          <TextField
            label="Produced Quantity"
            type="number"
            step="any"
            value={completeQty}
            onChange={(e) => setCompleteQty(Number(e.target.value))}
          />
          <select
            value={completeWarehouse}
            onChange={(e) => setCompleteWarehouse(e.target.value)}
            className="flex h-9 w-full rounded-md border bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">Select warehouse...</option>
            {warehouseOptions.map((w) => (
              <option key={w.value} value={w.value}>{w.label}</option>
            ))}
          </select>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="Cancel Production Order"
        description="Are you sure you want to cancel this production order?"
        onConfirm={handleCancel}
        variant="destructive"
      />
    </EntityPageLayout>
  );
}
