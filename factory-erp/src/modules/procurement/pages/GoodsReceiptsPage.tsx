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
    columnHelper.accessor('grNumber', { header: 'رقم الاستلام', enableSorting: true }),
    columnHelper.accessor('purchaseOrderId', { header: 'رقم أمر الشراء' }),
    columnHelper.accessor('warehouseId', { header: 'المستودع' }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      cell: (info) => {
        const val = info.getValue();
        return val?.toDate ? val.toDate().toLocaleDateString() : '';
      },
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        return (
          <div className="flex gap-2">
            <button onClick={() => setDetailsId(row.id)} className="text-xs text-gray-600 hover:underline">عرض</button>
            {row.status === 'draft' && canWrite && (
              <button onClick={() => setPostId(row.id)} className="text-xs text-green-600 hover:underline">ترحيل</button>
            )}
            {row.status === 'draft' && canWrite && (
              <button onClick={() => setCancelId(row.id)} className="text-xs text-red-600 hover:underline">إلغاء</button>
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
    { label: 'رقم الاستلام', value: detailsData.grNumber },
    { label: 'رقم أمر الشراء', value: detailsData.purchaseOrderId },
    { label: 'المستودع', value: detailsData.warehouseId },
    { label: 'الحالة', value: detailsData.status },
    { label: 'تم الاستلام بواسطة', value: detailsData.receivedBy },
    { label: 'العناصر', value: `${detailsData.items?.length ?? 0} عنصر` },
    { label: 'ملاحظات', value: detailsData.notes },
  ] : [];

  return (
    <EntityPageLayout
      title="استلام البضائع"
      description="تسجيل استلام البضائع כנגד أوامر الشراء"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            استلام جديد
          </button>
        )
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
      >
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
          className="rounded-md border bg-background px-3 py-1.5 text-sm"
        >
          <option value="">جميع الحالات</option>
          <option value="draft">مسودة</option>
          <option value="received">تم الاستلام</option>
          <option value="posted">تم الترحيل</option>
          <option value="cancelled">ملغي</option>
        </select>
      </TableToolbar>
      <DataTable table={table} isLoading={isLoading} error={error as Error | null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={20}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="إنشاء استلام بضائع"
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
        title="ترحيل استلام البضائع"
        description="سيقوم الترحيل بتحديث مستويات المخزون وتحديد البضائع كمستلمة. هل تريد المتابعة?"
        onConfirm={handlePost}
      />

      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="إلغاء استلام البضائع"
        description="هل أنت متأكد من إلغاء استلام البضائع هذا?"
        onConfirm={handleCancel}
      />

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title="تفاصيل استلام البضائع"
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
