import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useGoodsReceiptList, useGoodsReceiptById, useCreateGoodsReceipt, usePostGoodsReceipt, useCancelGoodsReceipt, useCreatePurchaseReturn, usePostPurchaseReturn } from '../hooks/useProcurement';
import { useOpenNcrsForGr } from '../../quality/hooks/useQuality';
import { usePurchaseOrderList } from '../hooks/useProcurement';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseBinList, usePutawayGoodsReceiptItem } from '../../inventory/hooks/useInventory';
import { ScanButton } from '../../../components/ux/ScanButton';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { GoodsReceiptForm } from '../components/GoodsReceiptForm';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { GoodsReceipt } from '../../../types/firebase/goods_receipts';
import type { GoodsReceiptFormData } from '../../../schemas/goodsReceiptSchema';
import { purchaseOrderOption, warehouseOption, productOption } from '../../../lib/selectLabels';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { PostingGateAlert } from '../../../components/forms/PostingGateAlert';

const columnHelper = createColumnHelper<GoodsReceipt>();

function GrNcrBadge({ grId, onOpen }: { grId: string; onOpen: (id: string) => void }) {
  const { data, isLoading } = useOpenNcrsForGr(grId);
  if (isLoading) return <span className="text-xs text-muted-foreground">…</span>;
  const count = data?.length ?? 0;
  if (count === 0) return <span className="text-xs text-muted-foreground">—</span>;
  const hasCritical = (data ?? []).some((n) => n.severity === 'critical');
  return (
    <button
      onClick={() => onOpen(grId)}
      className={`rounded-full px-2 py-0.5 text-xs font-medium hover:underline ${hasCritical ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}
      title={`${count} NCR(s) open`}
    >
      {count} NCR
    </button>
  );
}

export default function GoodsReceiptsPage() {
  const { user, hasPermission } = useAuthStore();
  const { toast } = useToast();
  const navigate = useNavigate();
  const canWrite = hasPermission('procurement:write');
  const canQuality = hasPermission('quality:write');
  const canInventory = hasPermission('inventory:write');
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
  const [returnTarget, setReturnTarget] = useState<GoodsReceipt | null>(null);
  const [returnQuantities, setReturnQuantities] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState('');
  const [returnNcrId, setReturnNcrId] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [ncrDrawerGrId, setNcrDrawerGrId] = useState<string | null>(null);
  const [putAwayGrId, setPutAwayGrId] = useState<string | null>(null);
  const [putAwayItemIdx, setPutAwayItemIdx] = useState(0);
  const [putAwayQty, setPutAwayQty] = useState<number>(0);
  const [putAwayBinId, setPutAwayBinId] = useState('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const today = useMemo(() => new Date(), []);
  // WI-2: server posts with entryDate = now — pre-check the same gates.
  const postGate = usePostingGate('goodsReceipt', { entryDate: today });
  const returnGate = usePostingGate('purchaseReturn', { entryDate: today });
  const { data: listData, isLoading, error, refetch } = useGoodsReceiptList({ cursor, pageSize: 20, status: statusFilter || undefined, search: search || undefined });
  const { data: poData } = usePurchaseOrderList({ pageSize: 200 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: detailsData } = useGoodsReceiptById(detailsId);

  const canCreateAgainst = (status: string | undefined) => status === 'sent' || status === 'partially_received';

  const purchaseOrderOptions = (poData?.data ?? [])
    .filter((po) => canCreateAgainst(po.status))
    .map((po) => purchaseOrderOption({ id: po.id, poNumber: po.poNumber, total: po.total, itemsCount: po.items?.length }));

  // Only auto-open/prefill when the preselected PO exists AND is GR-eligible. Otherwise the
  // form would submit a PO that `createGoodsReceipt` rejects ("sent purchase order" guard).
  const preselectedPO = poData?.data.find((po) => po.id === preselectedPOId && canCreateAgainst(po.status));
  const validPreselectedPOId = preselectedPO?.id ?? '';
  const preselectedPOCostCenterId = (preselectedPO as unknown as { costCenterId?: string } | undefined)?.costCenterId ?? '';

  useEffect(() => {
    if (preselectedPOId && poData && preselectedPO && !formOpen) {
      setFormOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poData, preselectedPOId]);

  const warehouseOptions = (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city }));

  const productOptions = (productsData?.data ?? []).map((p) => productOption(p));

  const poNumberMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const po of poData?.data ?? []) m.set(po.id, po.poNumber);
    return m;
  }, [poData?.data]);

  const whMap2 = useMemo(() => {
    const m: Record<string, string> = {};
    (warehousesData?.data ?? []).forEach((w) => { m[w.id] = w.name; });
    return m;
  }, [warehousesData]);

  

  const createMutation = useCreateGoodsReceipt();
  const postMutation = usePostGoodsReceipt();
  const cancelMutation = useCancelGoodsReceipt();
  const createReturnMutation = useCreatePurchaseReturn();
  const postReturnMutation = usePostPurchaseReturn();
  const { data: openNcrs } = useOpenNcrsForGr(returnTarget?.id ?? null);
  const { data: drawerNcrs } = useOpenNcrsForGr(ncrDrawerGrId);
  const putawayMutation = usePutawayGoodsReceiptItem();
  // Server-side progress lives on the GR doc (`putAway`), so the dialog
  // derives from the fresh list row — shared across users/devices.
  const putAwayGr: GoodsReceipt | null = putAwayGrId
    ? (listData?.data ?? []).find((g) => g.id === putAwayGrId) ?? null
    : null;
  const { data: putAwayBins } = useWarehouseBinList(putAwayGr ? { warehouseId: putAwayGr.warehouseId } : {});

  const putAwayDoneOf = (gr: GoodsReceipt): Record<string, number> => (gr as unknown as { putAway?: Record<string, number> }).putAway ?? {};
  const putAwayRemaining = (gr: GoodsReceipt): number => {
    const done = putAwayDoneOf(gr);
    return (gr.items ?? []).reduce((s, it) => s + Math.max(0, it.quantity - (done[it.productId] ?? 0)), 0);
  };
  const openPutAway = (gr: GoodsReceipt) => {
    const done = putAwayDoneOf(gr);
    const idx = (gr.items ?? []).findIndex((it) => (done[it.productId] ?? 0) < it.quantity);
    const at = idx >= 0 ? idx : 0;
    const item = (gr.items ?? [])[at];
    setPutAwayGrId(gr.id);
    setPutAwayItemIdx(at);
    setPutAwayQty(item ? Math.max(0, item.quantity - (done[item.productId] ?? 0)) : 0);
    setPutAwayBinId('');
  };
  const putAwayItem = putAwayGr ? (putAwayGr.items ?? [])[putAwayItemIdx] : undefined;
  const putAwayDone = putAwayGr ? putAwayDoneOf(putAwayGr) : {};
  const putAwayRemainingForItem = putAwayItem ? Math.max(0, putAwayItem.quantity - (putAwayDone[putAwayItem.productId] ?? 0)) : 0;
  const receivableBins = ((putAwayBins as unknown as { data?: Array<{ id: string; code: string; name?: string; isActive?: boolean; isReceivable?: boolean; capacity?: number; currentOccupancy?: number }> } | undefined)?.data ?? (Array.isArray(putAwayBins) ? (putAwayBins as unknown as Array<{ id: string; code: string; name?: string; isActive?: boolean; isReceivable?: boolean; capacity?: number; currentOccupancy?: number }>) : []))
    .filter((b) => b.isActive !== false && b.isReceivable !== false);
  const suggestedBin = receivableBins.find((b) => (b.capacity == null ? true : (b.currentOccupancy ?? 0) < b.capacity)) ?? receivableBins[0];
  const selectedBin = receivableBins.find((b) => b.id === putAwayBinId) ?? (putAwayBinId ? undefined : suggestedBin);
  const handleConfirmPutAway = async () => {
    if (!putAwayGr || !putAwayItem || !selectedBin) return;
    const qty = Math.min(putAwayQty, putAwayRemainingForItem);
    if (!(qty > 0)) {
      toast({ type: 'error', title: 'خطأ', description: 'أدخل كمية موجبة.' });
      return;
    }
    try {
      const done = await putawayMutation.mutateAsync({ grId: putAwayGr.id, productId: putAwayItem.productId, binId: selectedBin.id, quantity: qty });
      toast({ type: 'success', title: 'تم التخزين', description: `تم تخزين ${qty} من ${putAwayItem.productName} في ${selectedBin.code}.` });
      const nextIdx = (putAwayGr.items ?? []).findIndex((it, i) => i > putAwayItemIdx && ((done[it.productId] ?? 0) < it.quantity));
      if (nextIdx >= 0) {
        const next = (putAwayGr.items ?? [])[nextIdx]!;
        setPutAwayItemIdx(nextIdx);
        setPutAwayQty(Math.max(0, next.quantity - (done[next.productId] ?? 0)));
        setPutAwayBinId('');
      } else {
        setPutAwayGrId(null);
      }
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل التخزين.' });
    }
  };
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
    try {
      await createMutation.mutateAsync({
        data: {
          purchaseOrderId: data.purchaseOrderId,
          warehouseId: data.warehouseId,
          costCenterId: data.costCenterId || undefined,
          receivedBy: user.id,
          items: data.items,
          notes: data.notes,
        },
        userId: user.id,
        userEmail: user.email,
      });
      setFormOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء الاستلام.' });
    }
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

  const openReturn = (gr: GoodsReceipt) => {
    setReturnTarget(gr);
    const q: Record<string, number> = {};
    for (const it of gr.items ?? []) q[it.productId] = 0;
    setReturnQuantities(q);
    setReturnReason('');
    setReturnNcrId('');
  };

  const handleCreateReturn = async () => {
    if (!returnTarget) return;
    const items = (returnTarget.items ?? [])
      .map((it) => ({ ...it, quantity: returnQuantities[it.productId] ?? 0, totalPrice: (returnQuantities[it.productId] ?? 0) * it.unitPrice }))
      .filter((it) => it.quantity > 0);
    if (items.length === 0) {
      toast({ type: 'error', title: 'خطأ', description: 'حدد كمية موجبة للإرجاع.' });
      return;
    }
    if (!returnReason.trim()) {
      toast({ type: 'error', title: 'خطأ', description: 'سبب الإرجاع مطلوب.' });
      return;
    }
    try {
      const ret = await createReturnMutation.mutateAsync({
        purchaseOrderId: returnTarget.purchaseOrderId,
        goodsReceiptId: returnTarget.id,
        warehouseId: returnTarget.warehouseId,
        items,
        reason: returnReason.trim(),
        ncrId: returnNcrId || undefined,
      });
      toast({ type: 'success', title: 'تم إنشاء الإرجاع', description: `تم إنشاء طلب الإرجاع ${ret.returnNumber}.` });
      try {
        await postReturnMutation.mutateAsync(ret.id);
        toast({ type: 'success', title: 'تم ترحيل الإرجاع', description: 'تم عكس المخزون والقيد، وتسجيل التصرف على الـ NCR المرتبط إن وجد.' });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ في الترحيل', description: e instanceof Error ? e.message : 'فشل ترحيل الإرجاع.' });
      }
      setReturnTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء الإرجاع.' });
    }
  };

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
      id: 'ncr',
      header: 'NCR',
      cell: (info) => <GrNcrBadge grId={info.row.original.id} onOpen={setNcrDrawerGrId} />,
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
            {row.status === 'posted' && canWrite && (
              <button onClick={() => openReturn(row)} className="text-xs text-amber-700 hover:underline">إرجاع</button>
            )}
            {row.status === 'posted' && canInventory && putAwayRemaining(row) > 0 && (
              <button onClick={() => openPutAway(row)} className="text-xs text-blue-700 hover:underline">Put Away</button>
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
          defaultValues={validPreselectedPOId ? { purchaseOrderId: validPreselectedPOId, costCenterId: preselectedPOCostCenterId || undefined } : undefined}
          inheritedCostCenterFrom={preselectedPOCostCenterId ? 'PO' : undefined}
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
          confirmDisabled: postGate.loading || postGate.blocked,
          children: <PostingGateAlert issues={postGate.issues} loading={postGate.loading} />,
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
        <>
          <DetailsDrawer
            open={!!detailsId}
            onOpenChange={() => setDetailsId(null)}
            title="تفاصيل استلام البضائع"
            fields={detailsFields}
          />
          <DetailsDrawer
            open={!!ncrDrawerGrId}
            onOpenChange={() => setNcrDrawerGrId(null)}
            title="NCRs المرتبطة بالاستلام"
            fields={[
              ...((drawerNcrs ?? []).map((n) => ({
                label: `NCR ${n.ncrNumber}`,
                value: (
                  <div className="space-y-1 text-sm">
                    <div><span className="text-muted-foreground">Reason: </span>{n.title}</div>
                    <div><span className="text-muted-foreground">Status: </span>{n.status}</div>
                    <div><span className="text-muted-foreground">Disposition: </span>{n.disposition ?? '—'}</div>
                    <div><span className="text-muted-foreground">Lot/Item: </span>{n.lotNumber ?? n.productName ?? '—'}</div>
                  </div>
                ),
              }))),
              ...(((drawerNcrs ?? []).length === 0) ? [{ label: 'NCR', value: '—' }] : []),
              ...(canQuality ? [{
                label: 'Open NCR',
                value: (
                  <button
                    onClick={() => { setNcrDrawerGrId(null); navigate('/quality/ncrs'); }}
                    className="text-xs text-primary hover:underline"
                  >
                    Open NCR
                  </button>
                ),
              }] : []),
            ]}
          />
          {putAwayGr && putAwayItem && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg bg-background p-6">
                <h3 className="mb-1 text-lg font-semibold">Put Away — Received → Put Away</h3>
                <p className="mb-4 text-sm text-muted-foreground">استلام {putAwayGr.grNumber}</p>
                <div className="space-y-2 rounded border p-3 text-sm">
                  <div><span className="text-muted-foreground">Product: </span>{putAwayItem.productName} ({putAwayItem.productCode})</div>
                  <div><span className="text-muted-foreground">Received quantity: </span>{putAwayItem.quantity} {putAwayItem.unit}</div>
                  <div><span className="text-muted-foreground">Remaining: </span>{putAwayRemainingForItem} {putAwayItem.unit}</div>
                </div>
                <div className="mt-3 rounded border bg-muted/30 p-3 text-sm">
                  <div className="text-xs text-muted-foreground">System-suggested destination bin</div>
                  <div className="font-medium">{suggestedBin ? `${suggestedBin.code}${suggestedBin.name ? ` — ${suggestedBin.name}` : ''}` : '—'}</div>
                  {suggestedBin && (
                    <div className="text-xs text-muted-foreground">
                      Available: {suggestedBin.capacity != null ? Math.max(0, suggestedBin.capacity - (suggestedBin.currentOccupancy ?? 0)) : '—'}
                      {suggestedBin.capacity != null ? ` / ${suggestedBin.capacity}` : ' (capacity not set)'}
                    </div>
                  )}
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">Quantity</label>
                    <input
                      type="number"
                      min={0}
                      max={putAwayRemainingForItem}
                      value={putAwayQty}
                      onChange={(e) => setPutAwayQty(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded border bg-background px-2 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Destination Bin</label>
                    <div className="flex items-center gap-2">
                      <select
                        value={selectedBin?.id ?? ''}
                        onChange={(e) => setPutAwayBinId(e.target.value)}
                        className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
                      >
                        <option value="">اختر البن...</option>
                        {receivableBins.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.code}{b.capacity != null ? ` — متاح: ${Math.max(0, b.capacity - (b.currentOccupancy ?? 0))}` : ''}
                          </option>
                        ))}
                      </select>
                      <ScanButton onScan={(v) => {
                        const found = receivableBins.find((b) => b.code === v || b.id === v);
                        if (found) setPutAwayBinId(found.id);
                        else toast({ type: 'error', title: 'خطأ', description: 'لم يتم العثور على البن.' });
                      }} />
                    </div>
                    {selectedBin && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Available capacity/stock: {selectedBin.capacity != null ? Math.max(0, selectedBin.capacity - (selectedBin.currentOccupancy ?? 0)) : '—'}
                      </p>
                    )}
                  </div>
                </div>
                <div className="mt-4 flex justify-between gap-2">
                  <button onClick={() => setPutAwayBinId('')} className="rounded-md border px-4 py-2 text-sm">Change Bin</button>
                  <div className="flex gap-2">
                    <button onClick={() => setPutAwayGrId(null)} className="rounded-md border px-4 py-2 text-sm">إلغاء</button>
                    <button onClick={handleConfirmPutAway} disabled={putawayMutation.isPending || !(putAwayQty > 0) || !selectedBin} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">Confirm Put Away</button>
                  </div>
                </div>
              </div>
            </div>
          )}
          {returnTarget && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg bg-background p-6">
                <h3 className="mb-1 text-lg font-semibold">إرجاع مشتريات</h3>
                <p className="mb-4 text-sm text-muted-foreground">إرجاع من الاستلام {returnTarget.grNumber} — حدد الكميات والسبب، واربط NCR مفتوحاً عند الحاجة (الترحيل يسجل تصرف الإرجاع للمورد تلقائياً).</p>
                <div className="space-y-2 rounded border p-2">
                  {(returnTarget.items ?? []).map((it) => (
                    <div key={it.productId} className="flex items-center gap-2 text-xs">
                      <span className="flex-1 truncate">{it.productName} ({it.productCode})</span>
                      <span className="text-muted-foreground">تم استلام {it.quantity} {it.unit}</span>
                      <input
                        type="number"
                        min={0}
                        max={it.quantity}
                        value={returnQuantities[it.productId] ?? 0}
                        onChange={(e) => setReturnQuantities((prev) => ({ ...prev, [it.productId]: Math.max(0, Number(e.target.value) || 0) }))}
                        className="w-20 rounded border bg-background px-2 py-1 text-sm"
                      />
                    </div>
                  ))}
                </div>
                <div className="mt-3 space-y-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">NCR مرتبط (اختياري)</label>
                    <select
                      value={returnNcrId}
                      onChange={(e) => setReturnNcrId(e.target.value)}
                      className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
                    >
                      <option value="">بدون ربط</option>
                      {(openNcrs ?? []).map((n) => (
                        <option key={n.id} value={n.id}>{n.ncrNumber} — {n.title}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">سبب الإرجاع *</label>
                    <textarea value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="سبب الإرجاع..." rows={2} className="w-full rounded-md border bg-background px-3 py-1.5 text-sm" />
                  </div>
                  <PostingGateAlert issues={returnGate.issues} loading={returnGate.loading} />
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setReturnTarget(null)} className="rounded-md border px-4 py-2 text-sm">إلغاء</button>
                  <button onClick={handleCreateReturn} disabled={createReturnMutation.isPending || postReturnMutation.isPending || returnGate.loading || returnGate.blocked} title={returnGate.issues[0]?.message} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">إنشاء وترحيل الإرجاع</button>
                </div>
              </div>
            </div>
          )}
        </>
      }
    />
  );
}
