import { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useGoodsReceiptList, useGoodsReceiptById, useCreateGoodsReceipt, usePostGoodsReceipt, useCancelGoodsReceipt } from '../hooks/useProcurement';
import { usePurchaseOrderList } from '../hooks/useProcurement';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useProductList } from '../../../hooks/useProducts';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { GoodsReceiptForm } from '../components/GoodsReceiptForm';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { GoodsReceipt } from '../../../types/firebase/goods_receipts';
import type { GoodsReceiptFormData } from '../../../schemas/goodsReceiptSchema';

const columnHelper = createColumnHelper<GoodsReceipt>();

export default function GoodsReceiptsPage() {
  const { user, hasPermission } = useAuthStore();
  const { toast } = useToast();
  const canWrite = hasPermission('procurement:write');
  const [searchParams] = useSearchParams();
  const preselectedPOId = searchParams.get('purchaseOrderId') ?? '';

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
  const { data: listData, isLoading, error, refetch } = useGoodsReceiptList({ cursor, pageSize: 20, status: statusFilter || undefined, search: search || undefined });
  const { data: poData } = usePurchaseOrderList({ pageSize: 200 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: detailsData } = useGoodsReceiptById(detailsId);

  const canCreateAgainst = (status: string | undefined) => status === 'sent' || status === 'partially_received';

  const purchaseOrderOptions = (poData?.data ?? [])
    .filter((po) => canCreateAgainst(po.status))
    .map((po) => ({
      value: po.id,
      label: po.poNumber,
    }));

  // Only auto-open/prefill when the preselected PO exists AND is GR-eligible. Otherwise the
  // form would submit a PO that `createGoodsReceipt` rejects ("sent purchase order" guard).
  const preselectedPO = poData?.data.find((po) => po.id === preselectedPOId && canCreateAgainst(po.status));
  const validPreselectedPOId = preselectedPO?.id ?? '';

  useEffect(() => {
    if (preselectedPOId && poData && preselectedPO && !formOpen) {
      setFormOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poData, preselectedPOId]);

  const warehouseOptions = (warehousesData?.data ?? []).map((w) => ({
    value: w.id,
    label: w.name,
  }));

  const productOptions = (productsData?.data ?? []).map((p) => ({
    value: p.id,
    label: `${p.name} (${p.code})`,
  }));

  const poNumberMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const po of poData?.data ?? []) m.set(po.id, po.poNumber);
    return m;
  }, [poData?.data]);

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
    try {
      await postMutation.mutateAsync({ id: postId, userId: user.id, userEmail: user.email });
      setPostId(null);
    } catch (e) {
      // Surface rejections (e.g. the open-NCR guard) as a toast — otherwise
      // the dialog just sits open with zero user-visible signal.
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل ترحيل الاستلام.' });
    }
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    try {
      await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
      setCancelId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إلغاء الاستلام.' });
    }
  };

  const isMutationLoading = createMutation.isPending || postMutation.isPending || cancelMutation.isPending;

  const columns = [
    columnHelper.accessor('grNumber', { header: 'رقم الاستلام', enableSorting: true }),
    columnHelper.accessor('purchaseOrderId', {
      header: 'رقم أمر الشراء',
      cell: (info) => {
        const id = info.getValue();
        const poNum = poNumberMap.get(id);
        return poNum ? (
          <Link to="/procurement/purchase-orders" className="text-primary hover:underline text-xs">{poNum}</Link>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
    }),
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
              <button onClick={() => setPostId(row.id)} className="text-xs text-green-700 dark:text-green-400 hover:underline">ترحيل</button>
            )}
            {row.status === 'draft' && canWrite && (
              <button onClick={() => setCancelId(row.id)} className="text-xs text-red-600 hover:underline">إلغاء</button>
            )}
            {row.status === 'posted' && (
              <Link
                to={`/inventory/movements?referenceId=${encodeURIComponent(row.grNumber)}`}
                className="text-xs text-primary hover:underline"
              >
                عرض تأثير المخزون
              </Link>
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

  const poMap = useMemo(() => {
    const m: Record<string, string> = {};
    (poData?.data ?? []).forEach((p) => { m[p.id] = p.poNumber; });
    return m;
  }, [poData]);
  const whMap2 = useMemo(() => {
    const m: Record<string, string> = {};
    (warehousesData?.data ?? []).forEach((w) => { m[w.id] = w.name; });
    return m;
  }, [warehousesData]);
  const detailsFields = detailsData ? [
    { label: 'رقم الاستلام', value: detailsData.grNumber },
    { label: 'رقم أمر الشراء', value: poMap[detailsData.purchaseOrderId] ?? detailsData.purchaseOrderId.slice(0, 8) },
    { label: 'المستودع', value: whMap2[detailsData.warehouseId] ?? detailsData.warehouseId.slice(0, 8) },
    { label: 'الحالة', value: detailsData.status },
    { label: 'تم الاستلام بواسطة', value: detailsData.receivedBy },
    { label: 'العناصر', value: `${detailsData.items?.length ?? 0} عنصر` },
    { label: 'ملاحظات', value: detailsData.notes || '—' },
  ] : [];

  return (
    <PageTemplate<GoodsReceipt>
      title="استلام البضائع"
      description="تسجيل استلام البضائع مقابل أوامر الشراء"
      createLabel="استلام جديد"
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      createLoading={isMutationLoading}
      createChildren={
        <GoodsReceiptForm
          // NOTE: no key={preselectedPOId} here on purpose. Keying by the
          // async-validated PO id remounts the form when option queries
          // resolve, wiping in-progress user input (and automation fills).
          // PO eligibility is enforced by createGoodsReceipt server-side.
          onSave={handleCreate}
          isLoading={isMutationLoading}
          purchaseOrderOptions={purchaseOrderOptions}
          warehouseOptions={warehouseOptions}
          productOptions={productOptions}
          products={productsData?.data ?? []}
          defaultValues={validPreselectedPOId ? { purchaseOrderId: validPreselectedPOId } : undefined}
        />
      }
      confirmations={[
        {
          open: !!postId,
          title: 'ترحيل استلام البضائع',
          description: 'سيقوم الترحيل بتحديث مستويات المخزون وتحديد البضائع كمستلمة. هل تريد المتابعة؟',
          onConfirm: handlePost,
          onClose: () => setPostId(null),
          isLoading: postMutation.isPending,
        },
        {
          open: !!cancelId,
          title: 'إلغاء استلام البضائع',
          description: 'هل أنت متأكد من إلغاء استلام البضائع هذا؟',
          variant: 'destructive',
          onConfirm: handleCancel,
          onClose: () => setCancelId(null),
          isLoading: cancelMutation.isPending,
        },
      ]}
      searchValue={search}
      onSearchChange={handleSearch}
      statusFilter={statusFilter}
      onStatusChange={(value) => { setStatusFilter(value); setPage(0); }}
      statusOptions={[
        { value: 'draft', label: 'مسودة' },
        { value: 'received', label: 'تم الاستلام' },
        { value: 'posted', label: 'تم الترحيل' },
        { value: 'cancelled', label: 'ملغي' },
      ]}
      table={table}
      isLoading={isLoading}
      error={error as Error | null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={20}
      onPageChange={setPage}
      extra={
        <DetailsDrawer
          open={!!detailsId}
          onOpenChange={() => setDetailsId(null)}
          title="تفاصيل استلام البضائع"
          fields={detailsFields}
        />
      }
    />
  );
}
