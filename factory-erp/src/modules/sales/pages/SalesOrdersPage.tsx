import { useState, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useSalesOrders, useSalesDeliveries, useSalesQuotations, useSalesCustomers, useConfirmSalesOrder, useCancelSalesOrder, useCreateDelivery, useShortCloseSalesOrder, useCustomerExposure } from '../hooks/useSales';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DocPrintDialog, type DocLine } from '../../../components/feedback/DocPrintDialog';
import { SelectField } from '../../../components/forms/SelectField';
import { warehouseOption } from '../../../lib/selectLabels';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useAuthStore } from '../../../stores/authStore';
import { toBusinessReportData } from '../../../lib/document/legacy';
import { arDate } from '../../../lib/arLocale';
import { DocumentExportMenu } from '../../../components/feedback/DocumentExportMenu';
import type { SalesOrder } from '../../../types/firebase/sales_orders';
import type { Delivery } from '../../../types/firebase/deliveries';
import type { Timestamp } from 'firebase/firestore';
import { normalizeSalesLineForQuantity } from '../../../services/SalesService';
import { toUserMessage } from '../../../lib/errorMessages';

// C15: a locale-less `toLocaleDateString()` in an RTL cell — the numeral system
// followed the browser, so the same date read differently screen to screen.
// `arDate` pins `ar-EG` and accepts every shape a stored timestamp arrives in.
const fmtDate = (ts?: Timestamp) => arDate(ts);
// DISPLAY ONLY: frozen at page load for the "order age" display line (avoids impure Date.now() in render).
const PAGE_LOADED_AT = Date.now();

const orderColumnHelper = createColumnHelper<SalesOrder>();

/**
 * Client-side search predicate (display only). Movement `?search=` deep-links
 * carry a Firestore doc id, which never appears in the number/status text —
 * so an exact doc-id term isolates its record while all other terms keep the
 * existing substring behavior.
 */
// Display-only predicate exported for unit tests; no state, hooks, or behavior.
// eslint-disable-next-line react-refresh/only-export-components
export function salesOrderMatchesSearch(o: SalesOrder, rawSearch: string): boolean {
  const trimmed = rawSearch.trim();
  if (!trimmed) return true;
  if (o.id === trimmed) return true;
  return [o.soNumber, o.customerId, o.orderedBy, o.status]
    .join(' ')
    .toLowerCase()
    .includes(trimmed.toLowerCase());
}

// G06: exposure figure + over-limit badge fed by the existing
// getCustomerExposure finder (shared react-query cache with CustomersPage,
// so repeated customers fetch once). Shown next to the limit-vs-order lines.
function CreditExposureLine({ customerId, additional }: { customerId: string; additional: number }) {
  const { data: exposure } = useCustomerExposure(customerId);
  const fmtCurrency = useFormatCurrency();
  if (!exposure || exposure.limit == null) return null;
  const overLimit = exposure.total + additional > exposure.limit + 0.005;
  return (
    <div>
      <div className="text-muted-foreground">
        المكشوف {fmtCurrency(exposure.total)} (ذمم {fmtCurrency(exposure.arOpen)} + طلبات {fmtCurrency(exposure.ordersOpen)})
      </div>
      {overLimit && <div className="font-medium text-red-600">يتجاوز الحد الائتماني</div>}
    </div>
  );
}

export default function SalesOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const { data: orders, isLoading } = useSalesOrders();
  const { data: deliveries } = useSalesDeliveries();
  const { data: quotations } = useSalesQuotations();
  const { data: salesCustomers } = useSalesCustomers();
  const confirmSalesOrder = useConfirmSalesOrder();
  const cancelSalesOrder = useCancelSalesOrder();
  const createDelivery = useCreateDelivery();
  const shortCloseOrder = useShortCloseSalesOrder();
  const canApprove = hasPermission('sales:approve');
  const canWrite = hasPermission('sales:write');
  const { customerName, warehousesMap, warehouseName } = useReferenceData();
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();
  const defaultWarehouseId = useDefaultWarehouseId();

  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link reader: seed the existing search state
  // from ?search= only; absent param keeps the default. A doc-id term
  // isolates via the exact-id branch of salesOrderMatchesSearch below.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [cancelTarget, setCancelTarget] = useState<SalesOrder | null>(null);
  const [createDeliveryTarget, setCreateDeliveryTarget] = useState<SalesOrder | null>(null);
  const [deliveryWarehouseId, setDeliveryWarehouseId] = useState('');
  const [deliveryRecipient, setDeliveryRecipient] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliveryQuantities, setDeliveryQuantities] = useState<Record<string, number>>({});
  const [shortCloseTarget, setShortCloseTarget] = useState<SalesOrder | null>(null);
  const [shortCloseReason, setShortCloseReason] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [printId, setPrintId] = useState<string | null>(null);

  // G06: single exposure read for the open create-delivery dialog (shares the
  // customerExposure cache with the table lines) — feeds the dialog panel and
  // the actionable over-limit error message.
  const { data: deliveryTargetExposure } = useCustomerExposure(createDeliveryTarget?.customerId);

  const handleSearch = useCallback((value: string) => setSearch(value), []);

  // Print (sales order) — derived from the row being printed.
  const printTarget = printId ? (orders ?? []).find((o) => o.id === printId) : undefined;
  const printLines: DocLine[] = (printTarget?.items ?? []).map((it) => ({
    code: it.productCode,
    name: it.productName,
    quantity: String(it.quantity),
    unit: it.unit,
    unitPrice: fmtCurrency(it.unitPrice),
    total: fmtCurrency(it.totalPrice),
  }));
  const printTotals = printTarget
    ? [
        ...(printTarget.discountTotal && printTarget.discountTotal > 0
          ? [{ label: 'الخصم', value: fmtCurrency(printTarget.discountTotal) }]
          : []),
        { label: 'الضريبة', value: fmtCurrency(printTarget.tax) },
        { label: 'الإجمالي', value: fmtCurrency(printTarget.total), strong: true },
      ]
    : [];
  const printFields = printTarget
    ? [
        { label: 'العميل', value: customerName(printTarget.customerId) },
        ...(printTarget.warehouseId ? [{ label: 'المستودع', value: warehouseName(printTarget.warehouseId) }] : []),
        ...(printTarget.deliveryDate ? [{ label: 'تاريخ التسليم المطلوب', value: printTarget.deliveryDate.toDate().toLocaleDateString('ar-EG') }] : []),
      ]
    : [];

  const deliveryCountBySO = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of deliveries ?? []) {
      m.set(d.salesOrderId, (m.get(d.salesOrderId) ?? 0) + 1);
    }
    return m;
  }, [deliveries]);

  // DISPLAY ONLY: group deliveries per SO for numbers/dates (read-only, no new queries).
  const deliveriesBySO = useMemo(() => {
    const m = new Map<string, Delivery[]>();
    for (const d of deliveries ?? []) {
      const list = m.get(d.salesOrderId);
      if (list) list.push(d);
      else m.set(d.salesOrderId, [d]);
    }
    return m;
  }, [deliveries]);

  // DISPLAY ONLY: delivered qty per SO line from COMPLETED deliveries only
  // (mirrors SalesService.getDeliveredByProduct semantics — shipped/pending are in-transit, not delivered).
  const completedDeliveredBySO = useMemo(() => {
    const m = new Map<string, Map<string, number>>();
    for (const d of deliveries ?? []) {
      if (d.status !== 'completed') continue;
      let per = m.get(d.salesOrderId);
      if (!per) {
        per = new Map<string, number>();
        m.set(d.salesOrderId, per);
      }
      for (const it of d.items) per.set(it.productId, (per.get(it.productId) ?? 0) + it.quantity);
    }
    return m;
  }, [deliveries]);

  const quotationById = useMemo(() => new Map((quotations ?? []).map((q) => [q.id, q])), [quotations]);

  const creditLimitByCustomer = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of salesCustomers ?? []) {
      if (typeof c.creditLimit === 'number') m.set(c.id, c.creditLimit);
    }
    return m;
  }, [salesCustomers]);

  // DISPLAY ONLY: ordered vs delivered(completed) vs remaining per order (quantities only; units may differ per line).
  const progressOf = (o: SalesOrder) => {
    const per = completedDeliveredBySO.get(o.id);
    let ordered = 0;
    let delivered = 0;
    for (const it of o.items) {
      ordered += it.quantity;
      delivered += Math.min(per?.get(it.productId) ?? 0, it.quantity);
    }
    return { ordered, delivered, remaining: Math.max(0, ordered - delivered) };
  };

  const ageDaysOf = (o: SalesOrder) =>
    o.createdAt?.toDate ? Math.max(0, Math.floor((PAGE_LOADED_AT - o.createdAt.toDate().getTime()) / 86400000)) : null;

  const shortCloseLines = useMemo(() => {
    if (!shortCloseTarget) return [];
    const per = completedDeliveredBySO.get(shortCloseTarget.id);
    return shortCloseTarget.items.map((it) => {
      const delivered = Math.min(per?.get(it.productId) ?? 0, it.quantity);
      const remaining = Math.max(0, it.quantity - delivered);
      return { ...it, delivered, remaining, remainingValue: remaining * it.unitPrice };
    });
  }, [shortCloseTarget, completedDeliveredBySO]);
  const shortCloseRemainingValue = shortCloseLines.reduce((s, l) => s + l.remainingValue, 0);

  const createDeliveryProgress = useMemo(() => {
    const m = new Map<string, { delivered: number; remaining: number }>();
    if (!createDeliveryTarget) return m;
    const per = completedDeliveredBySO.get(createDeliveryTarget.id);
    for (const it of createDeliveryTarget.items) {
      const delivered = per?.get(it.productId) ?? 0;
      m.set(it.productId, { delivered, remaining: Math.max(0, it.quantity - delivered) });
    }
    return m;
  }, [createDeliveryTarget, completedDeliveredBySO]);
  const createDeliveryHasPrior = [...createDeliveryProgress.values()].some((p) => p.delivered > 0);
  // G06: show the credit panel in the dialog only when the customer has a limit.
  const createDeliveryTargetHasLimit =
    !!createDeliveryTarget && creditLimitByCustomer.get(createDeliveryTarget.customerId) != null;

   const openCreateDelivery = (o: SalesOrder) => {
     setCreateDeliveryTarget(o);
     // The order's warehouse wins; otherwise fall back to the configured
     // system default (General Settings).
     setDeliveryWarehouseId(o.warehouseId || defaultWarehouseId || '');
     const q: Record<string, number> = {};
     // Compute completed deliveries for this order to get remaining quantities
     const deliveredPer = new Map<string, number>();
     for (const d of deliveries ?? []) {
       if (d.status !== 'completed' || d.salesOrderId !== o.id) continue;
       for (const it of d.items) {
         deliveredPer.set(it.productId, (deliveredPer.get(it.productId) ?? 0) + it.quantity);
       }
     }
     for (const it of o.items) {
       const delivered = deliveredPer.get(it.productId) ?? 0;
       const remaining = Math.max(0, it.quantity - delivered);
       q[it.productId] = remaining;
     }
     setDeliveryQuantities(q);
   };

  const handleCreateDelivery = async () => {
    if (!createDeliveryTarget || !user) return;
    const items = createDeliveryTarget.items
      .map((it) => normalizeSalesLineForQuantity(it, deliveryQuantities[it.productId] ?? it.quantity))
      .filter((it) => it.quantity > 0);
    if (items.length === 0) {
      toast({ type: 'error', title: 'خطأ', description: 'يجب تحديد كمية موجبة لسطر واحد على الأقل.' });
      return;
    }
    try {
      await createDelivery.mutateAsync({
        salesOrderId: createDeliveryTarget.id,
        customerId: createDeliveryTarget.customerId,
        items,
        deliveredBy: user.id,
        recipient: deliveryRecipient || undefined,
        warehouseId: deliveryWarehouseId || createDeliveryTarget.warehouseId || '',
        notes: deliveryNotes || undefined,
      });
      toast({ type: 'success', title: 'تم إنشاء التوصيل', description: 'تم إنشاء طلب التوصيل بنجاح.' });
      setCreateDeliveryTarget(null);
      setDeliveryWarehouseId('');
      setDeliveryRecipient('');
      setDeliveryNotes('');
      setDeliveryQuantities({});
    } catch (e) {
      const raw = toUserMessage(e, { fallback: 'فشل إنشاء التوصيل.' });
      // G06: the service error carries numbers but no customer identity — wrap
      // it here (service message untouched, confirm/post paths unaffected).
      const description = /Credit limit exceeded/.test(raw)
        ? deliveryTargetExposure && deliveryTargetExposure.limit != null
          ? `العميل "${customerName(createDeliveryTarget.customerId)}" تجاوز الحد الائتماني: المكشوف ${fmtCurrency(deliveryTargetExposure.total)} (ذمم ${fmtCurrency(deliveryTargetExposure.arOpen)} + طلبات ${fmtCurrency(deliveryTargetExposure.ordersOpen)}) + هذا الطلب ${fmtCurrency(createDeliveryTarget.total)} يتجاوز الحد ${fmtCurrency(deliveryTargetExposure.limit)}. حصّل المستحقات أو خفّض الكميات قبل إنشاء التوصيل.`
          : `العميل "${customerName(createDeliveryTarget.customerId)}" تجاوز الحد الائتماني — لا يمكن إنشاء التوصيل. ${raw}`
        : raw;
      toast({ type: 'error', title: 'خطأ', description });
    }
  };

  const handleShortClose = async () => {
    if (!shortCloseTarget || !shortCloseReason.trim()) return;
    try {
      await shortCloseOrder.mutateAsync({ id: shortCloseTarget.id, reason: shortCloseReason.trim() });
      toast({ type: 'success', title: 'تم الإغلاق المختصر', description: `تم إغلاق الطلب ${shortCloseTarget.soNumber} مع إلغاء المتبقي.` });
      setShortCloseTarget(null);
      setShortCloseReason('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإغلاق المختصر.' }) });
    }
  };

  const filteredOrders = useMemo(() => {
    const list = orders ?? [];
    if (!search.trim()) return list;
    return list.filter((o) => salesOrderMatchesSearch(o, search));
  }, [orders, search]);

  const handleConfirm = useCallback(async (order: SalesOrder) => {
    try {
      await confirmSalesOrder.mutateAsync(order.id);
      toast({ type: 'success', title: 'تم تأكيد الطلب', description: `تم حجز المخزون للطلب ${order.soNumber}.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تأكيد الطلب.' }) });
    }
  }, [confirmSalesOrder, toast]);

  const handleCancel = useCallback(async () => {
    if (!cancelTarget) return;
    try {
      await cancelSalesOrder.mutateAsync(cancelTarget.id);
      toast({
        type: 'success',
        title: 'تم إلغاء الطلب',
        description: `تم إلغاء الطلب ${cancelTarget.soNumber}${cancelTarget.status === 'approved' ? ' وتحرير المخزون المحجوز.' : '.'}`,
      });
      setCancelTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إلغاء الطلب.' }) });
    }
  }, [cancelTarget, cancelSalesOrder, toast]);

  const mutationLoading = confirmSalesOrder.isPending || cancelSalesOrder.isPending || createDelivery.isPending || shortCloseOrder.isPending;

  const columns = [
    orderColumnHelper.accessor('soNumber', {
      header: 'رقم الأمر',
      cell: (info) => (
        <span className="font-medium">
          {info.getValue()}
          {info.row.original.shortClosed && <span className="ms-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">مغلق مختصراً</span>}
        </span>
      ),
    }),
    orderColumnHelper.accessor((o) => customerName(o.customerId), {
      id: 'customer',
      header: 'العميل',
      cell: (info) => info.getValue(),
    }),
    orderColumnHelper.display({
      id: 'quotation',
      header: 'عرض السعر',
      meta: { className: 'hidden xl:table-cell' },
      cell: (info) => {
        const o = info.row.original;
        return o.quotationId ? (
          <div className="text-xs">
            <Link to="/sales/quotations" className="text-primary hover:underline">
              {quotationById.get(o.quotationId)?.quoteNumber ?? 'عرض السعر'}
            </Link>
            {quotationById.get(o.quotationId) && (
              <div className="whitespace-nowrap text-muted-foreground">
                {`صالح حتى ${fmtDate(quotationById.get(o.quotationId)?.validUntil)} • ${fmtCurrency(quotationById.get(o.quotationId)?.total ?? 0)}`}
              </div>
            )}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
    }),
    orderColumnHelper.display({
      id: 'deliveries',
      header: 'التوصيلات',
      meta: { className: 'hidden xl:table-cell' },
      cell: (info) => {
        const o = info.row.original;
        return (deliveryCountBySO.get(o.id) ?? 0) > 0 ? (
          <div className="text-xs">
            <Link to="/sales/deliveries" className="whitespace-nowrap text-primary hover:underline">
              {`${deliveryCountBySO.get(o.id)} توصيلات`}
            </Link>
            {(deliveriesBySO.get(o.id) ?? []).slice(0, 2).map((d) => (
              <div key={d.id} className="whitespace-nowrap text-muted-foreground">
                {`${d.deliveryNumber} • ${fmtDate(d.createdAt)}${d.status === 'completed' ? ' • مكتملة' : ''}`}
              </div>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
    }),
    orderColumnHelper.display({
      id: 'items',
      header: 'الأصناف',
      // E2/E7: secondary + free text → steps in at `lg`, each line width-bounded
      // with a `title` (D5) so one long product name cannot set the table width.
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => {
        const o = info.row.original;
        return (
          <div className="text-xs">
            {o.items.slice(0, 2).map((it) => (
              <div
                key={it.productId}
                title={`${it.productName} × ${it.quantity} ${it.unit}`}
                className="max-w-[220px] truncate"
              >
                {it.productName}
                {/* C11: `×` is bidi-neutral between an Arabic name and a Latin
                    numeral, so it migrates to the wrong side. */}
                <span aria-hidden="true" className="text-muted-foreground"> × </span>
                <bdi>{`${it.quantity} ${it.unit}`}</bdi>
              </div>
            ))}
            {o.items.length > 2 && (
              <div className="text-muted-foreground">{`+${o.items.length - 2} أصناف أخرى`}</div>
            )}
          </div>
        );
      },
    }),
    orderColumnHelper.display({
      id: 'progress',
      header: 'مطلوب/مسلّم/متبقي',
      meta: { className: 'whitespace-nowrap' },
      cell: (info) => {
        const p = progressOf(info.row.original);
        return (
          <div className="whitespace-nowrap text-xs tabular-nums">
            <span>مطلوب <bdi>{p.ordered}</bdi></span>
            <span className="text-muted-foreground"> • </span>
            <span>مسلّم <bdi>{p.delivered}</bdi></span>
            <span className="text-muted-foreground"> • </span>
            <span className={p.remaining > 0 ? 'font-medium' : 'text-muted-foreground'}>{`متبقي ${p.remaining}`}</span>
          </div>
        );
      },
    }),
    orderColumnHelper.accessor((o) => (o.warehouseId ? warehouseName(o.warehouseId) : ''), {
      id: 'warehouse',
      header: 'المستودع',
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => <span className="text-xs text-muted-foreground">{info.getValue() || '—'}</span>,
    }),
    orderColumnHelper.accessor((o) => o.createdAt?.toDate?.().getTime() ?? 0, {
      id: 'dates',
      header: 'التواريخ',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => {
        const o = info.row.original;
        const age = ageDaysOf(o);
        return (
          <div className="whitespace-nowrap text-xs">
            <div>{`طلب ${fmtDate(o.createdAt)}`}</div>
            <div className="text-muted-foreground">{`مطلوب ${o.deliveryDate ? fmtDate(o.deliveryDate) : '—'}`}</div>
            {age != null && (
              <div className="text-muted-foreground">{`العمر ${age} يوم`}</div>
            )}
          </div>
        );
      },
    }),
    orderColumnHelper.display({
      id: 'credit',
      header: 'الائتمان',
      meta: { className: 'hidden xl:table-cell' },
      cell: (info) => {
        const o = info.row.original;
        return creditLimitByCustomer.get(o.customerId) != null ? (
          <div className="text-xs">
            <div className="whitespace-nowrap text-muted-foreground">{`الحد ${fmtCurrency(creditLimitByCustomer.get(o.customerId) ?? 0)}`}</div>
            <div className="whitespace-nowrap">{`هذا الطلب ${fmtCurrency(o.total)}`}</div>
            {o.total > (creditLimitByCustomer.get(o.customerId) ?? 0) && (
              <div className="font-medium text-red-600 dark:text-red-400">يتجاوز الحد</div>
            )}
            <CreditExposureLine customerId={o.customerId} additional={o.total} />
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        );
      },
    }),
    orderColumnHelper.accessor('total', {
      header: 'الإجمالي',
      // D21: money column.
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const o = info.row.original;
        return (
          <span className="block">
            {fmtCurrency(info.getValue())}
            {o.discountTotal ? <span className="block text-xs text-muted-foreground">{`خصم ${fmtCurrency(o.discountTotal)}`}</span> : null}
          </span>
        );
      },
    }),
    orderColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    orderColumnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      // Up to five status-conditional controls. They wrap, and each has a real
      // 44px hit area plus a keyboard focus ring.
      cell: (info) => {
        const o = info.row.original;
        const actionCls = 'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-md px-2 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';
        return (
          <div className="flex flex-wrap items-center gap-1">
            <button onClick={() => setPrintId(o.id)} className={actionCls}>
              طباعة
            </button>
            {canApprove && o.status === 'pending' && (
              <button
                onClick={() => handleConfirm(o)}
                disabled={mutationLoading}
                className={`${actionCls} text-emerald-700 dark:text-emerald-400`}
              >
                تأكيد
              </button>
            )}
            {canWrite && (o.status === 'pending' || o.status === 'approved') && (
              <button
                onClick={() => setCancelTarget(o)}
                disabled={mutationLoading}
                className={`${actionCls} text-red-600 dark:text-red-400`}
              >
                إلغاء
              </button>
            )}
            {canWrite && (o.status === 'approved' || o.status === 'partially_delivered') && !o.shortClosed && (
              <>
                <button
                  onClick={() => openCreateDelivery(o)}
                  disabled={mutationLoading}
                  className={`${actionCls} text-blue-600 dark:text-blue-400`}
                >
                  {o.status === 'partially_delivered' ? 'توصيل متبقي' : 'إنشاء توصيل'}
                </button>
                <button
                  onClick={() => setShortCloseTarget(o)}
                  disabled={mutationLoading}
                  className={`${actionCls} text-amber-700 dark:text-amber-400`}
                >
                  إغلاق مختصر
                </button>
              </>
            )}
          </div>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: filteredOrders,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  return (
    <EntityPageLayout
      title="أوامر البيع"
      description="إدارة ومتابعة أوامر البيع — يدعم التسليم الجزئي والإغلاق المختصر والشحن"
      actions={
        orders && orders.length > 0 ? (
          <DocumentExportMenu
            canExport
            getData={() =>
              toBusinessReportData(
                orders.map((o) => ({
                  soNumber: o.soNumber,
                  customerId: customerName(o.customerId),
                  status: o.status,
                  total: o.total,
                  orderedBy: o.orderedBy,
                })),
                [
                  { key: 'soNumber', label: 'رقم أمر البيع' },
                  { key: 'customerId', label: 'العميل' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'total', label: 'الإجمالي' },
                  { key: 'orderedBy', label: 'تم الطلب بواسطة' },
                ],
                'sales-orders',
                { reportName: 'تقرير أوامر البيع' },
              )
            }
          />
        ) : undefined
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        searchPlaceholder="بحث في أوامر البيع..."
      />
      <DataTable
        table={table}
        isLoading={isLoading}
        ariaLabel="جدول أوامر البيع"
        emptyMessage={search ? 'لا توجد نتائج مطابقة للبحث.' : 'لا توجد أوامر بيع بعد. تُنشأ أوامر البيع بتحويل عرض سعر معتمد من صفحة عروض الأسعار.'}
        enableColumnResizing
      />
      <PaginationControls
        pageIndex={table.getState().pagination.pageIndex}
        pageCount={table.getPageCount()}
        totalItems={filteredOrders.length}
        pageSize={table.getState().pagination.pageSize}
        onPageChange={(index) => table.setPageIndex(index)}
        onPageSizeChange={(size) => table.setPageSize(size)}
      />

      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        title="إلغاء أمر البيع"
        description={cancelTarget ? `هل تريد إلغاء الطلب ${cancelTarget.soNumber}؟${cancelTarget.status === 'approved' ? ' سيتم تحرير المخزون المحجوز.' : ''}` : ''}
        variant="destructive"
        confirmLabel="تأكيد الإلغاء"
        onConfirm={handleCancel}
        isLoading={cancelSalesOrder.isPending}
      />

      <ConfirmDialog
        open={!!shortCloseTarget}
        onOpenChange={(open) => { if (!open) { setShortCloseTarget(null); setShortCloseReason(''); } }}
        title="إغلاق مختصر"
        description={shortCloseTarget ? `سيتم إغلاق الطلب ${shortCloseTarget.soNumber} وإلغاء الكميات المتبقية. أدخل السبب:` : ''}
        confirmLabel="تأكيد الإغلاق"
        onConfirm={handleShortClose}
        isLoading={shortCloseOrder.isPending}
      >
        {shortCloseTarget && (
          <div className="mt-2 space-y-2 rounded border p-2 text-xs">
            {shortCloseLines.map((l) => (
              // `flex-wrap` + `basis-full` name: the truncating name, the
              // quantity line and nothing else used to sit in one
              // non-wrapping row inside a 240px dialog body.
              <div key={l.productId} className="flex flex-wrap items-center justify-between gap-2">
                <span title={`${l.productName} (${l.productCode})`} className="min-w-0 flex-1 basis-full truncate sm:basis-0">{`${l.productName} (${l.productCode})`}</span>
                <span className="whitespace-nowrap text-muted-foreground">{`مطلوب ${l.quantity} • مسلّم ${l.delivered} • متبقي ${l.remaining} ${l.unit}`}</span>
              </div>
            ))}
            <p className="text-muted-foreground">
              سيُلغى المتبقي فقط بقيمة ≈ {fmtCurrency(shortCloseRemainingValue)} — الكميات المسلّمة عبر توصيلات مكتملة لا تتأثر.
            </p>
          </div>
        )}
        <div className="mt-2">
          <label htmlFor="short-close-reason" className="sr-only">سبب الإغلاق المختصر</label>
          <textarea
            id="short-close-reason"
            value={shortCloseReason}
            onChange={(e) => setShortCloseReason(e.target.value)}
            placeholder="سبب الإغلاق المختصر..."
            rows={2}
            className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!createDeliveryTarget}
        onOpenChange={(open) => {
          if (!open) {
            setCreateDeliveryTarget(null);
            setDeliveryWarehouseId('');
            setDeliveryRecipient('');
            setDeliveryNotes('');
            setDeliveryQuantities({});
          }
        }}
        title="إنشاء طلب توصيل"
        description={createDeliveryTarget ? `توصيل للطلب ${createDeliveryTarget.soNumber} — حدد الكميات لكل صنف` : ''}
        confirmLabel="إنشاء"
        onConfirm={handleCreateDelivery}
        isLoading={createDelivery.isPending}
      >
        <div className="space-y-3 mt-2 max-h-[60vh] overflow-y-auto">
          {createDeliveryTarget && (
            <div className="space-y-2 rounded border p-2">
              {createDeliveryTargetHasLimit && (
                <div className="rounded bg-muted/50 p-1.5 text-xs">
                  <div className="text-muted-foreground">
                    الحد الائتماني {fmtCurrency(creditLimitByCustomer.get(createDeliveryTarget.customerId) ?? 0)}
                  </div>
                  <CreditExposureLine customerId={createDeliveryTarget.customerId} additional={createDeliveryTarget.total} />
                </div>
              )}
              {createDeliveryHasPrior && (
                <p className="text-[11px] text-amber-700">
                  يوجد توصيلات سابقة لهذا الطلب — الكمية التراكمية (السابقة + هذه) يجب ألا تتجاوز المطلوب وإلا سيرفض الحفظ. تحقق من توفر المخزون والحد الائتماني قبل الإنشاء.
                </p>
              )}
              {createDeliveryTarget.items.map((it) => (
                <div key={it.productId} className="flex flex-wrap items-center gap-2 text-xs">
                  <span title={`${it.productName} (${it.productCode})`} className="min-w-0 flex-1 basis-full truncate sm:basis-0">{`${it.productName} (${it.productCode})`}</span>
                  <span className="whitespace-nowrap text-muted-foreground">{`طُلب ${it.quantity} ${it.unit}`}</span>
                  <input
                    type="number"
                    min={0}
                    max={createDeliveryProgress.get(it.productId)?.remaining ?? it.quantity}
                    step={1}
                    value={deliveryQuantities[it.productId] ?? createDeliveryProgress.get(it.productId)?.remaining ?? 0}
                    onChange={(e) => setDeliveryQuantities((prev) => ({ ...prev, [it.productId]: Math.max(0, Number(e.target.value) || 0) }))}
                    aria-label={`كمية التوصيل للمنتج ${it.productName}`}
                    className="h-10 w-full rounded border bg-background px-2 py-1 text-sm sm:w-20"
                  />
                </div>
              ))}
              <div className="space-y-1 border-t pt-1 text-[11px] text-muted-foreground">
                {createDeliveryTarget.items.map((it) => {
                  const p = createDeliveryProgress.get(it.productId);
                  return (
                    <div key={it.productId}>
                      {it.productName}: مسلّم (مكتمل) {p?.delivered ?? 0} • متبقي {p?.remaining ?? it.quantity} {it.unit}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div>
            <SelectField
              label="المستودع"
              value={deliveryWarehouseId}
              onChange={(e) => setDeliveryWarehouseId(e.target.value)}
              options={[...warehousesMap.entries()].map(([id, w]) => warehouseOption({ id, code: w.code, name: w.name }))}
              placeholder="اختر المستودع..."
            />
          </div>
          <div>
            <label htmlFor="delivery-recipient" className="block text-xs font-medium mb-1 leading-snug">المستلم</label>
            <input
              id="delivery-recipient"
              value={deliveryRecipient}
              onChange={(e) => setDeliveryRecipient(e.target.value)}
              placeholder="اسم المستلم..."
              className="h-10 w-full rounded-md border bg-background px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="delivery-notes" className="block text-xs font-medium mb-1 leading-snug">ملاحظات</label>
            <textarea
              id="delivery-notes"
              value={deliveryNotes}
              onChange={(e) => setDeliveryNotes(e.target.value)}
              placeholder="ملاحظات التوصيل..."
              rows={2}
              className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
            />
          </div>
        </div>
      </ConfirmDialog>

      <DocPrintDialog
        open={!!printTarget}
        onClose={() => setPrintId(null)}
        title="أمر بيع"
        docNumber={`رقم الأمر: ${printTarget?.soNumber ?? ''}`}
        reportCode="sales-order-print"
        fields={printFields}
        lines={printLines}
        totals={printTotals}
        notes={printTarget?.notes}
      />
    </EntityPageLayout>
  );
}
