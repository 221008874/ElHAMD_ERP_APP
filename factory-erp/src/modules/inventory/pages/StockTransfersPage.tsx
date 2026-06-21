import { useState, useEffect, useMemo, useCallback } from 'react';
import { useReactTable, getCoreRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useTransferList, useCreateTransfer, useApproveTransfer, useCompleteTransfer, useCancelTransfer } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { TransferStatusBadge } from '../components/TransferStatusBadge';
import type { StockTransfer } from '../../../types/firebase/stock_transfers';

export default function StockTransfersPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<'approve' | 'complete' | 'cancel' | null>(null);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');

  const { data: listData, isLoading, error, refetch } = useTransferList({
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
  });

  const createMutation = useCreateTransfer();
  const approveMutation = useApproveTransfer();
  const completeMutation = useCompleteTransfer();
  const cancelMutation = useCancelTransfer();

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });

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

  const [formProductId, setFormProductId] = useState('');
  const [formSourceWarehouse, setFormSourceWarehouse] = useState('');
  const [formDestWarehouse, setFormDestWarehouse] = useState('');
  const [formQuantity, setFormQuantity] = useState(1);
  const [formNotes, setFormNotes] = useState('');

  const openCreate = useCallback(() => {
    setFormProductId('');
    setFormSourceWarehouse('');
    setFormDestWarehouse('');
    setFormQuantity(1);
    setFormNotes('');
    setFormOpen(true);
  }, []);

  const handleCreate = useCallback(async () => {
    const product = productsData?.data?.find((p) => p.id === formProductId);
    await createMutation.mutateAsync({
      data: {
        sourceWarehouseId: formSourceWarehouse,
        destinationWarehouseId: formDestWarehouse,
        items: [{
          productId: formProductId,
          productName: product?.name ?? '',
          quantity: formQuantity,
        }],
        notes: formNotes,
      },
      userId: user?.id ?? '',
      userEmail: user?.email ?? '',
    });
    setFormOpen(false);
  }, [formProductId, formSourceWarehouse, formDestWarehouse, formQuantity, formNotes, user, createMutation, productsData]);

  const handleAction = useCallback(async () => {
    if (!actionId || !actionType) return;
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';

    if (actionType === 'approve') await approveMutation.mutateAsync({ id: actionId, userId, userEmail });
    else if (actionType === 'complete') await completeMutation.mutateAsync({ id: actionId, userId, userEmail });
    else if (actionType === 'cancel') await cancelMutation.mutateAsync({ id: actionId, userId, userEmail });

    setActionId(null);
    setActionType(null);
  }, [actionId, actionType, user, approveMutation, completeMutation, cancelMutation]);

  const triggerAction = useCallback((id: string, type: 'approve' | 'complete' | 'cancel') => {
    setActionId(id);
    setActionType(type);
  }, []);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => ({
    value: p.id, label: `${p.code} - ${p.name}`,
  })), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => ({
    value: w.id, label: w.name,
  })), [warehousesData]);

  const actionDialogTitle = actionType === 'approve' ? 'Approve Transfer'
    : actionType === 'complete' ? 'Complete Transfer'
    : 'Cancel Transfer';

  const actionDialogDescription = actionType === 'approve' ? 'Approve this stock transfer?'
    : actionType === 'complete' ? 'Complete this transfer to update stock levels?'
    : 'Cancel this stock transfer?';

  const columns = useMemo<ColumnDef<StockTransfer>[]>(() => [
    { accessorKey: 'status', header: 'Status', cell: ({ row }) => <TransferStatusBadge status={row.original.status} />, enableSorting: true },
    { accessorKey: 'sourceWarehouseId', header: 'From' },
    { accessorKey: 'destinationWarehouseId', header: 'To' },
    {
      id: 'items',
      header: 'Items',
      cell: ({ row }) => row.original.items.length,
    },
    { accessorKey: 'createdBy', header: 'Created By' },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const transfer = row.original;
        if (transfer.status === 'draft') {
          return (
            <div className="flex justify-end gap-1">
              <button onClick={() => triggerAction(transfer.id, 'approve')} className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950">Approve</button>
              <button onClick={() => triggerAction(transfer.id, 'cancel')} className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs text-destructive hover:bg-destructive/10">Cancel</button>
            </div>
          );
        }
        if (transfer.status === 'approved') {
          return (
            <div className="flex justify-end gap-1">
              <button onClick={() => triggerAction(transfer.id, 'complete')} className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950">Complete</button>
              <button onClick={() => triggerAction(transfer.id, 'cancel')} className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs text-destructive hover:bg-destructive/10">Cancel</button>
            </div>
          );
        }
        return <span className="text-xs text-muted-foreground">-</span>;
      },
    },
  ], [triggerAction]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const mutationLoading = approveMutation.isPending || completeMutation.isPending || cancelMutation.isPending;

  return (
    <EntityPageLayout
      title="Stock Transfers"
      description="Transfer stock between warehouses"
      actions={canWrite ? <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Create Transfer</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="Search transfers..." />
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="Create Stock Transfer"
        onSave={handleCreate}
        isLoading={createMutation.isPending}
      >
        <SelectField label="Source Warehouse" options={warehouseOptions} value={formSourceWarehouse} onChange={(e) => setFormSourceWarehouse(e.target.value)} placeholder="Select source warehouse" />
        <SelectField label="Destination Warehouse" options={warehouseOptions} value={formDestWarehouse} onChange={(e) => setFormDestWarehouse(e.target.value)} placeholder="Select destination warehouse" />
        <SelectField label="Product" options={productOptions} value={formProductId} onChange={(e) => setFormProductId(e.target.value)} placeholder="Select product" />
        <TextField label="Quantity" type="number" min={1} value={formQuantity} onChange={(e) => setFormQuantity(Number(e.target.value))} />
        <TextAreaField label="Notes" value={formNotes} onChange={(e) => setFormNotes(e.target.value)} placeholder="Transfer notes" />
      </FormDialog>

      <ConfirmDialog
        open={!!actionId}
        onOpenChange={() => { setActionId(null); setActionType(null); }}
        title={actionDialogTitle}
        description={actionDialogDescription}
        variant={actionType === 'cancel' ? 'destructive' : undefined}
        confirmLabel={actionType === 'approve' ? 'Approve' : actionType === 'complete' ? 'Complete' : 'Cancel'}
        onConfirm={handleAction}
        isLoading={mutationLoading}
      />
    </EntityPageLayout>
  );
}
