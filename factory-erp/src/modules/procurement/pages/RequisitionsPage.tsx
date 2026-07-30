import { useState, useEffect } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { useRequisitionList, useCreateRequisition, useSubmitRequisition, useApproveRequisition, useRejectRequisition, useCancelRequisition } from '../hooks/useProcurement';
import { useProductList } from '../../../hooks/useProducts';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { RequisitionForm } from '../components/RequisitionForm';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { PurchaseRequisition } from '../../../types/firebase/purchase_requisitions';
import type { RequisitionFormData } from '../../../schemas/requisitionSchema';

const columnHelper = createColumnHelper<PurchaseRequisition>();

export default function RequisitionsPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [submitId, setSubmitId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useRequisitionList({ cursor, pageSize: 20, status: statusFilter || undefined, search: search || undefined });
  const { data: productsData } = useProductList({ pageSize: 500 });

  const createMutation = useCreateRequisition();
  const submitMutation = useSubmitRequisition();
  const approveMutation = useApproveRequisition();
  const rejectMutation = useRejectRequisition();
  const cancelMutation = useCancelRequisition();

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleCreate = async (data: RequisitionFormData) => {
    if (!user) return;
    await createMutation.mutateAsync({ data, userId: user.id, userEmail: user.email });
    setFormOpen(false);
  };

  const handleSubmit = async () => {
    if (!user || !submitId) return;
    await submitMutation.mutateAsync({ id: submitId, userId: user.id, userEmail: user.email });
    setSubmitId(null);
  };

  const handleApprove = async () => {
    if (!user || !approveId) return;
    await approveMutation.mutateAsync({ id: approveId, userId: user.id, userEmail: user.email });
    setApproveId(null);
  };

  const handleReject = async (id: string) => {
    if (!user) return;
    await rejectMutation.mutateAsync({ id, userId: user.id, userEmail: user.email, reason: 'Rejected' });
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
    setCancelId(null);
  };

  const isMutationLoading = createMutation.isPending || submitMutation.isPending || approveMutation.isPending || rejectMutation.isPending || cancelMutation.isPending;

  const productOptions = (productsData?.data ?? []).map((p) => ({
    value: p.id,
    label: `${p.code} - ${p.name}`,
  }));

  const columns = [
    columnHelper.accessor('prNumber', { header: 'رقم الطلب', enableSorting: true }),
    columnHelper.accessor('requestedBy', { header: 'طلب بواسطة' }),
    columnHelper.accessor('department', { header: 'القسم' }),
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
            {row.status === 'draft' && canWrite && (
              <>
                <button onClick={() => setSubmitId(row.id)} className="text-xs text-blue-600 hover:underline">إرسال</button>
                <button onClick={() => handleCancel()} className="text-xs text-red-600 hover:underline">إلغاء</button>
              </>
            )}
            {row.status === 'submitted' && canApprove && (
              <>
                <button onClick={() => setApproveId(row.id)} className="text-xs text-green-600 hover:underline">موافقة</button>
                <button onClick={() => handleReject(row.id)} className="text-xs text-red-600 hover:underline">رفض</button>
              </>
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
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? -1 : 1;

  return (
    <EntityPageLayout
      title="طلبات الشراء"
      description="إنشاء وإدارة طلبات الشراء"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            طلب شراء جديد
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
          <option value="submitted">مُرسل</option>
          <option value="approved">موافق عليه</option>
          <option value="rejected">مرفوض</option>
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
        title="إنشاء طلب شراء"
        isLoading={isMutationLoading}
      >
        <RequisitionForm onSave={handleCreate} isLoading={isMutationLoading} productOptions={productOptions} products={productsData?.data ?? []} />
      </FormDialog>

      <ConfirmDialog
        open={!!submitId}
        onOpenChange={() => setSubmitId(null)}
        title="إرسال طلب الشراء"
        description="هل أنت متأكد من إرسال هذا الطلب؟"
        onConfirm={handleSubmit}
      />

      <ConfirmDialog
        open={!!approveId}
        onOpenChange={() => setApproveId(null)}
        title="موافقة على طلب الشراء"
        description="هل أنت متأكد من الموافقة على هذا الطلب?"
        onConfirm={handleApprove}
      />

      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="إلغاء طلب الشراء"
        description="هل أنت متأكد من إلغاء هذا الطلب?"
        onConfirm={handleCancel}
      />
    </EntityPageLayout>
  );
}
