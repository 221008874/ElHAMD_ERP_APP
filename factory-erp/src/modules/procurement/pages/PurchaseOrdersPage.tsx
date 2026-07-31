import { useState, useEffect } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { usePurchaseOrderList, useCreatePurchaseOrder, useApprovePurchaseOrder, useSendPurchaseOrder, useCancelPurchaseOrder } from '../hooks/useProcurement';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { PurchaseOrderForm } from '../components/PurchaseOrderForm';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { PurchaseOrder } from '../../../types/firebase/purchase_orders';
import type { PurchaseOrderFormData } from '../../../schemas/purchaseOrderSchema';

const columnHelper = createColumnHelper<PurchaseOrder>();

export default function PurchaseOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');
  const { toast } = useToast();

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
  const { data: listData, isLoading, error, refetch } = usePurchaseOrderList({ cursor, pageSize: 20, status: statusFilter || undefined, search: search || undefined });
  const { data: suppliersData } = useSupplierList({ pageSize: 200 });

  const supplierOptions = (suppliersData?.data ?? []).map((s) => ({
    value: s.id,
    label: `${s.name} (${s.code})`,
  }));

  const createMutation = useCreatePurchaseOrder();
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
    try {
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
      toast({ type: 'success', title: 'تم إنشاء أمر الشراء', description: 'تم إنشاء أمر الشراء بنجاح.' });
      setFormOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء أمر الشراء.' });
    }
  };

  const handleApprove = async () => {
    if (!user || !approveId) return;
    try {
      await approveMutation.mutateAsync({ id: approveId, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تمت الموافقة', description: 'تمت الموافقة على أمر الشراء بنجاح.' });
      setApproveId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشلت الموافقة.' });
    }
  };

  const handleSend = async () => {
    if (!user || !sendId) return;
    try {
      await sendMutation.mutateAsync({ id: sendId, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تم الإرسال', description: 'تم إرسال أمر الشراء للمورد بنجاح.' });
      setSendId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل الإرسال.' });
    }
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    try {
      await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تم الإلغاء', description: 'تم إلغاء أمر الشراء بنجاح.' });
      setCancelId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل الإلغاء.' });
    }
  };

  const isMutationLoading = createMutation.isPending || approveMutation.isPending || sendMutation.isPending || cancelMutation.isPending;

  const columns = [
    columnHelper.accessor('poNumber', { header: 'رقم الأمر', enableSorting: true }),
    columnHelper.accessor('supplierId', { header: 'المورد' }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('total', {
      header: 'الإجمالي',
      cell: (info) => `$${info.getValue().toFixed(2)}`,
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
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive'; disabled?: boolean }> = [];
        if (row.status === 'draft' && canWrite) {
          items.push({ label: 'تعديل', onClick: () => {} /* edit */ });
          items.push({ label: 'موافقة', onClick: () => setApproveId(row.id), disabled: !canApprove });
          items.push({ label: 'إلغاء', onClick: () => setCancelId(row.id), variant: 'destructive' });
        }
        if (row.status === 'approved' && canWrite) {
          items.push({ label: 'إرسال', onClick: () => setSendId(row.id) });
          items.push({ label: 'إلغاء', onClick: () => setCancelId(row.id), variant: 'destructive' });
        }
        if (items.length === 0) return <span className="text-xs text-muted-foreground">-</span>;
        return <ActionsMenu items={items} />;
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
      title="أوامر الشراء"
      description="إنشاء وتتبع أوامر الشراء مع الموردين"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            أمر شراء جديد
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
          <option value="approved">موافق عليه</option>
          <option value="sent">مُرسل</option>
          <option value="partially_received">تم الاستلام جزئياً</option>
          <option value="completed">مكتمل</option>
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
        title="إنشاء أمر شراء"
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
        title="موافقة على أمر الشراء"
        description="هل أنت متأكد من الموافقة على أمر الشراء هذا?"
        onConfirm={handleApprove}
      />

      <ConfirmDialog
        open={!!sendId}
        onOpenChange={() => setSendId(null)}
        title="إرسال أمر الشراء"
        description="تحديد أمر الشراء هذا كمُرسل إلى المورد?"
        onConfirm={handleSend}
      />

      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="إلغاء أمر الشراء"
        description="هل أنت متأكد من إلغاء أمر الشراء هذا?"
        onConfirm={handleCancel}
      />
    </EntityPageLayout>
  );
}
