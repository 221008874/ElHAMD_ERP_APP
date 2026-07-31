import { useState, useEffect, useMemo, useCallback } from 'react';
import { useReactTable, getCoreRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useTransferList, useCreateTransfer, useApproveTransfer, useCompleteTransfer, useCancelTransfer } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { TransferStatusBadge } from '../components/TransferStatusBadge';
import { useToast } from '../../../components/feedback/toast/Toast';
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

  } = useToast();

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

  const handleCreateSuccess = useCallback(() => {
    toast({ type: 'success', title: 'تم إنشاء التحويل', description: 'تم إنشاء تحويل المخزون بنجاح.' });
  }, [toast]);

  const handleApproveSuccess = useCallback(() => {
    toast({ type: 'success', title: 'تمت الموافقة', description: 'تمت الموافقة على التحويل بنجاح.' });
  }, [toast]);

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
    try {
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
      toast({ type: 'success', title: 'تم إنشاء التحويل', description: 'تم إنشاء تحويل المخزون بنجاح.' });
      setFormOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء التحويل.' });
    }
  }, [formProductId, formSourceWarehouse, formDestWarehouse, formQuantity, formNotes, user, createMutation, productsData, toast]);

  const handleAction = useCallback(async () => {
    if (!actionId || !actionType) return;
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    try {
      if (actionType === 'approve') await approveMutation.mutateAsync({ id: actionId, userId, userEmail });
      else if (actionType === 'complete') await completeMutation.mutateAsync({ id: actionId, userId, userEmail });
      else if (actionType === 'cancel') await cancelMutation.mutateAsync({ id: actionId, userId, userEmail });
      toast({ type: 'success', title: 'تمت العملية بنجاح' });
      setActionId(null);
      setActionType(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشلت العملية.' });
    }
  }, [actionId, actionType, user, approveMutation, completeMutation, cancelMutation, toast]);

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

  const actionDialogTitle = actionType === 'approve' ? 'موافقة على التحويل'
    : actionType === 'complete' ? 'إكمال التحويل'
    : 'إلغاء التحويل';

  const actionDialogDescription = actionType === 'approve' ? 'هل توافق على تحويل المخزون هذا؟'
    : actionType === 'complete' ? 'هل تريد إكمال هذا التحويل لتحديث المخزون؟'
    : 'هل تريد إلغاء تحويل المخزون هذا؟';

  const columns = useMemo<ColumnDef<StockTransfer>[]>(() => [
    { accessorKey: 'status', header: 'الحالة', cell: ({ row }) => <TransferStatusBadge status={row.original.status} />, enableSorting: true },
    { accessorKey: 'sourceWarehouseId', header: 'من' },
    { accessorKey: 'destinationWarehouseId', header: 'إلى' },
    {
      id: 'items',
      header: 'العناصر',
      cell: ({ row }) => row.original.items.length,
    },
    { accessorKey: 'createdBy', header: 'أنشئ بواسطة' },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const transfer = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive'; disabled?: boolean }> = [];
        if (transfer.status === 'draft' && canWrite) {
          items.push({ label: 'موافقة', onClick: () => triggerAction(transfer.id, 'approve') });
          items.push({ label: 'إلغاء', onClick: () => triggerAction(transfer.id, 'cancel'), variant: 'destructive' });
        }
        if (transfer.status === 'approved' && canWrite) {
          items.push({ label: 'إكمال', onClick: () => triggerAction(transfer.id, 'complete') });
          items.push({ label: 'إلغاء', onClick: () => triggerAction(transfer.id, 'cancel'), variant: 'destructive' });
        }
        if (items.length === 0) return <span className="text-xs text-muted-foreground">-</span>;
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, triggerAction]);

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
      title="تحويلات المخزون"
      description="تحويل المخزون بين المستودعات"
      actions={canWrite ?         <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">إنشاء تحويل</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في التحويلات..." />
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
        title="إنشاء تحويل مخزون"
        onSave={handleCreate}
        isLoading={createMutation.isPending}
      >
        <SelectField label="المستودع المصدر" options={warehouseOptions} value={formSourceWarehouse} onChange={(e) => setFormSourceWarehouse(e.target.value)} placeholder="اختر المستودع المصدر" />
        <SelectField label="المستودع الوجهة" options={warehouseOptions} value={formDestWarehouse} onChange={(e) => setFormDestWarehouse(e.target.value)} placeholder="اختر المستودع الوجهة" />
        <SelectField label="المنتج" options={productOptions} value={formProductId} onChange={(e) => setFormProductId(e.target.value)} placeholder="اختر المنتج" />
        <TextField label="الكمية" type="number" min={1} value={formQuantity} onChange={(e) => setFormQuantity(Number(e.target.value))} />
        <TextAreaField label="ملاحظات" value={formNotes} onChange={(e) => setFormNotes(e.target.value)} placeholder="ملاحظات التحويل" />
      </FormDialog>

      <ConfirmDialog
        open={!!actionId}
        onOpenChange={() => { setActionId(null); setActionType(null); }}
        title={actionDialogTitle}
        description={actionDialogDescription}
        variant={actionType === 'cancel' ? 'destructive' : undefined}
        confirmLabel={actionType === 'approve' ? 'موافقة' : actionType === 'complete' ? 'إكمال' : 'إلغاء'}
        onConfirm={handleAction}
        isLoading={mutationLoading}
      />
    </EntityPageLayout>
  );
}
