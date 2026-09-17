import { useState, useEffect, useMemo, useCallback } from 'react';
import { useReactTable, getCoreRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useTransferList, useCreateTransfer, useApproveTransfer, useCompleteTransfer, useCancelTransfer } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useUserList } from '../../../hooks/useUsers';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { TransferStatusBadge } from '../components/TransferStatusBadge';
import { useToast } from '../../../components/feedback/toast/Toast';
import type { StockTransfer } from '../../../types/firebase/stock_transfers';
import type { TransferItem } from '../../../types/firebase/stock_transfers';

function formatTransferDate(ts: { toDate(): Date } | undefined | null): string {
  if (!ts) return '—';
  try { return ts.toDate().toLocaleDateString('ar-SA'); } catch { return '—'; }
}

export default function StockTransfersPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<'approve' | 'complete' | 'cancel' | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');
  const canCreateTransfer = hasPermission('inventory:transfer');
  const { toast } = useToast();

  const { data: listData, isLoading, error, refetch } = useTransferList({
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    search: search || undefined,
  });

  const createMutation = useCreateTransfer();
  const approveMutation = useApproveTransfer();
  const completeMutation = useCompleteTransfer();
  const cancelMutation = useCancelTransfer();

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });

  const warehouseNameById = useMemo(
    () => new Map((warehousesData?.data ?? []).map((w) => [w.id, w.name] as const)),
    [warehousesData],
  );
  const productById = useMemo(
    () => new Map((productsData?.data ?? []).map((p) => [p.id, p] as const)),
    [productsData],
  );
  const userById = useMemo(
    () => new Map((userList?.data ?? []).map((u) => [u.id, u.displayName] as const)),
    [userList],
  );
  const userByEmail = useMemo(
    () => new Map((userList?.data ?? []).map((u) => [u.email, u.displayName] as const)),
    [userList],
  );

  const warehouseName = useCallback(
    (id: string) => warehouseNameById.get(id) ?? '—',
    [warehouseNameById],
  );

  const resolveUserDisplay = useCallback(
    (raw: string | null | undefined) => {
      if (!raw || !raw.trim()) return '—';
      const byId = userById.get(raw);
      if (byId) return byId;
      if (raw.includes('@')) return userByEmail.get(raw) ?? raw;
      return '—';
    },
    [userById, userByEmail],
  );

  const itemLineLabel = useCallback(
    (item: TransferItem) => {
      const name = item.productName?.trim()
        ? item.productName
        : (productById.get(item.productId)?.name ?? '—');
      const unit = productById.get(item.productId)?.unit;
      return `${name} × ${item.quantity}${unit ? ` ${unit}` : ''}`;
    },
    [productById],
  );

  const describeItems = useCallback(
    (items: TransferItem[]) => (items.length === 0 ? '—' : items.map(itemLineLabel).join('، ')),
    [itemLineLabel],
  );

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
      toast({ type: 'success', title: 'تم إنشاء التحويل', description: `تم إنشاء تحويل المخزون من ${warehouseName(formSourceWarehouse)} إلى ${warehouseName(formDestWarehouse)} بنجاح.` });
      setFormOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء التحويل.' });
    }
  }, [formProductId, formSourceWarehouse, formDestWarehouse, formQuantity, formNotes, user, createMutation, productsData, toast, warehouseName]);

  const handleAction = useCallback(async () => {
    if (!actionId || !actionType) return;
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    try {
      if (actionType === 'approve') await approveMutation.mutateAsync({ id: actionId, userId, userEmail });
      else if (actionType === 'complete') await completeMutation.mutateAsync({ id: actionId, userId, userEmail });
      else if (actionType === 'cancel') await cancelMutation.mutateAsync({ id: actionId, userId, userEmail });
      const target = (listData?.data ?? []).find((t) => t.id === actionId);
      const route = target ? `من ${warehouseName(target.sourceWarehouseId)} إلى ${warehouseName(target.destinationWarehouseId)}` : '';
      toast({ type: 'success', title: 'تمت العملية بنجاح', description: route || undefined });
      setActionId(null);
      setActionType(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشلت العملية.' });
    }
  }, [actionId, actionType, user, approveMutation, completeMutation, cancelMutation, toast, listData, warehouseName]);

  const triggerAction = useCallback((id: string, type: 'approve' | 'complete' | 'cancel') => {
    setActionId(id);
    setActionType(type);
  }, []);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const actionDialogTitle = actionType === 'approve' ? 'موافقة على التحويل'
    : actionType === 'complete' ? 'إكمال التحويل'
    : 'إلغاء التحويل';

  const actionTransfer = useMemo(
    () => (listData?.data ?? []).find((t) => t.id === actionId) ?? null,
    [listData, actionId],
  );
  const actionRoute = actionTransfer
    ? `من ${warehouseName(actionTransfer.sourceWarehouseId)} إلى ${warehouseName(actionTransfer.destinationWarehouseId)}`
    : '';
  const actionItemsSummary = actionTransfer ? describeItems(actionTransfer.items ?? []) : '';

  const actionDialogDescription = actionType === 'approve'
    ? 'هل توافق على تحويل المخزون هذا؟ لن تتحرك الكميات الآن؛ ستُرحّل عند الإكمال.'
    : actionType === 'complete'
      ? 'هل تريد إكمال هذا التحويل؟ سيؤدي الإكمال إلى ترحيل حركات المخزون (خصم من المصدر وإضافة إلى الوجهة).'
      : 'هل تريد إلغاء تحويل المخزون هذا؟ الإلغاء نهائي ولا يمكن التراجع عنه.';

  const detailsTransfer = useMemo(
    () => (listData?.data ?? []).find((t) => t.id === detailsId) ?? null,
    [listData, detailsId],
  );
  const detailsFields: DetailField[] = detailsTransfer ? [
    { label: 'المسار', value: `من ${warehouseName(detailsTransfer.sourceWarehouseId)} إلى ${warehouseName(detailsTransfer.destinationWarehouseId)}` },
    { label: 'الحالة', value: <TransferStatusBadge status={detailsTransfer.status} /> },
    {
      label: 'الأصناف',
      value: (detailsTransfer.items ?? []).length === 0 ? '—' : (
        <div className="space-y-0.5">
          {(detailsTransfer.items ?? []).map((item, idx) => (
            <div key={`${item.productId}-${idx}`}>{itemLineLabel(item)}</div>
          ))}
        </div>
      ),
    },
    { label: 'ملاحظات', value: detailsTransfer.notes?.trim() ? detailsTransfer.notes : '—' },
    { label: 'أنشئ بواسطة', value: resolveUserDisplay(detailsTransfer.createdBy) },
    { label: 'التاريخ', value: formatTransferDate(detailsTransfer.createdAt) },
    ...(detailsTransfer.approvedBy ? [{ label: 'اعتُمد بواسطة', value: resolveUserDisplay(detailsTransfer.approvedBy) }] : []),
    ...(detailsTransfer.completedBy ? [{ label: 'أُكمل بواسطة', value: resolveUserDisplay(detailsTransfer.completedBy) }] : []),
  ] : [];

  const columns = useMemo<ColumnDef<StockTransfer>[]>(() => [
    { accessorKey: 'status', header: 'الحالة', cell: ({ row }) => <TransferStatusBadge status={row.original.status} />, enableSorting: true },
    { accessorKey: 'sourceWarehouseId', header: 'من', cell: ({ row }) => warehouseName(row.original.sourceWarehouseId) },
    { accessorKey: 'destinationWarehouseId', header: 'إلى', cell: ({ row }) => warehouseName(row.original.destinationWarehouseId) },
    {
      id: 'items',
      header: 'العناصر',
      cell: ({ row }) => {
        const items = row.original.items ?? [];
        if (items.length === 0) return <span className="text-muted-foreground">—</span>;
        return (
          <div className="space-y-0.5">
            {items.map((item, idx) => (
              <div key={`${item.productId}-${idx}`} className="text-xs">{itemLineLabel(item)}</div>
            ))}
          </div>
        );
      },
    },
    { accessorKey: 'createdAt', header: 'التاريخ', cell: ({ row }) => formatTransferDate(row.original.createdAt) },
    { accessorKey: 'createdBy', header: 'أنشئ بواسطة', cell: ({ row }) => resolveUserDisplay(row.original.createdBy) },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const transfer = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive'; disabled?: boolean }> = [
          { label: 'عرض', onClick: () => setDetailsId(transfer.id) },
        ];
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
  ], [canWrite, triggerAction, warehouseName, itemLineLabel, resolveUserDisplay]);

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
      actions={canCreateTransfer ?         <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">إنشاء تحويل</button> : undefined}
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
        <p className="text-xs text-muted-foreground">تنبيه: يجب أن يختلف المستودع المصدر عن مستودع الوجهة.</p>
        {productById.get(formProductId)?.unit && (
          <p className="text-xs text-muted-foreground">الوحدة: {productById.get(formProductId)?.unit}</p>
        )}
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
      >
        {actionTransfer && (
          <div className="space-y-1 text-sm">
            <p><span className="text-muted-foreground">المسار: </span>{actionRoute}</p>
            <p><span className="text-muted-foreground">الأصناف: </span>{actionItemsSummary}</p>
          </div>
        )}
      </ConfirmDialog>

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsTransfer ? `تحويل: من ${warehouseName(detailsTransfer.sourceWarehouseId)} إلى ${warehouseName(detailsTransfer.destinationWarehouseId)}` : 'تفاصيل التحويل'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
