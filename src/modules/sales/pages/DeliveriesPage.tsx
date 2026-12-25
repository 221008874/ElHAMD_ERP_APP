import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from '@tanstack/react-table';
import {
  Ban,
  CircleAlert,
  CircleCheck,
  Info,
  Lock,
  Package,
  Printer,
  RotateCcw,
  Search,
  TriangleAlert,
  Truck,
  X,
} from 'lucide-react';
import {
  useSalesDeliveries,
  useSalesOrders,
  useCompleteDelivery,
  useShipDelivery,
  useCreateSalesReturn,
  usePostSalesReturn,
  useCancelSalesReturn,
  useSalesReturns,
} from '../hooks/useSales';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useOpenNcrsForProducts } from '../../quality/hooks/useQuality';
import { DocPrintDialog, type DocLine } from '../../../components/feedback/DocPrintDialog';
import { PostingGateAlert } from '../../../components/forms/PostingGateAlert';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { toBusinessReportData } from '../../../lib/document/legacy';
import { arDate } from '../../../lib/arLocale';
import { cn } from '../../../lib/utils';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import type { Delivery } from '../../../types/firebase/deliveries';
import type { Timestamp } from 'firebase/firestore';
import { useUserList } from '../../../hooks/useUsers';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { toUserMessage } from '../../../lib/errorMessages';
import {
  DeliveryDialog,
  deliveryDialogCancelButton,
  deliveryDialogDestructiveButton,
  deliveryDialogPrimaryButton,
  deliveryFieldClass,
  deliveryFieldLabelClass,
} from '../components/delivery-dialog';
import { DeliveryExportMenu } from '../components/delivery-export-menu';

/**
 * How long the skeleton may animate before the page admits it cannot load.
 * Same contract the shared DataTable enforced: an offline Firestore stream over
 * an empty cache never resolves nor rejects, so the error branch would be
 * unreachable without a stall timeout.
 */
const LOADING_TIMEOUT_MS = 15_000;

/**
 * Client-side search predicate (display only). Movement `?search=` deep-links
 * carry a Firestore doc id, which never appears in the number/status text —
 * so an exact doc-id term isolates its record while all other terms keep the
 * existing substring behavior.
 */
// Display-only predicate exported for unit tests; no state, hooks, or behavior.
// eslint-disable-next-line react-refresh/only-export-components
export function deliveryMatchesSearch(d: Delivery, rawSearch: string, resolveCustomerName?: (id: string) => string): boolean {
  const trimmed = rawSearch.trim();
  if (!trimmed) return true;
  if (d.id === trimmed) return true;
  return [d.deliveryNumber, d.salesOrderId, d.customerId, resolveCustomerName?.(d.customerId) ?? '', d.status, d.warehouseId, d.carrier ?? '', d.trackingNumber ?? '']
    .join(' ')
    .toLowerCase()
    .includes(trimmed.toLowerCase());
}

const statusTone: Record<string, string> = {
  pending: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  shipped: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  completed: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  cancelled: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

/** Status pill: colour + icon + the shared Arabic label (never colour alone). */
function DeliveryStatusPill({ status }: { status: string }) {
  const key = status.toLowerCase();
  const label = statusLabelsAr[status] ?? statusLabelsAr[key];
  const Icon = key === 'completed' ? CircleCheck : key === 'shipped' ? Truck : key === 'cancelled' ? Ban : Package;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-warm-label text-warm-label-sm',
        statusTone[key] ?? 'bg-light-surface-container text-light-on-surface dark:bg-dark-surface-container dark:text-dark-on-surface',
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {label ?? <bdi dir="ltr">{status}</bdi>}
    </span>
  );
}

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="ms-1 h-3.5 w-3.5"
    >
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

function PagerChevron({ direction, double = false }: { direction: 'prev' | 'next'; double?: boolean }) {
  const single = direction === 'prev' ? '15 18 9 12 15 6' : '9 18 15 12 9 6';
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="rtl:scale-x-[-1]"
    >
      {double ? (
        direction === 'prev' ? (
          <>
            <polyline points="11 17 6 12 11 7" />
            <polyline points="18 17 13 12 18 7" />
          </>
        ) : (
          <>
            <polyline points="13 17 18 12 13 7" />
            <polyline points="6 17 11 12 6 7" />
          </>
        )
      ) : (
        <polyline points={single} />
      )}
    </svg>
  );
}

function pagerButtonClass(disabled: boolean): string {
  return cn(
    'inline-flex h-10 w-10 items-center justify-center rounded-warm border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
    disabled
      ? 'cursor-not-allowed border-light-outline-variant text-light-on-surface-variant opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant'
      : 'border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
  );
}

function Spinner() {
  return <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />;
}

export default function DeliveriesPage() {
  const { hasPermission } = useAuthStore();
  const { data: deliveries, isLoading, error, refetch } = useSalesDeliveries();
  const { data: orders } = useSalesOrders();
  const completeDelivery = useCompleteDelivery();
  const shipDelivery = useShipDelivery();
  const createReturn = useCreateSalesReturn();
  const postReturn = usePostSalesReturn();
  const cancelReturn = useCancelSalesReturn();
  const { data: returns } = useSalesReturns();
  const canWrite = hasPermission('sales:write');
  // The return dialog creates AND posts the return (there is no returns list
  // to post a draft from), so it needs the same capabilities the posting
  // service checks - not just the two needed to create the draft.
  const canReturn = canWrite
    && hasPermission('inventory:write')
    && hasPermission('accounting:write')
    && hasPermission('accounting:post');
  const canComplete = canReturn;
  const completePermissionNotice = 'إتمام التوصيل يتطلب صلاحيات المبيعات والمخزون والمحاسبة والترحيل.';
  const returnPermissionNotice = 'الإرجاع يُنشئ ويُرحّل القيد في خطوة واحدة، ويحتاج صلاحيات المبيعات والمخزون والمحاسبة والترحيل.';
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
  // Follow LATER changes to ?search= (movement links, browser Back), not just
  // the value present at mount. Typing does not change the URL, so this never
  // overwrites what the user is entering.
  useEffect(() => {
    const term = searchParams.get('search');
    if (term != null) setSearch(term);
  }, [searchParams]);
  const [completeTarget, setCompleteTarget] = useState<Delivery | null>(null);
  const [shipTarget, setShipTarget] = useState<Delivery | null>(null);
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [pickedBy, setPickedBy] = useState('');
  const [packedBy, setPackedBy] = useState('');
  const [returnTarget, setReturnTarget] = useState<Delivery | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnQuantities, setReturnQuantities] = useState<Record<number, number>>({});
  // A return CREATED but not yet POSTED. Kept so a failed post retries the same
  // document instead of creating a second draft return. Keyed by its delivery so
  // closing the dialog (or opening another delivery) cannot orphan it: reopening
  // the same delivery offers the same draft again.
  const [pendingReturn, setPendingReturn] = useState<{ id: string; returnNumber: string; deliveryId: string } | null>(null);
  const pendingReturnForTarget = returnTarget && pendingReturn?.deliveryId === returnTarget.id ? pendingReturn : null;
  const [returnNcrId, setReturnNcrId] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [printId, setPrintId] = useState<string | null>(null);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const { data: returnNcrs } = useOpenNcrsForProducts(returnTarget ? returnTarget.items.map((i) => i.productId) : []);
  const today = useMemo(() => new Date(), []);
  // WI-2: server completes/posts with entryDate = now — pre-check the same gates.
  const completeGate = usePostingGate('salesDelivery', { entryDate: today });
  const returnGate = usePostingGate('salesReturn', { entryDate: today });

  // Stall detection (same contract as the shared DataTable): a read that never
  // resolves must become a visible, retryable error instead of a spinner.
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  const [stalled, setStalled] = useState(false);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  const effectiveError = error ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);
  const showSkeleton = isLoading && !stalled;

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPagination((prev) => (prev.pageIndex === 0 ? prev : { ...prev, pageIndex: 0 }));
  }, []);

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
      cell: (info) => (
        <span className="whitespace-nowrap font-warm-mono text-warm-mono-md font-semibold text-light-primary dark:text-dark-primary" dir="ltr">
          {info.getValue()}
        </span>
      ),
    }),
    deliveryColumnHelper.accessor((d) => soNumber(d.salesOrderId), {
      id: 'salesOrder',
      header: 'أمر البيع',
      cell: (info) => (
        <Link
          to="/sales/orders"
          className="whitespace-nowrap font-warm-mono text-warm-mono-sm text-light-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
        >
          {info.getValue()}
        </Link>
      ),
    }),
    deliveryColumnHelper.accessor((d) => customerName(d.customerId), {
      id: 'customer',
      header: 'العميل',
      cell: (info) => (
        <span className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">{info.getValue()}</span>
      ),
    }),
    deliveryColumnHelper.display({
      id: 'items',
      header: 'الأصناف',
      // Each line is width-bounded with a `title` so one long product name
      // cannot set the width of the whole table. Secondary column: it steps in
      // at `lg`, keeping the responsive ladder the page always had.
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => {
        const d = info.row.original;
        return (
          <div className="font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
            {d.items.slice(0, 2).map((it, idx) => (
              <div
                key={`${it.productId}-${idx}`}
                title={`${it.productName} × ${it.quantity} ${it.unit}`}
                className="max-w-[220px] truncate"
              >
                {it.productName}
                {/* C11: `×` is bidi-neutral between an Arabic name and a Latin
                    numeral, so it migrates to the wrong side; hide it from AT
                    and isolate the figure instead. */}
                <span aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant"> × </span>
                <bdi>{`${it.quantity} ${it.unit}`}</bdi>
              </div>
            ))}
            {d.items.length > 2 && (
              <div className="text-light-on-surface-variant dark:text-dark-on-surface-variant">{`+${d.items.length - 2} أصناف أخرى`}</div>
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
        if (!order) {
          return (
            <span className="whitespace-nowrap font-warm-body text-warm-body-sm">
              التوصيل <bdi className="font-warm-mono">{deliveryQty}</bdi>
            </span>
          );
        }
        const orderedTotal = order.items.reduce((s, it) => s + it.quantity, 0);
        const soRemaining = Math.max(0, orderedTotal - (completedBySO.total.get(d.salesOrderId) ?? 0));
        return (
          <div className="whitespace-nowrap">
            <div className="flex items-center gap-1 font-warm-mono text-warm-mono-sm font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface">
              <span className="font-warm-body text-warm-body-sm font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">التوصيل</span>
              <bdi dir="ltr">{deliveryQty}</bdi>
            </div>
            <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {`متبقي الطلب ${soRemaining} / مطلوب ${orderedTotal}`}
            </div>
          </div>
        );
      },
    }),
    deliveryColumnHelper.accessor((d) => d.createdAt?.toDate?.().getTime() ?? 0, {
      id: 'createdAt',
      header: 'تاريخ الإنشاء',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => (
        <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {fmtDate(info.row.original.createdAt)}
        </span>
      ),
    }),
    deliveryColumnHelper.accessor((d) => d.shippedAt?.toDate?.().getTime() ?? 0, {
      id: 'shippedAt',
      header: 'تاريخ الشحن',
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
      cell: (info) => {
        const shippedAt = info.row.original.shippedAt;
        return shippedAt ? (
          <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {fmtDate(shippedAt)}
          </span>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
        );
      },
    }),
    deliveryColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <DeliveryStatusPill status={info.getValue()} />,
    }),
    deliveryColumnHelper.accessor((d) => d.carrier ?? '', {
      id: 'carrier',
      header: 'الناقل',
      meta: { className: 'hidden xl:table-cell' },
      cell: (info) => {
        const d = info.row.original;
        return d.carrier ? (
          <div className="max-w-[180px] whitespace-nowrap">
            <div title={d.carrier} className="truncate font-warm-body text-warm-body-sm">{d.carrier}</div>
            {d.trackingNumber && (
              <div className="truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">
                {d.trackingNumber}
              </div>
            )}
          </div>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
        );
      },
    }),
    deliveryColumnHelper.accessor((d) => warehouseName(d.warehouseId), {
      id: 'warehouse',
      header: 'المستودع',
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {info.getValue()}
        </span>
      ),
    }),
    deliveryColumnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      // Status-conditional controls, each with a real 44px hit area and a
      // keyboard focus ring.
      cell: (info) => {
        const d = info.row.original;
        const actionCls = 'inline-flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-warm border px-2 font-warm-label text-warm-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-45 dark:focus-visible:ring-dark-primary';
        const neutral = 'border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container';
        return (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button type="button" onClick={() => setPrintId(d.id)} className={cn(actionCls, neutral)}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              طباعة
            </button>
            <Link to={`/sales/deliveries/${d.id}/pick-list`} className={cn(actionCls, neutral)}>
              قائمة الالتقاط
            </Link>
            {canWrite && d.status === 'pending' && (
              <button
                type="button"
                onClick={() => { setShipTarget(d); setCarrier(d.carrier ?? ''); setTrackingNumber(d.trackingNumber ?? ''); setPickedBy(d.pickedBy ?? ''); setPackedBy(d.packedBy ?? ''); }}
                disabled={shipDelivery.isPending}
                className={cn(actionCls, 'border-transparent bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container')}
              >
                شحن
              </button>
            )}
            {(d.status === 'pending' || d.status === 'shipped') && (
              <button
                type="button"
                onClick={() => setCompleteTarget(d)}
                disabled={!canComplete || completeDelivery.isPending}
                title={!canComplete ? completePermissionNotice : undefined}
                className={cn(actionCls, 'border-transparent bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container')}
              >
                إتمام
              </button>
            )}
            {canWrite && d.status === 'completed' && (
              <button
                type="button"
                onClick={() => openReturn(d)}
                disabled={!canReturn || createReturn.isPending}
                title={!canReturn ? returnPermissionNotice : undefined}
                className={cn(actionCls, 'border-light-warning text-light-warning hover:bg-light-warning-container dark:border-dark-warning dark:text-dark-warning dark:hover:bg-dark-warning-container')}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                إرجاع
              </button>
            )}
            {d.status === 'completed' && (
              <Link to={`/inventory/movements?referenceId=${d.id}`} className={cn(actionCls, neutral)}>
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
    return list.filter((d) => deliveryMatchesSearch(d, search, customerName));
  }, [deliveries, search, customerName]);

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
      await shipDelivery.mutateAsync({ id: shipTarget.id, carrier: carrier || undefined, trackingNumber: trackingNumber || undefined, pickedBy: pickedBy || undefined, packedBy: packedBy || undefined });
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
    // Keyed by LINE INDEX: two delivery lines of the same product would
    // otherwise share one quantity and the return would double-count.
    const q: Record<number, number> = {};
    d.items.forEach((_, idx) => { q[idx] = 0; });
    setReturnQuantities(q);
    setReturnReason('');
    setReturnNcrId('');
    // `pendingReturn` is deliberately NOT cleared: a draft created for this
    // delivery stays retryable after the dialog is closed and reopened.
  };

  // Per-line returnable quantity: delivered minus what POSTED returns already
  // took back. A product can repeat across delivery lines, so the returned pool
  // is consumed in line order instead of being counted in full on every line.
  const returnLineCaps = useMemo(() => {
    if (!returnTarget) return [] as number[];
    const returnedByProduct = new Map<string, number>();
    for (const r of returns ?? []) {
      if (r.deliveryId !== returnTarget.id || r.status !== 'posted') continue;
      for (const item of r.items) {
        returnedByProduct.set(item.productId, (returnedByProduct.get(item.productId) ?? 0) + item.quantity);
      }
    }
    return returnTarget.items.map((it) => {
      const left = returnedByProduct.get(it.productId) ?? 0;
      const consumed = Math.min(left, it.quantity);
      returnedByProduct.set(it.productId, left - consumed);
      return Math.max(0, it.quantity - consumed);
    });
  }, [returnTarget, returns]);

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
    let created = pendingReturnForTarget;
    if (!created) {
      const items = returnTarget.items
        .map((it, idx) => ({ ...it, quantity: returnQuantities[idx] ?? 0, totalPrice: (returnQuantities[idx] ?? 0) * it.unitPrice }))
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
        created = { id: ret.id, returnNumber: ret.returnNumber, deliveryId: returnTarget.id };
        setPendingReturn(created);
        toast({ type: 'success', title: 'تم إنشاء الإرجاع', description: `تم إنشاء طلب الإرجاع ${ret.returnNumber}.` });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء الإرجاع.' }) });
        return;
      }
    }
    try {
      // Auto-post for now (financial reversal + stock put-back)
      const posted = await postReturn.mutateAsync(created.id);
      toast({ type: 'success', title: 'تم ترحيل الإرجاع', description: 'تمت إعادة المخزون وعكس القيد المحاسبي.' });
      if (posted.unappliedCredit > 0.005) {
        // No open invoice could absorb the credit. The ledger carries it as an
        // AR credit, so the operator must settle it with a refund or a credit
        // note - say so instead of letting it vanish.
        toast({
          type: 'error',
          title: 'رصيد دائن غير مطبق',
          description: `تبقّى ${posted.unappliedCredit.toFixed(2)} من قيمة الإرجاع بلا فاتورة مفتوحة لتسويته. أصدر إشعار دائن أو استردادًا للعميل.`,
        });
      }
      setPendingReturn(null);
      setReturnTarget(null);
    } catch (e) {
      // The draft exists; keep the dialog open so the SAME return can be
      // re-posted (there is no returns list to retry from).
      toast({
        type: 'error',
        title: 'خطأ في الترحيل',
        description: `تم إنشاء الإرجاع ${created.returnNumber} لكن فشل ترحيله: ${toUserMessage(e, { fallback: 'فشل ترحيل الإرجاع.' })} أعد المحاولة بنفس الزر.`,
      });
    }
  };

  const handleDiscardReturn = async () => {
    if (!pendingReturnForTarget) return;
    try {
      await cancelReturn.mutateAsync(pendingReturnForTarget.id);
      toast({ type: 'success', title: 'تم إلغاء المسودة', description: `أُلغي الإرجاع ${pendingReturnForTarget.returnNumber}.` });
      setPendingReturn(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إلغاء مسودة الإرجاع.' }) });
    }
  };

  const rows = table.getRowModel().rows;
  const { pageIndex, pageSize } = table.getState().pagination;
  const pageCount = Math.max(table.getPageCount(), 1);
  const from = filteredDeliveries.length === 0 ? 0 : pageIndex * pageSize + 1;
  const to = Math.min((pageIndex + 1) * pageSize, filteredDeliveries.length);

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">التوصيلات</h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            شحن طلبات التوصيل، إتمام الصرف المخزني والترحيل المحاسبي، وإدارة المرتجعات
          </p>
        </div>
        {canWrite && deliveries && deliveries.length > 0 && (
          <DeliveryExportMenu
            canExport
            getData={() =>
              toBusinessReportData(
                // Export the FILTERED rows, not the whole collection.
                filteredDeliveries.map((d) => ({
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
        )}
      </header>

      {/* Amber permission banner when completion is unavailable */}
      {!canComplete && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container p-gutter-md text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
        >
          <div className="flex items-center gap-gutter-sm">
            <Lock className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="font-warm-label text-warm-label-md">{completePermissionNotice}</span>
          </div>
        </div>
      )}

      {/* Search toolbar */}
      <section
        aria-label="البحث في التوصيلات"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative flex w-full items-center sm:w-[320px]">
          <Search className="pointer-events-none absolute start-gutter-md h-[18px] w-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="بحث برقم التوصيل، أمر البيع، أو العميل..."
            aria-label="بحث في التوصيلات"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-10 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              aria-label="مسح البحث"
              className="absolute end-gutter-xs inline-flex h-8 w-8 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" role="status">
          {`${filteredDeliveries.length} توصيل`}
        </span>
      </section>

      {/* Loading / error / empty / data */}
      {showSkeleton ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل التوصيلات"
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
      ) : effectiveError ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
        >
          <CircleAlert className="h-9 w-9 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">تعذّر تحميل سجل التوصيلات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تعذّر تحميل البيانات.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refetch?.()}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:bg-light-error/90 dark:bg-dark-error dark:text-dark-on-error"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : rows.length === 0 ? (
        search.trim() ? (
          <div className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-12 text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <Search className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
            <h2 className="font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">لا توجد توصيلات مطابقة للبحث</h2>
            <button
              type="button"
              onClick={() => handleSearch('')}
              className="mt-gutter-xs inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
            >
              مسح البحث
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-12 text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <Truck className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
            <h2 className="font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">لا توجد توصيلات بعد.</h2>
            <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              أنشئ طلب توصيل من شاشة أوامر البيع المعتمدة للبدء.
            </p>
          </div>
        )
      ) : (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[1160px] border-collapse text-start" aria-label="جدول التوصيلات">
              <caption className="sr-only">جدول التوصيلات</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = header.column.id === 'actions';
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
                            'whitespace-nowrap px-3 py-3 text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                            metaClass,
                            sticky && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container',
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
                          ) : headerContent}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant align-middle dark:divide-dark-outline-variant">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low/50 dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container/40"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = cell.column.id === 'actions';
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-3 py-3 align-middle',
                            metaClass,
                            sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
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

          {/* Pagination footer */}
          <nav
            aria-label="التنقل بين الصفحات"
            className="flex flex-wrap items-center justify-between gap-gutter-md border-t border-light-outline-variant bg-light-surface-container-low px-4 py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span id="deliveries-page-size">صفوف لكل صفحة</span>
              <select
                aria-labelledby="deliveries-page-size"
                value={pageSize}
                onChange={(e) => table.setPageSize(Number(e.target.value))}
                className="min-h-[36px] min-w-[4.5rem] rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 font-warm-mono text-warm-mono-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface"
              >
                {[10, 20, 30, 50, 100].map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
              <span>
                <bdi dir="ltr">{from}–{to}</bdi>
                {` من ${filteredDeliveries.length}`}
              </span>
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">
              <button type="button" onClick={() => table.setPageIndex(0)} disabled={pageIndex === 0} aria-label="الصفحة الأولى" className={cn('hidden sm:inline-flex', pagerButtonClass(pageIndex === 0))}>
                <PagerChevron direction="prev" double />
              </button>
              <button type="button" onClick={() => table.previousPage()} disabled={pageIndex === 0} aria-label="الصفحة السابقة" className={pagerButtonClass(pageIndex === 0)}>
                <PagerChevron direction="prev" />
              </button>
              <span role="status" className="flex items-center gap-1 px-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                الصفحة
                <strong className="text-light-on-surface dark:text-dark-on-surface">{pageIndex + 1}</strong>
                من
                <strong className="text-light-on-surface dark:text-dark-on-surface">{pageCount}</strong>
              </span>
              <button type="button" onClick={() => table.nextPage()} disabled={pageIndex >= pageCount - 1} aria-label="الصفحة التالية" className={pagerButtonClass(pageIndex >= pageCount - 1)}>
                <PagerChevron direction="next" />
              </button>
              <button type="button" onClick={() => table.setPageIndex(pageCount - 1)} disabled={pageIndex >= pageCount - 1} aria-label="الصفحة الأخيرة" className={cn('hidden sm:inline-flex', pagerButtonClass(pageIndex >= pageCount - 1))}>
                <PagerChevron direction="next" double />
              </button>
            </div>
          </nav>
        </section>
      )}

      {/* Complete delivery: posting gate + NCR warning */}
      <DeliveryDialog
        open={!!completeTarget}
        onOpenChange={(open) => { if (!open) setCompleteTarget(null); }}
        title="إتمام التوصيل"
        titleClassName="text-light-error dark:text-dark-error"
        description={completeTarget ? `هل تريد إتمام التوصيل ${completeTarget.deliveryNumber}؟ سيتم خصم المخزون من المستودع.` : ''}
        isLoading={completeDelivery.isPending}
        footer={
          <>
            <button type="button" data-autofocus onClick={() => setCompleteTarget(null)} disabled={completeDelivery.isPending} className={deliveryDialogCancelButton}>
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => void handleComplete()}
              disabled={!canComplete || completeGate.loading || completeGate.blocked || completeDelivery.isPending}
              className={deliveryDialogDestructiveButton}
            >
              {completeDelivery.isPending ? <Spinner /> : 'إتمام'}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-md">
          <PostingGateAlert issues={completeGate.issues} loading={completeGate.loading} onRetry={completeGate.retryPeriodCheck} />
          {completeTarget && (
            <>
              <dl className="grid grid-cols-1 gap-gutter-sm rounded-warm bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm sm:grid-cols-2 dark:bg-dark-surface-container-high">
                <div className="flex gap-gutter-sm">
                  <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المستودع:</dt>
                  <dd className="font-semibold">{warehouseName(completeTarget.warehouseId)}</dd>
                </div>
                <div className="flex gap-gutter-sm">
                  <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">أمر البيع:</dt>
                  <dd className="font-warm-mono font-semibold" dir="ltr">{soNumber(completeTarget.salesOrderId)}</dd>
                </div>
              </dl>

              <div className="overflow-x-auto rounded-warm border border-light-outline-variant dark:border-dark-outline-variant">
                <table className="w-full min-w-[420px] border-collapse text-start font-warm-body text-warm-body-sm">
                  <thead className="bg-light-surface-container dark:bg-dark-surface-container">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-start font-warm-label text-warm-label-md">الصنف</th>
                      <th scope="col" className="px-3 py-2 text-start font-warm-label text-warm-label-md">هذا التوصيل</th>
                      <th scope="col" className="px-3 py-2 text-start font-warm-label text-warm-label-md">مطلوب / متبقي الطلب</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                    {(completeInfo?.lines ?? []).map((it, idx) => (
                      <tr key={`${it.productId}-${idx}`}>
                        <td className="px-3 py-2">
                          <span className="block max-w-[240px] truncate" title={`${it.productName} (${it.productCode})`}>{it.productName}</span>
                          <span className="block font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">{it.productCode}</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-warm-mono text-warm-mono-sm">
                          <bdi>{`${it.quantity} ${it.unit}`}</bdi>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-warm-mono text-warm-mono-sm">
                          {it.ordered != null ? <bdi dir="ltr">{`${it.ordered} / ${it.soRemaining}`}</bdi> : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {completeNcrs && completeNcrs.length > 0 && (
                <div
                  role="status"
                  className="flex items-start gap-gutter-sm rounded-warm bg-light-warning-container p-gutter-md text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container"
                >
                  <TriangleAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="font-warm-body text-warm-body-sm">
                    {`تحذير: يوجد ${completeNcrs.length} بلاغ عدم مطابقة مفتوح على أصناف هذا التوصيل — راجع الجودة قبل الإتمام.`}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      </DeliveryDialog>

      {/* Ship delivery: carrier + tracking */}
      <DeliveryDialog
        open={!!shipTarget}
        onOpenChange={(open) => { if (!open) { setShipTarget(null); setCarrier(''); setTrackingNumber(''); setPickedBy(''); setPackedBy(''); } }}
        title="شحن التوصيل"
        description={shipTarget ? `شحن التوصيل ${shipTarget.deliveryNumber} — أدخل بيانات الناقل` : ''}
        isLoading={shipDelivery.isPending}
        footer={
          <>
            <button type="button" data-autofocus onClick={() => { setShipTarget(null); setCarrier(''); setTrackingNumber(''); }} disabled={shipDelivery.isPending} className={deliveryDialogCancelButton}>
              إلغاء
            </button>
            <button type="button" onClick={() => void handleShip()} disabled={shipDelivery.isPending} className={deliveryDialogPrimaryButton}>
              {shipDelivery.isPending ? <Spinner /> : 'تأكيد الشحن'}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-md">
          <div>
            <label htmlFor="ship-carrier" className={deliveryFieldLabelClass}>الناقل</label>
            <input
              id="ship-carrier"
              value={carrier}
              onChange={(e) => setCarrier(e.target.value)}
              placeholder="SMSA, Aramex..."
              className={deliveryFieldClass}
            />
          </div>
          <div>
            <label htmlFor="ship-tracking" className={deliveryFieldLabelClass}>رقم التتبع</label>
            <input
              id="ship-tracking"
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              placeholder="TRK-..."
              dir="ltr"
              className={cn(deliveryFieldClass, 'font-warm-mono text-end')}
            />
          </div>
          <div>
            <label htmlFor="ship-picked-by" className={deliveryFieldLabelClass}>تم الانتقاء بواسطة</label>
            <input
              id="ship-picked-by"
              value={pickedBy}
              onChange={(e) => setPickedBy(e.target.value)}
              placeholder="اسم الشخص الذي قام بالانتقاء"
              dir="ltr"
              className={deliveryFieldClass}
            />
          </div>
          <div>
            <label htmlFor="ship-packed-by" className={deliveryFieldLabelClass}>تم التعبئة بواسطة</label>
            <input
              id="ship-packed-by"
              value={packedBy}
              onChange={(e) => setPackedBy(e.target.value)}
              placeholder="اسم الشخص الذي قام بالتعبئة"
              dir="ltr"
              className={deliveryFieldClass}
            />
          </div>
        </div>
      </DeliveryDialog>

      {/* Sales return: quantities + NCR link + reason */}
      <DeliveryDialog
        open={!!returnTarget}
        onOpenChange={(open) => { if (!open) setReturnTarget(null); }}
        title="إرجاع مبيعات"
        description={returnTarget ? `إرجاع من التوصيل ${returnTarget.deliveryNumber} — حدد الكميات والسبب` : ''}
        isLoading={createReturn.isPending || postReturn.isPending}
        size="lg"
        footer={
          <>
            <button type="button" data-autofocus onClick={() => setReturnTarget(null)} disabled={createReturn.isPending || postReturn.isPending || cancelReturn.isPending} className={deliveryDialogCancelButton}>
              {pendingReturnForTarget ? 'إغلاق' : 'إلغاء'}
            </button>
            {pendingReturnForTarget && (
              <button
                type="button"
                onClick={() => void handleDiscardReturn()}
                disabled={cancelReturn.isPending || postReturn.isPending}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-warm border border-light-error px-gutter-md font-warm-label text-warm-label-md text-light-error transition-colors hover:bg-light-error-container/30 disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-error dark:text-dark-error dark:hover:bg-dark-error-container/20"
              >
                {cancelReturn.isPending ? <Spinner /> : `إلغاء المسودة ${pendingReturnForTarget.returnNumber}`}
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleCreateReturn()}
              disabled={returnGate.loading || returnGate.blocked || createReturn.isPending || postReturn.isPending || cancelReturn.isPending}
              className={deliveryDialogPrimaryButton}
            >
              {createReturn.isPending || postReturn.isPending
                ? <Spinner />
                : pendingReturnForTarget
                  ? `إعادة ترحيل ${pendingReturnForTarget.returnNumber}`
                  : 'إنشاء وترحيل الإرجاع'}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-md">
          <div className="flex items-center gap-gutter-sm rounded-warm bg-light-warning-container p-gutter-md text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
            <Info className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="font-warm-body text-warm-body-sm">تنبيه بوابة الترحيل: سيتم إعادة الكميات المرتجعة إلى المستودع وعكس القيد المحاسبي.</span>
          </div>

          {pendingReturnForTarget && (
            <div className="flex items-center gap-gutter-sm rounded-warm border border-light-warning bg-light-warning-container/40 p-gutter-md text-light-on-warning-container dark:border-dark-warning dark:bg-dark-warning-container/30 dark:text-dark-on-warning-container">
              <Info className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="font-warm-body text-warm-body-sm">
                {`أُنشئ الإرجاع ${pendingReturnForTarget.returnNumber} ولم يُرحّل بعد. تعديل البيانات معطّل — أعد الترحيل أو ألغِ المسودة.`}
              </span>
            </div>
          )}

          <PostingGateAlert issues={returnGate.issues} loading={returnGate.loading} onRetry={returnGate.retryPeriodCheck} />

          {returnTarget && (
            <div className="overflow-x-auto rounded-warm border border-light-outline-variant dark:border-dark-outline-variant">
              <table className="w-full min-w-[480px] border-collapse text-start font-warm-body text-warm-body-sm">
                <thead className="bg-light-surface-container dark:bg-dark-surface-container">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-warm-label text-warm-label-md">الصنف</th>
                    <th scope="col" className="px-3 py-2 text-start font-warm-label text-warm-label-md">المسلّم</th>
                    <th scope="col" className="px-3 py-2 text-start font-warm-label text-warm-label-md">كمية الإرجاع</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                  {returnTarget.items.map((it, idx) => (
                    <tr key={`${it.productId}-${idx}`}>
                      <td className="px-3 py-2">
                        <span className="block max-w-[240px] truncate" title={`${it.productName} (${it.productCode})`}>{it.productName}</span>
                        <span className="block font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">{it.productCode}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-warm-mono text-warm-mono-sm">
                        <bdi>{`${it.quantity} ${it.unit}`}</bdi>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min={0}
                          max={returnLineCaps[idx] ?? it.quantity}
                          value={returnQuantities[idx] ?? 0}
                          disabled={!!pendingReturnForTarget}
                          onChange={(e) => setReturnQuantities((prev) => ({ ...prev, [idx]: Math.max(0, Number(e.target.value) || 0) }))}
                          aria-label={`كمية الإرجاع للمنتج ${it.productName}`}
                          dir="ltr"
                          className="min-h-[44px] w-24 rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 font-warm-mono text-warm-mono-sm text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:focus:border-dark-primary"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div>
            <label htmlFor="return-ncr" className={deliveryFieldLabelClass}>تقرير عدم مطابقة مرتبط (اختياري — للربط فقط)</label>
            <select
              id="return-ncr"
              value={returnNcrId}
              disabled={!!pendingReturnForTarget}
              onChange={(e) => setReturnNcrId(e.target.value)}
              className={cn(deliveryFieldClass, 'disabled:cursor-not-allowed disabled:opacity-50')}
            >
              <option value="">بدون ربط</option>
              {(returnNcrs ?? []).map((n) => (
                <option key={n.id} value={n.id}>{n.ncrNumber} — {n.title}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="return-reason" className={deliveryFieldLabelClass}>سبب الإرجاع *</label>
            <textarea
              id="return-reason"
              value={returnReason}
              disabled={!!pendingReturnForTarget}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="سبب الإرجاع..."
              rows={2}
              className={cn(deliveryFieldClass, 'disabled:cursor-not-allowed disabled:opacity-50')}
            />
          </div>

          {returns && returns.length > 0 && (
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {`يوجد ${returns.filter((r: { deliveryId: string }) => r.deliveryId === returnTarget?.id).length} إرجاع سابق لهذا التوصيل.`}
            </p>
          )}
        </div>
      </DeliveryDialog>

      {/* A4 delivery note preview (governed print document) */}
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
    </div>
  );
}
