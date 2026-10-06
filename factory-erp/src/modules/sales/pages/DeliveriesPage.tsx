import { useState, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useSalesDeliveries, useSalesOrders, useCompleteDelivery, useShipDelivery, useCreateSalesReturn, usePostSalesReturn, useSalesReturns } from '../hooks/useSales';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useOpenNcrsForProducts } from '../../quality/hooks/useQuality';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DocPrintDialog, type DocLine } from '../../../components/feedback/DocPrintDialog';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { toBusinessReportData } from '../../../lib/document/legacy';
import { arDate } from '../../../lib/arLocale';
import { DocumentExportMenu } from '../../../components/feedback/DocumentExportMenu';
import type { Delivery } from '../../../types/firebase/deliveries';
import type { Timestamp } from 'firebase/firestore';
import { useUserList } from '../../../hooks/useUsers';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { PostingGateAlert } from '../../../components/forms/PostingGateAlert';
import { toUserMessage } from '../../../lib/errorMessages';

/**
 * Client-side search predicate (display only). Movement `?search=` deep-links
 * carry a Firestore doc id, which never appears in the number/status text —
 * so an exact doc-id term isolates its record while all other terms keep the
 * existing substring behavior.
 */
// Display-only predicate exported for unit tests; no state, hooks, or behavior.
// eslint-disable-next-line react-refresh/only-export-components
export function deliveryMatchesSearch(d: Delivery, rawSearch: string): boolean {
  const trimmed = rawSearch.trim();
  if (!trimmed) return true;
  if (d.id === trimmed) return true;
  return [d.deliveryNumber, d.salesOrderId, d.customerId, d.status, d.warehouseId, d.carrier ?? '', d.trackingNumber ?? '']
    .join(' ')
    .toLowerCase()
    .includes(trimmed.toLowerCase());
}

export default function DeliveriesPage() {
  const { hasPermission } = useAuthStore();
  const { data: deliveries, isLoading } = useSalesDeliveries();
  const { data: orders } = useSalesOrders();
  const completeDelivery = useCompleteDelivery();
  const shipDelivery = useShipDelivery();
  const createReturn = useCreateSalesReturn();
  const postReturn = usePostSalesReturn();
  const { data: returns } = useSalesReturns();
  const canWrite = hasPermission('sales:write');
  const canReturn = canWrite && hasPermission('inventory:write');
  const canComplete = canReturn
    && hasPermission('accounting:write')
    && hasPermission('accounting:post');
  const completePermissionNotice = 'إتمام التوصيل يتطلب صلاحيات المبيعات والمخزون والمحاسبة والترحيل.';
  const { customerName, warehouseName } = useReferenceData();
  // `users` is gated on `users:read` in firestore.rules, and this read exists only
  // to turn a delivery's `deliveredBy` id into a name inside the CSV export
  // payload. Un-gated it was a guaranteed-to-be-refused 500-document read for a
  // sales-only account; the existing `'—'` fallback already handles the result
  // being unavailable, which is preserved.
  const canReadUsers = hasPermission('users:read');
  const { data: userList } = useUserList({ pageSize: 500, enabled: canReadUsers });
  const delivererName = useMemo(() => {
    const m = new Map((userList?.data ?? []).map((u) => [u.id, u.displayName] as const));
    return (id: string) => m.get(id) ?? '—';
  }, [userList]);
  const { toast } = useToast();

  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link reader: seed the existing search state
  // from ?search= only; absent param keeps the default. A doc-id term
  // isolates via the exact-id branch of deliveryMatchesSearch below.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [completeTarget, setCompleteTarget] = useState<Delivery | null>(null);
  const [shipTarget, setShipTarget] = useState<Delivery | null>(null);
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [returnTarget, setReturnTarget] = useState<Delivery | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnQuantities, setReturnQuantities] = useState<Record<string, number>>({});
  const [returnNcrId, setReturnNcrId] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [printId, setPrintId] = useState<string | null>(null);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const { data: returnNcrs } = useOpenNcrsForProducts(returnTarget ? returnTarget.items.map((i) => i.productId) : []);
  const today = useMemo(() => new Date(), []);
  // WI-2: server completes/posts with entryDate = now — pre-check the same gates.
  const completeGate = usePostingGate('salesDelivery', { entryDate: today });
  const returnGate = usePostingGate('salesReturn', { entryDate: today });

  const handleSearch = useCallback((value: string) => setSearch(value), []);

  const soNumber = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of orders ?? []) map.set(o.id, o.soNumber);
    return (id: string) => map.get(id) ?? id;
  }, [orders]);

  const orderById = useMemo(() => new Map((orders ?? []).map((o) => [o.id, o])), [orders]);

  // DISPLAY ONLY: completed-delivered qty per SO (total + per product), read-only math over loaded lists.
  const completedBySO = useMemo(() => {
    const total = new Map<string, number>();
    const byProduct = new Map<string, Map<string, number>>();
    for (const d of deliveries ?? []) {
      if (d.status !== 'completed') continue;
      let t = 0;
      let per = byProduct.get(d.salesOrderId);
      if (!per) {
        per = new Map<string, number>();
        byProduct.set(d.salesOrderId, per);
      }
      for (const it of d.items) {
        t += it.quantity;
        per.set(it.productId, (per.get(it.productId) ?? 0) + it.quantity);
      }
      total.set(d.salesOrderId, (total.get(d.salesOrderId) ?? 0) + t);
    }
    return { total, byProduct };
  }, [deliveries]);

  // C15: a locale-less `toLocaleDateString()` in an RTL cell — the numeral
  // system followed whatever the browser was set to, so the same date read
  // differently from screen to screen. `arDate` pins `ar-EG` and accepts every
  // shape a stored timestamp arrives in.
  const fmtDate = (ts?: Timestamp) => arDate(ts);

  const deliveryColumnHelper = createColumnHelper<Delivery>();

  const columns = [
    deliveryColumnHelper.accessor('deliveryNumber', {
      header: 'رقم التوصيل',
      cell: (info) => <span className="whitespace-nowrap font-medium">{info.getValue()}</span>,
    }),
    deliveryColumnHelper.accessor((d) => soNumber(d.salesOrderId), {
      id: 'salesOrder',
      header: 'أمر البيع',
      cell: (info) => (
        <Link to="/sales/orders" className="whitespace-nowrap text-primary hover:underline text-xs">{info.getValue()}</Link>
      ),
    }),
    deliveryColumnHelper.accessor((d) => customerName(d.customerId), {
      id: 'customer',
      header: 'العميل',
      cell: (info) => info.getValue(),
    }),
    deliveryColumnHelper.display({
      id: 'items',
      header: 'الأصناف',
      // E2/E7: secondary + free text → steps in at `lg`, and each line is
      // width-bounded with a `title` (D5) so one long product name cannot set
      // the width of the whole table.
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => {
        const d = info.row.original;
        return (
          <div className="text-xs">
            {d.items.slice(0, 2).map((it) => (
              <div
                key={it.productId}
                title={`${it.productName} × ${it.quantity} ${it.unit}`}
                className="max-w-[220px] truncate"
              >
                {it.productName}
                {/* C11: `×` is bidi-neutral between an Arabic name and a Latin
                    numeral, so it migrates to the wrong side; hide it from AT
                    and isolate the figure instead. */}
                <span aria-hidden="true" className="text-muted-foreground"> × </span>
                <bdi>{`${it.quantity} ${it.unit}`}</bdi>
              </div>
            ))}
            {d.items.length > 2 && (
              <div className="text-muted-foreground">{`+${d.items.length - 2} أصناف أخرى`}</div>
            )}
          </div>
        );
      },
    }),
    deliveryColumnHelper.display({
      id: 'progress',
      header: 'مسلّم/متبقي',
      meta: { className: 'hidden xl:table-cell' },
      cell: (info) => {
        const d = info.row.original;
        const order = orderById.get(d.salesOrderId);
        const deliveryQty = d.items.reduce((s, it) => s + it.quantity, 0);
        if (!order) return <span className="text-xs">التوصيل <bdi>{deliveryQty}</bdi></span>;
        const orderedTotal = order.items.reduce((s, it) => s + it.quantity, 0);
        const soRemaining = Math.max(0, orderedTotal - (completedBySO.total.get(d.salesOrderId) ?? 0));
        return (
          <div className="whitespace-nowrap text-xs">
            <div>التوصيل <bdi>{deliveryQty}</bdi></div>
            <div className="text-muted-foreground">{`متبقي الطلب ${soRemaining} / مطلوب ${orderedTotal}`}</div>
          </div>
        );
      },
    }),
    deliveryColumnHelper.accessor((d) => d.createdAt?.toDate?.().getTime() ?? 0, {
      id: 'createdAt',
      header: 'تاريخ الإنشاء',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => <span className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(info.row.original.createdAt)}</span>,
    }),
    deliveryColumnHelper.accessor((d) => d.shippedAt?.toDate?.().getTime() ?? 0, {
      id: 'shippedAt',
      header: 'تاريخ الشحن',
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
      cell: (info) => <span className="whitespace-nowrap text-xs text-muted-foreground">{info.row.original.shippedAt ? fmtDate(info.row.original.shippedAt) : '—'}</span>,
    }),
    deliveryColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    deliveryColumnHelper.accessor((d) => d.carrier ?? '', {
      id: 'carrier',
      header: 'الناقل',
      meta: { className: 'hidden xl:table-cell' },
      cell: (info) => {
        const d = info.row.original;
        return d.carrier ? (
          <span title={`${d.carrier}${d.trackingNumber ? ` / ${d.trackingNumber}` : ''}`} className="block max-w-[180px] truncate text-xs">
            {d.carrier}{d.trackingNumber ? ` / ${d.trackingNumber}` : ''}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
    }),
    deliveryColumnHelper.accessor((d) => warehouseName(d.warehouseId), {
      id: 'warehouse',
      header: 'المستودع',
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
    }),
    deliveryColumnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      // Up to six status-conditional controls. They wrap, and each one has a
      // real 44px hit area plus a keyboard focus ring — the bare
      // `text-xs hover:underline` links had neither.
      cell: (info) => {
        const d = info.row.original;
        const actionCls = 'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-md px-2 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';
        return (
          <div className="flex flex-wrap items-center gap-1">
            <button onClick={() => setPrintId(d.id)} className={actionCls}>
              طباعة
            </button>
            <Link
              to={`/sales/deliveries/${d.id}/pick-list`}
              className={`${actionCls} text-indigo-700 dark:text-indigo-400`}
            >
              قائمة الالتقاط
            </Link>
            {canWrite && d.status === 'pending' && (
              <button
                onClick={() => { setShipTarget(d); setCarrier(d.carrier ?? ''); setTrackingNumber(d.trackingNumber ?? ''); }}
                disabled={shipDelivery.isPending}
                className={`${actionCls} text-sky-700 dark:text-sky-400`}
              >
                شحن
              </button>
            )}
            {(d.status === 'pending' || d.status === 'shipped') && (
              <button
                onClick={() => setCompleteTarget(d)}
                disabled={!canComplete || completeDelivery.isPending}
                title={!canComplete ? completePermissionNotice : undefined}
                className={`${actionCls} text-emerald-700 dark:text-emerald-400`}
              >
                إتمام
              </button>
            )}
            {canReturn && d.status === 'completed' && (
              <button
                onClick={() => openReturn(d)}
                disabled={createReturn.isPending}
                className={`${actionCls} text-amber-700 dark:text-amber-400`}
              >
                إرجاع
              </button>
            )}
            {d.status === 'completed' && (
              <Link
                to={`/inventory/movements?referenceId=${d.id}`}
                className={`${actionCls} text-blue-600 dark:text-blue-400`}
              >
                تأثير المخزون
              </Link>
            )}
          </div>
        );
      },
    }),
  ];

  // DISPLAY ONLY: this delivery's lines vs the parent SO's ordered/delivered/remaining (no new queries).
  const completeInfo = useMemo(() => {
    if (!completeTarget) return null;
    const order = orderById.get(completeTarget.salesOrderId);
    const per = completedBySO.byProduct.get(completeTarget.salesOrderId);
    const lines = completeTarget.items.map((it) => {
      const ordered = order?.items.find((l) => l.productId === it.productId)?.quantity ?? null;
      const deliveredBefore = per?.get(it.productId) ?? 0;
      return { ...it, ordered, soRemaining: ordered != null ? Math.max(0, ordered - deliveredBefore) : null };
    });
    return { order, lines };
  }, [completeTarget, orderById, completedBySO]);

  // Print (delivery note) — derived from the row being printed.
  const printTarget = printId ? (deliveries ?? []).find((d) => d.id === printId) : undefined;
  const printLines: DocLine[] = (printTarget?.items ?? []).map((it) => ({
    code: it.productCode,
    name: it.productName,
    quantity: String(it.quantity),
    unit: it.unit,
    total: '',
  }));
  const printFields = printTarget
    ? [
        { label: 'العميل', value: customerName(printTarget.customerId) },
        { label: 'المستودع', value: warehouseName(printTarget.warehouseId) },
        { label: 'أمر البيع', value: orderById.get(printTarget.salesOrderId)?.soNumber ?? printTarget.salesOrderId },
        { label: 'المستلم', value: printTarget.recipient ?? '-' },
        { label: 'العنوان', value: printTarget.deliveryAddress ?? '-' },
        ...(printTarget.carrier ? [{ label: 'الناقل', value: printTarget.carrier }] : []),
        ...(printTarget.trackingNumber ? [{ label: 'رقم التتبع', value: printTarget.trackingNumber }] : []),
      ]
    : [];

  const { data: completeNcrs } = useOpenNcrsForProducts(completeTarget ? completeTarget.items.map((i) => i.productId) : []);

  const filteredDeliveries = useMemo(() => {
    const list = deliveries ?? [];
    if (!search.trim()) return list;
    return list.filter((d) => deliveryMatchesSearch(d, search));
  }, [deliveries, search]);

  const handleComplete = useCallback(async () => {
    if (!completeTarget) return;
    try {
      await completeDelivery.mutateAsync(completeTarget.id);
      toast({ type: 'success', title: 'تم إتمام التوصيل', description: `تم خصم المخزون للتوصيل ${completeTarget.deliveryNumber}.` });
      setCompleteTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إتمام التوصيل.' }) });
    }
  }, [completeTarget, completeDelivery, toast]);

  const handleShip = async () => {
    if (!shipTarget) return;
    try {
      await shipDelivery.mutateAsync({ id: shipTarget.id, carrier: carrier || undefined, trackingNumber: trackingNumber || undefined });
      toast({ type: 'success', title: 'تم الشحن', description: `تم شحن التوصيل ${shipTarget.deliveryNumber}.` });
      setShipTarget(null);
      setCarrier('');
      setTrackingNumber('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الشحن.' }) });
    }
  };

  const openReturn = (d: Delivery) => {
    setReturnTarget(d);
    const q: Record<string, number> = {};
    for (const it of d.items) q[it.productId] = 0;
    setReturnQuantities(q);
    setReturnReason('');
    setReturnNcrId('');
  };

  const table = useReactTable({
    data: filteredDeliveries,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const handleCreateReturn = async () => {
    if (!returnTarget) return;
    const items = returnTarget.items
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
      const ret = await createReturn.mutateAsync({
        deliveryId: returnTarget.id,
        warehouseId: returnTarget.warehouseId,
        items,
        reason: returnReason.trim(),
        ncrId: returnNcrId || undefined,
      });
      toast({ type: 'success', title: 'تم إنشاء الإرجاع', description: `تم إنشاء طلب الإرجاع ${ret.returnNumber}.` });
      // Auto-post for now (financial reversal + stock put-back)
      try {
        await postReturn.mutateAsync(ret.id);
        toast({ type: 'success', title: 'تم ترحيل الإرجاع', description: 'تمت إعادة المخزون وعكس القيد المحاسبي.' });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ في الترحيل', description: toUserMessage(e, { fallback: 'فشل ترحيل الإرجاع.' }) });
      }
      setReturnTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء الإرجاع.' }) });
    }
  };

  return (
    <EntityPageLayout
      title="التوصيلات"
      description="متابعة توصيل الطلبات للعملاء — يدعم الشحن وتتبع الناقل والإرجاع"
      actions={
        canWrite && deliveries && deliveries.length > 0 ? (
          <DocumentExportMenu
            canExport
            getData={() =>
              toBusinessReportData(
                deliveries.map((d) => ({
                  deliveryNumber: d.deliveryNumber,
                  salesOrderId: soNumber(d.salesOrderId),
                  customerId: customerName(d.customerId),
                  status: d.status,
                  warehouseId: warehouseName(d.warehouseId),
                  carrier: d.carrier ?? '',
                  trackingNumber: d.trackingNumber ?? '',
                  deliveredBy: delivererName(d.deliveredBy),
                })),
                [
                  { key: 'deliveryNumber', label: 'رقم التوصيل' },
                  { key: 'salesOrderId', label: 'أمر البيع' },
                  { key: 'customerId', label: 'العميل' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'warehouseId', label: 'المستودع' },
                  { key: 'carrier', label: 'الناقل' },
                  { key: 'trackingNumber', label: 'رقم التتبع' },
                  { key: 'deliveredBy', label: 'تم التوصيل بواسطة' },
                ],
                'deliveries',
                { reportName: 'تقرير التوصيلات' },
              )
            }
          />
        ) : undefined
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        searchPlaceholder="بحث في التوصيلات..."
      />
      {!canComplete && (
        <p role="status" className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400">
          {completePermissionNotice}
        </p>
      )}
      <DataTable
        table={table}
        isLoading={isLoading}
        ariaLabel="جدول التوصيلات"
        emptyMessage={search ? 'لا توجد نتائج مطابقة للبحث.' : 'لا توجد توصيلات بعد.'}
        enableColumnResizing
      />
      <PaginationControls
        pageIndex={table.getState().pagination.pageIndex}
        pageCount={table.getPageCount()}
        totalItems={filteredDeliveries.length}
        pageSize={table.getState().pagination.pageSize}
        onPageChange={(index) => table.setPageIndex(index)}
        onPageSizeChange={(size) => table.setPageSize(size)}
      />

      <ConfirmDialog
        open={!!completeTarget}
        onOpenChange={(open) => { if (!open) setCompleteTarget(null); }}
        title="إتمام التوصيل"
        description={completeTarget ? `هل تريد إتمام التوصيل ${completeTarget.deliveryNumber}؟ سيتم خصم المخزون من المستودع.` : ''}
        variant="destructive"
        confirmLabel="إتمام"
        onConfirm={handleComplete}
        isLoading={completeDelivery.isPending}
        confirmDisabled={!canComplete || completeGate.loading || completeGate.blocked}
      >
        <PostingGateAlert issues={completeGate.issues} loading={completeGate.loading} onRetry={completeGate.retryPeriodCheck} />
        {completeTarget && (
          <div className="mt-2 space-y-2 text-xs">
            <div>
              <span className="text-muted-foreground">المستودع: </span>
              {warehouseName(completeTarget.warehouseId)}
              <span className="text-muted-foreground"> • أمر البيع: </span>
              {soNumber(completeTarget.salesOrderId)}
            </div>
            <div className="space-y-1 rounded border p-2">
              {(completeInfo?.lines ?? []).map((it) => (
                <div key={it.productId} className="flex flex-wrap items-center justify-between gap-2">
                  <span title={`${it.productName} (${it.productCode})`} className="min-w-0 flex-1 basis-full truncate sm:basis-0">{`${it.productName} (${it.productCode})`}</span>
                  <span className="whitespace-nowrap text-muted-foreground">
                    {`هذا التوصيل ${it.quantity} ${it.unit}`}
                    {it.ordered != null && ` • مطلوب ${it.ordered} • متبقي الطلب ${it.soRemaining}`}
                  </span>
                </div>
              ))}
            </div>
            {completeNcrs && completeNcrs.length > 0 && (
              <p className="font-medium text-amber-700">
                تحذير: يوجد {completeNcrs.length} بلاغ عدم مطابقة مفتوح على أصناف هذا التوصيل — راجع الجودة قبل الإتمام.
              </p>
            )}
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!shipTarget}
        onOpenChange={(open) => { if (!open) { setShipTarget(null); setCarrier(''); setTrackingNumber(''); } }}
        title="شحن التوصيل"
        description={shipTarget ? `شحن التوصيل ${shipTarget.deliveryNumber} — أدخل بيانات الناقل` : ''}
        confirmLabel="تأكيد الشحن"
        onConfirm={handleShip}
        isLoading={shipDelivery.isPending}
      >
        <div className="space-y-3 mt-2">
          <div>
            <label htmlFor="ship-carrier" className="block text-xs font-medium mb-1 leading-snug">الناقل</label>
            <input id="ship-carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="SMSA, Aramex..." className="h-10 w-full rounded-md border bg-background px-3 py-1.5 text-sm" />
          </div>
          <div>
            <label htmlFor="ship-tracking" className="block text-xs font-medium mb-1 leading-snug">رقم التتبع</label>
            <input id="ship-tracking" value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} placeholder="TRK-..." className="h-10 w-full rounded-md border bg-background px-3 py-1.5 text-sm" />
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!returnTarget}
        onOpenChange={(open) => { if (!open) setReturnTarget(null); }}
        title="إرجاع مبيعات"
        description={returnTarget ? `إرجاع من التوصيل ${returnTarget.deliveryNumber} — حدد الكميات والسبب` : ''}
        confirmLabel="إنشاء وترحيل الإرجاع"
        onConfirm={handleCreateReturn}
        isLoading={createReturn.isPending || postReturn.isPending}
        confirmDisabled={returnGate.loading || returnGate.blocked}
      >
        <PostingGateAlert issues={returnGate.issues} loading={returnGate.loading} onRetry={returnGate.retryPeriodCheck} />
        <div className="space-y-3 mt-2 max-h-[50vh] overflow-y-auto">
          {returnTarget && (
            <div className="space-y-2 rounded border p-2">
              {returnTarget.items.map((it) => (
                // `flex-wrap` + `min-w-0` + `w-full sm:w-20`: three
                // non-negotiable widths (truncating name, quantity text, 80px
                // number input) in a non-wrapping row overflowed the 240px
                // dialog body.
                <div key={it.productId} className="flex flex-wrap items-center gap-2 text-xs">
                  <span title={`${it.productName} (${it.productCode})`} className="min-w-0 flex-1 basis-full truncate sm:basis-0">{`${it.productName} (${it.productCode})`}</span>
                  <span className="whitespace-nowrap text-muted-foreground">{`تم توصيل ${it.quantity} ${it.unit}`}</span>
                  <input
                    type="number"
                    min={0}
                    max={it.quantity}
                    value={returnQuantities[it.productId] ?? 0}
                    onChange={(e) => setReturnQuantities((prev) => ({ ...prev, [it.productId]: Math.max(0, Number(e.target.value) || 0) }))}
                    aria-label={`كمية الإرجاع للمنتج ${it.productName}`}
                    className="h-10 w-full rounded border bg-background px-2 py-1 text-sm sm:w-20"
                  />
                </div>
              ))}
            </div>
          )}
          <div>
            <label htmlFor="return-ncr" className="block text-xs font-medium mb-1 leading-snug">تقرير عدم مطابقة مرتبط (اختياري — للربط فقط)</label>
            <select
              id="return-ncr"
              value={returnNcrId}
              onChange={(e) => setReturnNcrId(e.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3 py-1.5 text-sm"
            >
              <option value="">بدون ربط</option>
              {(returnNcrs ?? []).map((n) => (
                <option key={n.id} value={n.id}>{n.ncrNumber} — {n.title}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="return-reason" className="block text-xs font-medium mb-1 leading-snug">سبب الإرجاع *</label>
            <textarea id="return-reason" value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="سبب الإرجاع..." rows={2} className="w-full rounded-md border bg-background px-3 py-1.5 text-sm" />
          </div>
          {returns && returns.length > 0 && (
            <p className="text-[11px] text-muted-foreground">يوجد {returns.filter((r: { deliveryId: string }) => r.deliveryId === returnTarget?.id).length} إرجاع سابق لهذا التوصيل.</p>
          )}
        </div>
      </ConfirmDialog>

      <DocPrintDialog
        open={!!printTarget}
        onClose={() => setPrintId(null)}
        title="سند تسليم"
        docNumber={`رقم التسليم: ${printTarget?.deliveryNumber ?? ''}`}
        reportCode="delivery-note-print"
        fields={printFields}
        lines={printLines}
        notes={printTarget?.notes}
      />
    </EntityPageLayout>
  );
}
