import { useState, useCallback, useMemo, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import { useSalesOrders, useSalesDeliveries, useSalesQuotations, useSalesCustomers, useConfirmSalesOrder, useCancelSalesOrder, useCreateDelivery, useShortCloseSalesOrder, useCustomerExposure } from '../hooks/useSales';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useUsersMap, userNameOf } from '../../../hooks/useUsers';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DocPrintDialog, type DocLine } from '../../../components/feedback/DocPrintDialog';
import { SelectField } from '../../../components/forms/SelectField';
import { warehouseOption } from '../../../lib/selectLabels';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useAuthStore } from '../../../stores/authStore';
import { toBusinessReportData } from '../../../lib/document/legacy';
import { arDate } from '../../../lib/arLocale';
import { SalesExportMenu } from '../components/SalesExportMenu';
import type { SalesOrder } from '../../../types/firebase/sales_orders';
import type { Delivery } from '../../../types/firebase/deliveries';
import type { Timestamp } from 'firebase/firestore';
import { normalizeSalesLineForQuantity } from '../../../services/SalesService';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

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

/**
 * Remaining quantity per ORDER LINE after subtracting completed deliveries.
 *
 * Delivered totals are per PRODUCT, but an order can repeat a product across
 * lines. Applying the whole product total to every line (the old behaviour)
 * showed each line as fully delivered as soon as one was. The pool is consumed
 * in line order instead.
 */
function remainingByLine(
  items: Array<{ productId: string; quantity: number }>,
  deliveredByProduct: Map<string, number> | undefined,
): number[] {
  const left = new Map(deliveredByProduct);
  return items.map((item) => {
    const delivered = left.get(item.productId) ?? 0;
    const consumed = Math.min(delivered, item.quantity);
    left.set(item.productId, delivered - consumed);
    return Math.max(0, item.quantity - consumed);
  });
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
      <div className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
        المكشوف {fmtCurrency(exposure.total)} (ذمم {fmtCurrency(exposure.arOpen)} + طلبات {fmtCurrency(exposure.ordersOpen)})
      </div>
      {overLimit && <div className="font-semibold text-light-error dark:text-dark-error">يتجاوز الحد الائتماني</div>}
    </div>
  );
}

/* ── Warm status pill tones ─────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (the status is never conveyed
 * by colour alone); these classes only re-tone it into the warm palette.
 */
const ORDER_STATUS_PILL: Record<string, string> = {
  pending:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  approved:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  partially_delivered:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  partially_completed:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  shipped:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  processing:
    'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  completed:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  cancelled:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  draft:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

/* ── Inline icon set (lucide-style strokes; no icon font) ───────────────── */
const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function SearchIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function CloseIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg {...iconProps} width="14" height="14" className="ms-1 inline-block">
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

function PrintIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </svg>
  );
}

function TruckIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" />
      <path d="M15 18H9" />
      <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14" />
      <circle cx="17" cy="18" r="2" />
      <circle cx="7" cy="18" r="2" />
    </svg>
  );
}

function ScissorsIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="6" cy="6" r="3" />
      <path d="M8.12 8.12 12 12" />
      <path d="M20 4 8.12 15.88" />
      <circle cx="6" cy="18" r="3" />
      <path d="M14.8 14.8 20 20" />
    </svg>
  );
}

function CheckIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function BanIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="m4.9 4.9 14.2 14.2" />
    </svg>
  );
}

function WarningIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function ReceiptIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
      <path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8" />
      <path d="M12 17.5v-11" />
    </svg>
  );
}

function CloudOffIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m2 2 20 20" />
      <path d="M5.78 5.78A5.5 5.5 0 0 0 6.5 17H17" />
      <path d="M20 15.5A5 5 0 0 0 18.5 6h-1.8A7 7 0 0 0 9.4 3.1" />
    </svg>
  );
}

/* ── Shared warm control classes ────────────────────────────────────────── */
const actionBase =
  'inline-flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-warm px-gutter-sm font-warm-label text-warm-label-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-dark-primary';
const actionPrimary =
  'bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container';
const actionDanger =
  'border border-light-error text-light-error hover:bg-light-error-container/40 dark:border-dark-error dark:text-dark-error dark:hover:bg-dark-error-container/40';
const actionWarning =
  'border border-light-warning text-light-warning hover:bg-light-warning-container/40 dark:border-dark-warning dark:text-dark-warning dark:hover:bg-dark-warning-container/40';
const actionIcon =
  'inline-flex h-11 w-11 items-center justify-center rounded-warm border border-light-outline-variant text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

function isStickyColumn(columnId: string): boolean {
  return columnId === 'actions';
}

export default function SalesOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const { data: orders, isLoading, error, refetch } = useSalesOrders();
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
  const usersMap = useUsersMap(hasPermission('users:read'));
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();
  const defaultWarehouseId = useDefaultWarehouseId();

  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link reader: seed the existing search state
  // from ?search= only; absent param keeps the default. A doc-id term
  // isolates via the exact-id branch of salesOrderMatchesSearch below.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  // Follow LATER changes to ?search= (movement links, browser Back), not just
  // the value present at mount. Typing does not change the URL, so this never
  // overwrites what the user is entering.
  useEffect(() => {
    const term = searchParams.get('search');
    if (term != null) setSearch(term);
  }, [searchParams]);
  const [cancelTarget, setCancelTarget] = useState<SalesOrder | null>(null);
  const [createDeliveryTarget, setCreateDeliveryTarget] = useState<SalesOrder | null>(null);
  const [deliveryWarehouseId, setDeliveryWarehouseId] = useState('');
  const [deliveryRecipient, setDeliveryRecipient] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliveryQuantities, setDeliveryQuantities] = useState<Record<number, number>>({});
  const [shortCloseTarget, setShortCloseTarget] = useState<SalesOrder | null>(null);
  const [shortCloseReason, setShortCloseReason] = useState('');
  // Credit-limit override: the service accepts (and audits) a reason, but a
  // refusal used to be a dead end in the UI. Only an approver may override.
  const [creditOverrideTarget, setCreditOverrideTarget] = useState<SalesOrder | null>(null);
  const [creditOverrideReason, setCreditOverrideReason] = useState('');
  const [creditOverrideError, setCreditOverrideError] = useState('');
  const [deliveryCreditOverride, setDeliveryCreditOverride] = useState('');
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
    const remaining = remainingByLine(o.items, completedDeliveredBySO.get(o.id));
    const ordered = o.items.reduce((sum, it) => sum + it.quantity, 0);
    const remainingTotal = remaining.reduce((sum, qty) => sum + qty, 0);
    return { ordered, delivered: ordered - remainingTotal, remaining: remainingTotal };
  };

  const ageDaysOf = (o: SalesOrder) =>
    o.createdAt?.toDate ? Math.max(0, Math.floor((PAGE_LOADED_AT - o.createdAt.toDate().getTime()) / 86400000)) : null;

  const shortCloseLines = useMemo(() => {
    if (!shortCloseTarget) return [];
    const remaining = remainingByLine(shortCloseTarget.items, completedDeliveredBySO.get(shortCloseTarget.id));
    return shortCloseTarget.items.map((it, idx) => {
      const left = remaining[idx] ?? it.quantity;
      return { ...it, delivered: Math.max(0, it.quantity - left), remaining: left, remainingValue: left * it.unitPrice };
    });
  }, [shortCloseTarget, completedDeliveredBySO]);
  const shortCloseRemainingValue = shortCloseLines.reduce((s, l) => s + l.remainingValue, 0);

  const createDeliveryProgress = useMemo(() => {
    if (!createDeliveryTarget) return { remainingByLine: [] as number[], deliveredByProduct: new Map<string, number>() };
    const per = completedDeliveredBySO.get(createDeliveryTarget.id);
    return {
      remainingByLine: remainingByLine(createDeliveryTarget.items, per),
      deliveredByProduct: per ?? new Map<string, number>(),
    };
  }, [createDeliveryTarget, completedDeliveredBySO]);
  const createDeliveryHasPrior = [...createDeliveryProgress.deliveredByProduct.values()].some((p) => p > 0);
  // G06: show the credit panel in the dialog only when the customer has a limit.
  const createDeliveryTargetHasLimit =
    !!createDeliveryTarget && creditLimitByCustomer.get(createDeliveryTarget.customerId) != null;

  const openCreateDelivery = (o: SalesOrder) => {
    setCreateDeliveryTarget(o);
    // The order's warehouse wins; otherwise fall back to the configured
    // system default (General Settings).
    setDeliveryWarehouseId(o.warehouseId || defaultWarehouseId || '');
    const q: Record<number, number> = {};
    // Compute completed deliveries for this order to get remaining quantities
    const deliveredPer = new Map<string, number>();
    for (const d of deliveries ?? []) {
      if (d.status !== 'completed' || d.salesOrderId !== o.id) continue;
      for (const it of d.items) {
        deliveredPer.set(it.productId, (deliveredPer.get(it.productId) ?? 0) + it.quantity);
      }
    }
    const remaining = remainingByLine(o.items, deliveredPer);
    o.items.forEach((it, idx) => {
      q[idx] = remaining[idx] ?? it.quantity;
    });
    setDeliveryQuantities(q);
  };

  const handleCreateDelivery = async () => {
    if (!createDeliveryTarget || !user) return;
    const items = createDeliveryTarget.items
      .map((it, idx) => normalizeSalesLineForQuantity(it, deliveryQuantities[idx] ?? 0))
      .filter((it) => it.quantity > 0);
    if (items.length === 0) {
      toast({ type: 'error', title: 'خطأ', description: 'يجب تحديد كمية موجبة لسطر واحد على الأقل.' });
      return;
    }
    try {
      await createDelivery.mutateAsync({
        data: {
          salesOrderId: createDeliveryTarget.id,
          customerId: createDeliveryTarget.customerId,
          items,
          deliveredBy: user.id,
          recipient: deliveryRecipient || undefined,
          warehouseId: deliveryWarehouseId || createDeliveryTarget.warehouseId || '',
          notes: deliveryNotes || undefined,
        },
        creditOverrideReason: deliveryCreditOverride.trim() || undefined,
      });
      toast({ type: 'success', title: 'تم إنشاء التوصيل', description: 'تم إنشاء طلب التوصيل بنجاح.' });
      setCreateDeliveryTarget(null);
      setDeliveryWarehouseId('');
      setDeliveryRecipient('');
      setDeliveryNotes('');
      setDeliveryQuantities({});
      setDeliveryCreditOverride('');
    } catch (e) {
      const raw = toUserMessage(e, { fallback: 'فشل إنشاء التوصيل.' });
      // G06: the service error carries numbers but no customer identity — wrap
      // it here (service message untouched, confirm/post paths unaffected).
      const description = /Credit limit exceeded/.test(raw)
        ? deliveryTargetExposure && deliveryTargetExposure.limit != null
          ? `العميل "${customerName(createDeliveryTarget.customerId)}" تجاوز الحد الائتماني: المكشوف ${fmtCurrency(deliveryTargetExposure.total)} (ذمم ${fmtCurrency(deliveryTargetExposure.arOpen)} + طلبات ${fmtCurrency(deliveryTargetExposure.ordersOpen)}) + هذا الطلب ${fmtCurrency(createDeliveryTarget.total)} يتجاوز الحد ${fmtCurrency(deliveryTargetExposure.limit)}. حصّل المستحقات أو خفّض الكميات${canApprove ? ' أو أدخل سبب تجاوز الحد' : ''} قبل إنشاء التوصيل.`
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

  const handleConfirm = useCallback(async (order: SalesOrder, overrideReason?: string) => {
    try {
      await confirmSalesOrder.mutateAsync({ id: order.id, creditOverrideReason: overrideReason });
      toast({ type: 'success', title: 'تم تأكيد الطلب', description: `تم حجز المخزون للطلب ${order.soNumber}.` });
      setCreditOverrideTarget(null);
      setCreditOverrideReason('');
      setCreditOverrideError('');
    } catch (e) {
      const raw = toUserMessage(e, { fallback: 'فشل تأكيد الطلب.' });
      // Only an approver can override, and only a credit refusal is
      // overridable - anything else stays a plain error toast.
      if (canApprove && /Credit limit exceeded/.test(raw)) {
        setCreditOverrideError(raw);
        setCreditOverrideTarget(order);
        return;
      }
      toast({ type: 'error', title: 'خطأ', description: raw });
    }
  }, [confirmSalesOrder, toast, canApprove]);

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
      cell: (info) => {
        const o = info.row.original;
        return (
          <div className="flex flex-col items-start gap-1">
            <span className="font-warm-mono text-warm-mono-md font-semibold text-light-primary dark:text-dark-primary">
              <bdi dir="ltr">{info.getValue()}</bdi>
            </span>
            {o.shortClosed && (
              <span className="inline-flex items-center gap-1 rounded-full bg-light-warning-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                <ScissorsIcon className="h-3 w-3" />
                مغلق مختصراً
              </span>
            )}
          </div>
        );
      },
    }),
    orderColumnHelper.accessor((o) => customerName(o.customerId), {
      id: 'customer',
      header: 'العميل',
      cell: (info) => (
        <span className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">{info.getValue()}</span>
      ),
    }),
    orderColumnHelper.display({
      id: 'quotation',
      header: 'عرض السعر',
      meta: { className: 'hidden xl:table-cell' },
      cell: (info) => {
        const o = info.row.original;
        const q = o.quotationId ? quotationById.get(o.quotationId) : undefined;
        return o.quotationId ? (
          <div className="font-warm-body text-warm-body-sm">
            <Link
              to="/sales/quotations"
              className="font-warm-mono text-warm-mono-sm text-light-primary hover:underline dark:text-dark-primary"
            >
              {q?.quoteNumber ?? 'عرض السعر'}
            </Link>
            {q && (
              <div className="whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {`صالح حتى ${fmtDate(q.validUntil)} • ${fmtCurrency(q.total ?? 0)}`}
              </div>
            )}
          </div>
        ) : (
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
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
          <div className="font-warm-body text-warm-body-sm">
            <Link
              to="/sales/deliveries"
              className="whitespace-nowrap font-warm-label text-warm-label-sm text-light-primary hover:underline dark:text-dark-primary"
            >
              {`${deliveryCountBySO.get(o.id)} توصيلات`}
            </Link>
            {(deliveriesBySO.get(o.id) ?? []).slice(0, 2).map((d) => (
              <div key={d.id} className="whitespace-nowrap font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {`${d.deliveryNumber} • ${fmtDate(d.createdAt)}${d.status === 'completed' ? ' • مكتملة' : ''}`}
              </div>
            ))}
          </div>
        ) : (
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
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
          <div className="font-warm-body text-warm-body-sm">
            {o.items.slice(0, 2).map((it, idx) => (
              <div
                key={`${it.productId}-${idx}`}
                title={`${it.productName} × ${it.quantity} ${it.unit}`}
                className="max-w-[220px] truncate"
              >
                {it.productName}
                {/* C11: `×` is bidi-neutral between an Arabic name and a Latin
                    numeral, so it migrates to the wrong side. */}
                <span aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant"> × </span>
                <bdi>{`${it.quantity} ${it.unit}`}</bdi>
              </div>
            ))}
            {o.items.length > 2 && (
              <div className="font-warm-label text-warm-label-sm text-light-primary dark:text-dark-primary">{`+${o.items.length - 2} أصناف أخرى`}</div>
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
        const pct = p.ordered > 0 ? Math.round((p.delivered / p.ordered) * 100) : 0;
        return (
          <div className="whitespace-nowrap">
            <div className="font-warm-mono text-warm-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface" dir="ltr">
              {p.ordered} / {p.delivered} /{' '}
              <span className={p.remaining > 0 ? 'font-semibold text-light-warning dark:text-dark-warning' : ''}>{p.remaining}</span>
            </div>
            <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              نسبة التسليم{' '}
              <bdi dir="ltr">{pct}%</bdi>
            </div>
          </div>
        );
      },
    }),
    orderColumnHelper.accessor((o) => (o.warehouseId ? warehouseName(o.warehouseId) : ''), {
      id: 'warehouse',
      header: 'المستودع',
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {info.getValue() || '—'}
        </span>
      ),
    }),
    orderColumnHelper.accessor((o) => o.createdAt?.toDate?.().getTime() ?? 0, {
      id: 'dates',
      header: 'التواريخ',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => {
        const o = info.row.original;
        const age = ageDaysOf(o);
        return (
          <div className="whitespace-nowrap font-warm-body text-warm-body-sm">
            <div>
              طلب <bdi className="font-warm-mono">{fmtDate(o.createdAt)}</bdi>
            </div>
            <div className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              مطلوب <bdi className="font-warm-mono">{o.deliveryDate ? fmtDate(o.deliveryDate) : '—'}</bdi>
            </div>
            {age != null && (
              <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                العمر <bdi className="font-warm-mono">{age}</bdi> يوم
              </div>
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
        const limit = creditLimitByCustomer.get(o.customerId);
        return limit != null ? (
          <div className="font-warm-body text-warm-body-sm">
            <div className="whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">
              الحد <bdi className="font-warm-mono tabular-nums">{fmtCurrency(limit)}</bdi>
            </div>
            <div className="whitespace-nowrap">
              الأمر <bdi className="font-warm-mono tabular-nums">{fmtCurrency(o.total)}</bdi>
            </div>
            {o.total > limit + 0.005 && (
              <div className="inline-flex items-center gap-1 rounded-full bg-light-error-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
                <WarningIcon className="h-3 w-3" />
                يتجاوز الحد
              </div>
            )}
            <CreditExposureLine customerId={o.customerId} additional={o.total} />
          </div>
        ) : (
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
        );
      },
    }),
    orderColumnHelper.accessor('total', {
      header: 'الإجمالي',
      // D21: money column.
      meta: { className: 'text-end whitespace-nowrap' },
      cell: (info) => {
        const o = info.row.original;
        return (
          <span className="block">
            <span className="font-warm-mono text-warm-mono-md font-semibold tabular-nums" dir="ltr">
              {fmtCurrency(info.getValue())}
            </span>
            {o.discountTotal ? (
              <span className="block font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                خصم <bdi className="font-warm-mono tabular-nums">{fmtCurrency(o.discountTotal)}</bdi>
              </span>
            ) : null}
          </span>
        );
      },
    }),
    orderColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} className={ORDER_STATUS_PILL[info.getValue()] ?? ''} />,
    }),
    orderColumnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      // Up to five status-conditional controls. They wrap, and each has a real
      // 44px hit area plus a keyboard focus ring.
      meta: { className: 'whitespace-nowrap' },
      cell: (info) => {
        const o = info.row.original;
        return (
          <div className="flex flex-wrap items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setPrintId(o.id)}
              aria-label={`طباعة الأمر ${o.soNumber}`}
              title="طباعة"
              className={actionIcon}
            >
              <PrintIcon className="h-5 w-5" />
            </button>
            {canApprove && o.status === 'pending' && (
              <button
                type="button"
                onClick={() => handleConfirm(o)}
                disabled={mutationLoading}
                className={cn(actionBase, actionPrimary)}
              >
                <CheckIcon className="h-4 w-4" />
                تأكيد
              </button>
            )}
            {canWrite && (o.status === 'pending' || o.status === 'approved') && (
              <button
                type="button"
                onClick={() => setCancelTarget(o)}
                disabled={mutationLoading}
                className={cn(actionBase, actionDanger)}
              >
                <BanIcon className="h-4 w-4" />
                إلغاء
              </button>
            )}
            {canWrite && (o.status === 'approved' || o.status === 'partially_delivered') && !o.shortClosed && (
              <>
                <button
                  type="button"
                  onClick={() => openCreateDelivery(o)}
                  disabled={mutationLoading}
                  className={cn(actionBase, actionPrimary)}
                >
                  <TruckIcon className="h-4 w-4" />
                  {o.status === 'partially_delivered' ? 'توصيل متبقي' : 'إنشاء توصيل'}
                </button>
                <button
                  type="button"
                  onClick={() => setShortCloseTarget(o)}
                  disabled={mutationLoading}
                  className={cn(actionBase, actionWarning)}
                >
                  <ScissorsIcon className="h-4 w-4" />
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

  const rowCount = filteredOrders.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            أوامر البيع
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة ومتابعة أوامر البيع — يدعم التسليم الجزئي والإغلاق المختصر والشحن
          </p>
        </div>
        {orders && orders.length > 0 && (
          <SalesExportMenu
            canExport
            getData={() =>
              toBusinessReportData(
                // Export what the table SHOWS: exporting the whole collection
                // while a search/status filter is active produced a file that
                // silently did not match the screen.
                filteredOrders.map((o) => ({
                  soNumber: o.soNumber,
                  customerId: customerName(o.customerId),
                  status: o.status,
                  total: o.total,
                  orderedBy: userNameOf(usersMap, o.orderedBy),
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
        )}
      </header>

      {/* Search toolbar */}
      <section
        aria-label="البحث في أوامر البيع"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative flex w-full items-center sm:w-[320px]">
          <SearchIcon className="pointer-events-none absolute start-gutter-md h-5 w-5 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <input
            type="search"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="بحث في أوامر البيع..."
            aria-label="بحث في أوامر البيع"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-10 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              aria-label="مسح البحث"
              className="absolute end-gutter-xs inline-flex h-9 w-9 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          إجمالي الأوامر: <bdi className="font-warm-mono tabular-nums">{orders?.length ?? 0}</bdi>
          {search.trim() && (
            <>
              {' '}
              — المطابق: <bdi className="font-warm-mono tabular-nums">{rowCount}</bdi>
            </>
          )}
        </div>
      </section>

      {/* Content: skeleton → error → empty → table */}
      {isLoading ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل أوامر البيع"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </section>
      ) : error ? (
        <section
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
        >
          <CloudOffIcon className="h-9 w-9 text-light-error dark:text-dark-error" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">
              تعذّر تحميل قائمة أوامر البيع
            </h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(error, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch?.()}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            إعادة المحاولة
          </button>
        </section>
      ) : rowCount === 0 ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <ReceiptIcon className="h-6 w-6" />
          </span>
          <h2 className="font-warm-headline text-warm-title-lg">
            {search ? 'لا توجد نتائج مطابقة للبحث' : 'لا توجد أوامر بيع حالياً'}
          </h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {search
              ? 'لا توجد نتائج مطابقة للبحث.'
              : 'لا توجد أوامر بيع بعد. تُنشأ أوامر البيع بتحويل عرض سعر معتمد من صفحة عروض الأسعار.'}
          </p>
          {search && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              className="mt-gutter-xs inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              مسح البحث
            </button>
          )}
        </section>
      ) : (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1440px] border-collapse text-start" aria-label="جدول أوامر البيع">
              <caption className="sr-only">جدول أوامر البيع</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = isStickyColumn(header.column.id);
                      const headerContent = (
                        <span className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? <SortCaret direction="asc" /> : sorted === 'desc' ? <SortCaret direction="desc" /> : null}
                        </span>
                      );
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                          className={cn(
                            'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                            metaClass,
                            sticky &&
                              'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container text-start dark:border-dark-outline-variant dark:bg-dark-surface-container',
                          )}
                        >
                          {canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="cursor-pointer select-none rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                            >
                              {headerContent}
                            </button>
                          ) : (
                            headerContent
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    className="group bg-light-surface-container-lowest align-middle transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = isStickyColumn(cell.column.id);
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-md align-middle',
                            metaClass,
                            sticky &&
                              'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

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
        confirmDisabled={!shortCloseReason.trim()}
        isLoading={shortCloseOrder.isPending}
      >
        {shortCloseTarget && (
          <div className="mt-2 space-y-2 rounded border p-2 text-xs">
            {shortCloseLines.map((l, idx) => (
              // `flex-wrap` + `basis-full` name: the truncating name, the
              // quantity line and nothing else used to sit in one
              // non-wrapping row inside a 240px dialog body.
              <div key={`${l.productId}-${idx}`} className="flex flex-wrap items-center justify-between gap-2">
                <span title={`${l.productName} (${l.productCode})`} className="min-w-0 flex-1 basis-full truncate sm:basis-0">{`${l.productName} (${l.productCode})`}</span>
                <span className="whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">{`مطلوب ${l.quantity} • مسلّم ${l.delivered} • متبقي ${l.remaining} ${l.unit}`}</span>
              </div>
            ))}
            <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
            className="w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-1.5 text-sm"
          />
        </div>
      </ConfirmDialog>

      {/* Credit-limit override: opened only after a credit refusal, only for
          approvers. The reason is required and is audited by the service. */}
      <ConfirmDialog
        open={!!creditOverrideTarget}
        onOpenChange={(open) => {
          if (!open) {
            setCreditOverrideTarget(null);
            setCreditOverrideReason('');
            setCreditOverrideError('');
          }
        }}
        title="تجاوز الحد الائتماني"
        description={creditOverrideTarget ? `الطلب ${creditOverrideTarget.soNumber} يتجاوز الحد الائتماني للعميل. أدخل سبب التجاوز لإتمام التأكيد.` : ''}
        confirmLabel="تأكيد مع التجاوز"
        onConfirm={() => creditOverrideTarget && void handleConfirm(creditOverrideTarget, creditOverrideReason.trim())}
        confirmDisabled={!creditOverrideReason.trim()}
        isLoading={confirmSalesOrder.isPending}
      >
        <div className="space-y-3">
          {creditOverrideError && (
            <p className="rounded-warm bg-light-error-container/40 p-2 text-xs text-light-on-error-container dark:bg-dark-error-container/30 dark:text-dark-on-error-container">
              {creditOverrideError}
            </p>
          )}
          <div>
            <label htmlFor="credit-override-reason" className="mb-1 block text-xs font-medium">سبب التجاوز *</label>
            <textarea
              id="credit-override-reason"
              value={creditOverrideReason}
              onChange={(e) => setCreditOverrideReason(e.target.value)}
              placeholder="مثال: عميل رئيسي، موافقة الإدارة المالية"
              rows={2}
              className="w-full rounded-warm border bg-light-surface-container-lowest px-3 py-1.5 text-sm dark:bg-dark-surface-container"
            />
          </div>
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
            setDeliveryCreditOverride('');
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
                  <div className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    الحد الائتماني {fmtCurrency(creditLimitByCustomer.get(createDeliveryTarget.customerId) ?? 0)}
                  </div>
                  <CreditExposureLine customerId={createDeliveryTarget.customerId} additional={createDeliveryTarget.total} />
                </div>
              )}
              {createDeliveryTargetHasLimit && canApprove && (
                <div>
                  <label htmlFor="delivery-credit-override" className="mb-1 block text-[11px] font-medium leading-snug">
                    سبب تجاوز الحد الائتماني (اختياري — يُسجَّل في سجل التدقيق)
                  </label>
                  <textarea
                    id="delivery-credit-override"
                    value={deliveryCreditOverride}
                    onChange={(e) => setDeliveryCreditOverride(e.target.value)}
                    placeholder="مثال: عميل رئيسي، موافقة الإدارة المالية"
                    rows={2}
                    className="h-16 w-full rounded-warm border bg-light-surface-container-lowest px-2 py-1 text-xs dark:bg-dark-surface-container"
                  />
                </div>
              )}
              {createDeliveryHasPrior && (
                <p className="text-[11px] text-amber-700">
                  يوجد توصيلات سابقة لهذا الطلب — الكمية التراكمية (السابقة + هذه) يجب ألا تتجاوز المطلوب وإلا سيرفض الحفظ. تحقق من توفر المخزون والحد الائتماني قبل الإنشاء.
                </p>
              )}
              {createDeliveryTarget.items.map((it, idx) => (
                <div key={`${it.productId}-${idx}`} className="flex flex-wrap items-center gap-2 text-xs">
                  <span title={`${it.productName} (${it.productCode})`} className="min-w-0 flex-1 basis-full truncate sm:basis-0">{`${it.productName} (${it.productCode})`}</span>
                  <span className="whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">{`طُلب ${it.quantity} ${it.unit}`}</span>
                  <input
                    type="number"
                    min={0}
                    max={createDeliveryProgress.remainingByLine[idx] ?? it.quantity}
                    step={1}
                    value={deliveryQuantities[idx] ?? createDeliveryProgress.remainingByLine[idx] ?? 0}
                    onChange={(e) => setDeliveryQuantities((prev) => ({ ...prev, [idx]: Math.max(0, Number(e.target.value) || 0) }))}
                    aria-label={`كمية التوصيل للمنتج ${it.productName}`}
                    className="h-10 w-full rounded border bg-light-surface-container-lowest dark:bg-dark-surface-container px-2 py-1 text-sm sm:w-20"
                  />
                </div>
              ))}
              <div className="space-y-1 border-t pt-1 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {createDeliveryTarget.items.map((it, idx) => {
                  const remaining = createDeliveryProgress.remainingByLine[idx] ?? it.quantity;
                  return (
                    <div key={`${it.productId}-${idx}`}>
                      {it.productName}: مسلّم (مكتمل) {Math.max(0, it.quantity - remaining)} • متبقي {remaining} {it.unit}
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
              className="h-10 w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-1.5 text-sm"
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
              className="w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-1.5 text-sm"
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
    </div>
  );
}
