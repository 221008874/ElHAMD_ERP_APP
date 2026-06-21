import { useState, useEffect } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { useGoodsReceiptList, useGoodsReceiptById, useCreateGoodsReceipt, usePostGoodsReceipt, useCancelGoodsReceipt } from '../hooks/useProcurement';
import { usePurchaseOrderList } from '../hooks/useProcurement';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { GoodsReceiptForm } from '../components/GoodsReceiptForm';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { GoodsReceipt } from '../../../types/firebase/goods_receipts';
import type { GoodsReceiptFormData } from '../../../schemas/goodsReceiptSchema';

const columnHelper = createColumnHelper<GoodsReceipt>();

export default function GoodsReceiptsPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [postId, setPostId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useGoodsReceiptList({ cursor, pageSize: 20, status: statusFilter || undefined });
  const { data: poData } = usePurchaseOrderList({ pageSize: 200 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });
  const { data: detailsData } = useGoodsReceiptById(detailsId);

  const purchaseOrderOptions = (poData?.data ?? []).map((po) => ({
    value: po.id,
    label: po.poNumber,
  }));

  const warehouseOptions = (warehousesData?.data ?? []).map((w) => ({
    value: w.id,
    label: w.name,
  }));

  const createMutation = useCreateGoodsReceipt();
  const postMutation = usePostGoodsReceipt();
  const cancelMutation = useCancelGoodsReceipt();

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleCreate = async (data: GoodsReceiptFormData) => {
    if (!user) return;
    await createMutation.mutateAsync({
      data: {
        purchaseOrderId: data.purchaseOrderId,
        warehouseId: data.warehouseId,
        receivedBy: user.id,
        items: data.items,
        notes: data.notes,
      },
      userId: user.id,
      userEmail: user.email,
    });
    setFormOpen(false);
  };

  const handlePost = async () => {
    if (!user || !postId) return;
    await postMutation.mutateAsync({ id: postId, userId: user.id, userEmail: user.email });
    setPostId(null);
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
    setCancelId(null);
  };

  const isMutationLoading = createMutation.isPending || postMutation.isPending || cancelMutation.isPending;

  const columns = [
    columnHelper.accessor('grNumber', { header: 'GR Number', enableSorting: true }),
    columnHelper.accessor('purchaseOrderId', { header: 'PO ID' }),
    columnHelper.accessor('warehouseId', { header: 'Warehouse' }),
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
            <button onClick={() => setDetailsId(row.id)} className="text-xs text-gray-600 hover:underline">View</button>
            {row.status === 'draft' && canWrite && (
              <button onClick={() => setPostId(row.id)} className="text-xs text-green-600 hover:underline">Post</button>
            )}
            {row.status === 'draft' && canWrite && (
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

  const detailsFields = detailsData ? [
    { label: 'GR Number', value: detailsData.grNumber },
    { label: 'PO ID', value: detailsData.purchaseOrderId },
    { label: 'Warehouse', value: detailsData.warehouseId },
    { label: 'Status', value: detailsData.status },
    { label: 'Received By', value: detailsData.receivedBy },
    { label: 'Items', value: `${detailsData.items?.length ?? 0} items` },
    { label: 'Notes', value: detailsData.notes },
  ] : [];

  return (
    <EntityPageLayout
      title="Goods Receipts"
      description="Manage goods receipts"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            New Goods Receipt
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
            <option value="received">Received</option>
            <option value="posted">Posted</option>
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
        title="Create Goods Receipt"
        isLoading={isMutationLoading}
      >
        <GoodsReceiptForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
          purchaseOrderOptions={purchaseOrderOptions}
          warehouseOptions={warehouseOptions}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!postId}
        onOpenChange={() => setPostId(null)}
        title="Post Goods Receipt"
        message="Posting will update inventory stock levels and mark the goods as received. Continue?"
        onConfirm={handlePost}
      />

      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="Cancel Goods Receipt"
        message="Are you sure you want to cancel this goods receipt?"
        onConfirm={handleCancel}
      />

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title="Goods Receipt Details"
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
