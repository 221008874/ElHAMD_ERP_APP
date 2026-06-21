import { useState, useEffect } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { usePurchaseOrderList, useCreatePurchaseOrder, useCreatePurchaseOrderFromRequisition, useApprovePurchaseOrder, useSendPurchaseOrder, useCancelPurchaseOrder } from '../hooks/useProcurement';
import { useProductList } from '../../../hooks/useProducts';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { useRequisitionList } from '../hooks/useProcurement';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { PurchaseOrderForm } from '../components/PurchaseOrderForm';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { PurchaseOrder } from '../../../types/firebase/purchase_orders';
import type { PurchaseOrderFormData } from '../../../schemas/purchaseOrderSchema';

const columnHelper = createColumnHelper<PurchaseOrder>();

export default function PurchaseOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [sendId, setSendId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = usePurchaseOrderList({ cursor, pageSize: 20, status: statusFilter || undefined });
  const { data: suppliersData } = useSupplierList({ pageSize: 200 });

  const supplierOptions = (suppliersData?.data ?? []).map((s) => ({
    value: s.id,
    label: `${s.name} (${s.code})`,
  }));

  const createMutation = useCreatePurchaseOrder();
  const createFromReqMutation = useCreatePurchaseOrderFromRequisition();
  const approveMutation = useApprovePurchaseOrder();
  const sendMutation = useSendPurchaseOrder();
  const cancelMutation = useCancelPurchaseOrder();

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleCreate = async (data: PurchaseOrderFormData) => {
    if (!user) return;
    const subtotal = data.items.reduce((s, i) => s + i.totalPrice, 0);
    await createMutation.mutateAsync({
      data: {
        supplierId: data.supplierId,
        requisitionId: data.requisitionId || undefined,
        items: data.items,
        subtotal,
        tax: 0,
        total: subtotal,
        expectedDelivery: data.expectedDelivery ? new Date(data.expectedDelivery) : undefined,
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

  const handleSend = async () => {
    if (!user || !sendId) return;
    await sendMutation.mutateAsync({ id: sendId, userId: user.id, userEmail: user.email });
    setSendId(null);
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
    setCancelId(null);
  };

  const isMutationLoading = createMutation.isPending || approveMutation.isPending || sendMutation.isPending || cancelMutation.isPending;

  const columns = [
    columnHelper.accessor('poNumber', { header: 'PO Number', enableSorting: true }),
    columnHelper.accessor('supplierId', { header: 'Supplier ID' }),
    columnHelper.accessor('status', {
      header: 'Status',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('total', {
      header: 'Total',
      cell: (info) => `$${info.getValue().toFixed(2)}`,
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
            {row.status === 'draft' && canWrite && (
              <button onClick={() => {} /* edit */} className="text-xs text-blue-600 hover:underline">Edit</button>
            )}
            {row.status === 'draft' && canApprove && (
              <button onClick={() => setApproveId(row.id)} className="text-xs text-green-600 hover:underline">Approve</button>
            )}
            {row.status === 'approved' && canWrite && (
              <button onClick={() => setSendId(row.id)} className="text-xs text-blue-600 hover:underline">Send</button>
            )}
            {(row.status === 'draft' || row.status === 'approved') && canWrite && (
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
    getPaginationRowModel: getPaginationRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? -1 : 1,
  });

  const pageCount = listData?.hasMore ? -1 : 1;

  return (
    <EntityPageLayout
      title="Purchase Orders"
      description="Manage purchase orders"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            New Purchase Order
          </button>
        )
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        onRefresh={refetch}
        filters={
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
            className="rounded-md border bg-background px-3 py-1.5 text-sm"
          >
            <option value="">All Status</option>
            <option value="draft">Draft</option>
            <option value="approved">Approved</option>
            <option value="sent">Sent</option>
            <option value="partially_received">Partially Received</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        }
      />
      <DataTable table={table} isLoading={isLoading} error={error as Error | null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        onPageChange={setPage}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="Create Purchase Order"
        isLoading={isMutationLoading}
      >
        <PurchaseOrderForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
          supplierOptions={supplierOptions}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!approveId}
        onOpenChange={() => setApproveId(null)}
        title="Approve Purchase Order"
        message="Are you sure you want to approve this purchase order?"
        onConfirm={handleApprove}
      />

      <ConfirmDialog
        open={!!sendId}
        onOpenChange={() => setSendId(null)}
        title="Send Purchase Order"
        message="Mark this purchase order as sent to supplier?"
        onConfirm={handleSend}
      />

      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="Cancel Purchase Order"
        message="Are you sure you want to cancel this purchase order?"
        onConfirm={handleCancel}
      />
    </EntityPageLayout>
  );
}
