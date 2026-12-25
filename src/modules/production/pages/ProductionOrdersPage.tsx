import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import {
  useProductionOrderList, useCreateProductionOrder,
  useApproveProductionOrder, useStartProduction,
  useCompleteProduction, useCancelProductionOrder, useShortCloseProductionOrder,
  useActiveBoms, useRoutingList,
} from '../hooks/useProduction';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { productOption, bomOption, warehouseOption } from '../../../lib/selectLabels';
import { arDate, fmtNum } from '../../../lib/arLocale';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ProductionOrderForm } from '../components/ProductionOrderForm';
import { OverproductionOverride, exceedsPlannedQuantity } from '../components/OverproductionOverride';
import { TextField, SelectField } from '../../../components/forms';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import type { ProductionOrder } from '../../../types/firebase/production_orders';
import type { ScrapReasonCode, ScrapDisposition } from '../../../types/firebase/common';
import { filterProductsForUse } from '../../../types/firebase/products';
import type { ProductionOrderFormData } from '../../../schemas/productionOrderSchema';
import { toUserMessage } from '../../../lib/errorMessages';
import { newIdempotencyKey } from '../../../lib/idempotencyKey';
import { cn } from '../../../lib/utils';

const columnHelper = createColumnHelper<ProductionOrder>();

/* ── Warm status pill tones ─────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (status is never conveyed by
 * colour alone); these classes only re-tone it into the warm palette.
 */
const ORDER_STATUS_PILL: Record<string, string> = {
  pending:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  approved:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  processing:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  partially_completed:
    'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  completed:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  cancelled:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

/* ── Inline icon set (lucide-style strokes; no icon font) ────────────────── */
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

function RefreshIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  );
}

function PlusIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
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

function FactoryIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M2 20h20" />
      <path d="M4 20V9l5 3V9l5 3V9l5 3v8" />
      <path d="M9 20v-4h3v4" />
    </svg>
  );
}

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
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

function EyeIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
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

function PlayIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <polygon points="6 3 20 12 6 21 6 3" />
    </svg>
  );
}

function PackageCheckIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m7.5 4.27 9 5.15" />
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5" />
      <path d="M12 22V12" />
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

/* ── Warm control classes ───────────────────────────────────────────────── */
const headerButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const toolbarControl =
  'min-h-[44px] rounded-warm border border-light-outline-variant bg-light-surface-container-low px-gutter-md font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

const rowActionBase =
  'inline-flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-warm px-2.5 font-warm-label text-warm-label-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary';
// Icon-only row actions keep the 44px touch target but drop the word: five
// labelled buttons per row made the pinned actions column the widest column in
// the table. The label survives as `aria-label` + `title`, so it is still
// announced and hoverable.
const rowActionIcon = 'min-w-[44px] px-0';
const rowActionPrimary =
  'bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container';
const rowActionOutline =
  'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container';
const rowActionWarning =
  'border border-light-warning text-light-warning hover:bg-light-warning-container/40 dark:border-dark-warning dark:text-dark-warning dark:hover:bg-dark-warning-container/40';
const rowActionDanger =
  'border border-light-error text-light-error hover:bg-light-error-container/40 dark:border-dark-error dark:text-dark-error dark:hover:bg-dark-error-container/40';

const dialogPanel =
  'grid grid-cols-1 gap-x-4 gap-y-1 rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface sm:grid-cols-[auto_1fr] dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface';
const dialogDt = 'text-light-on-surface-variant dark:text-dark-on-surface-variant';
const dialogDd = 'min-w-0 break-words';
const dialogField =
  'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-warm-body-sm focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

function isStickyColumn(columnId: string): boolean {
  return columnId === 'actions';
}

/** A read that never resolves must not spin forever (same 15s contract the
 *  shared DataTable used). */
const LOADING_TIMEOUT_MS = 15_000;

export default function ProductionOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const navigate = useNavigate();
  // Deep link from a lot's detail dialog: ?create=1&lotId=… opens the order
  // form with that lot already chosen. Only honoured while the create param is
  // present, so a lingering lotId in the URL cannot prefill a later manual open.
  const [searchParams] = useSearchParams();
  const lotPrefill = searchParams.get('create') === '1' ? (searchParams.get('lotId') ?? '') : '';
  const canWrite = hasPermission('production:write');
  const canApprove = hasPermission('production:approve');
  // The service requires more than production:write for these transitions:
  // start/short-close/cancel also need inventory:write, and completion also
  // needs accounting write+post. Offering them on production:write alone
  // guaranteed a failure after the click.
  const canRunInventoryStep = canWrite && hasPermission('inventory:write');
  const canCompleteOrder = canRunInventoryStep && hasPermission('accounting:write') && hasPermission('accounting:post');
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [approveId, setApproveId] = useState<string | null>(null);
  const [startId, setStartId] = useState<string | null>(null);
  const [completeId, setCompleteId] = useState<string | null>(null);
  const [completeQty, setCompleteQty] = useState<number>(0);
  const [completeWarehouse, setCompleteWarehouse] = useState<string>('');
  const [completeScrap, setCompleteScrap] = useState<string>('');
  const [completeScrapReasonCode, setCompleteScrapReasonCode] = useState<ScrapReasonCode>('material_defect');
  const [completeScrapDisposition, setCompleteScrapDisposition] = useState<ScrapDisposition>('scrap');
  const [completeRework, setCompleteRework] = useState<string>('');
  const [completeReworkLinkedOrderId, setCompleteReworkLinkedOrderId] = useState<string>('');
  const [completeReworkLinkedOutputId, setCompleteReworkLinkedOutputId] = useState<string>('');
  // One key per opened dialog: a retry of the SAME submission is a replay the
  // service ignores, while a later intentional partial completion gets a new one.
  const [completeKey, setCompleteKey] = useState<string>('');
  const [completeOverride, setCompleteOverride] = useState(false);
  const [completeOverrideReason, setCompleteOverrideReason] = useState('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState<string>('');
  const [shortCloseId, setShortCloseId] = useState<string | null>(null);
  const [shortCloseReason, setShortCloseReason] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useProductionOrderList({ cursor, pageSize, status: statusFilter || undefined, search: search || undefined });
  const { data: productsData } = useProductList({ pageSize: 200 });
  const { data: activeBoms } = useActiveBoms();
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });
  const { data: costCentersData } = useCostCenterList({ pageSize: 200 });
  const { data: routingsData } = useRoutingList({ limit: 200 });
  const fmtCurrency = useFormatCurrency();

  const productNameById = new Map((productsData?.data ?? []).map((p) => [p.id, p.name] as const));
  const unitByProductId = new Map((productsData?.data ?? []).map((p) => [p.id, p.unit] as const));
  const bomById = new Map((activeBoms ?? []).map((b) => [b.id, b] as const));
  const routingNameById = new Map((routingsData?.data ?? []).map((r) => [r.id, r.name] as const));
  const costCenterNameById = new Map((costCentersData?.data ?? []).map((c) => [c.id, c.name] as const));
  const warehouseNameById = new Map((warehousesData?.data ?? []).map((w) => [w.id, w.name] as const));
  // Only what a production order can MAKE: raw materials are consumed, not produced.
  const productOptions = filterProductsForUse(productsData?.data ?? [], 'producible').map((p) => productOption(p));

  const bomOptions = (activeBoms ?? []).map((b) => bomOption({ id: b.id, name: b.name, version: b.version }, productNameById.get(b.productId)));

  const warehouseOptions = (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city }));

  const createMutation = useCreateProductionOrder();
  const approveMutation = useApproveProductionOrder();
  const startMutation = useStartProduction();
  const completeMutation = useCompleteProduction();
  const cancelMutation = useCancelProductionOrder();
  const shortCloseMutation = useShortCloseProductionOrder();

  const resetCompleteForm = () => {
    setCompleteQty(0);
    setCompleteWarehouse('');
    setCompleteScrap('');
    setCompleteScrapReasonCode('material_defect');
    setCompleteScrapDisposition('scrap');
    setCompleteRework('');
    setCompleteReworkLinkedOrderId('');
    setCompleteReworkLinkedOutputId('');
    setCompleteOverride(false);
    setCompleteOverrideReason('');
    setCompleteKey('');
  };

  const openComplete = (order: ProductionOrder) => {
    setCompleteId(order.id);
    setCompleteQty(Math.max(0, order.quantity - order.producedQuantity));
    // Pre-select the order's own production warehouse. That is where its
    // material is HELD — `startProduction` reserved the whole recipe there — so
    // completing anywhere else voids the hold and draws from stock the order was
    // never promised.
    setCompleteWarehouse(order.warehouseId ?? '');
    setCompleteScrap('');
    setCompleteScrapReasonCode('material_defect');
    setCompleteScrapDisposition('scrap');
    setCompleteRework('');
    setCompleteReworkLinkedOrderId('');
    setCompleteReworkLinkedOutputId('');
    setCompleteOverride(false);
    setCompleteOverrideReason('');
    // Fresh key per opened dialog. A retry of this submission reuses it.
    setCompleteKey(newIdempotencyKey());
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

  // A read that never settles (offline + empty cache) would otherwise spin the
  // skeleton forever. After the timeout the page reports an error it can retry.
  //
  // `stalled` is reset during render (the React-recommended "adjust state when a
  // prop changes" pattern) rather than inside the effect, because a setState in
  // an effect body causes a cascading render. `wasLoading` records the previous
  // value so the reset happens exactly on the loading -> not-loading transition.
  const [stalled, setStalled] = useState(false);
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  const effectiveError = error ?? (stalled && isLoading ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  // Names the order in a toast. The confirmed order object is derived further
  // down, so the lookup goes to the loaded list directly — the handler runs
  // against the same page of rows the user clicked.
  const orderNo = (id: string | null) =>
    (id ? (listData?.data ?? []).find((o) => o.id === id)?.orderNumber : undefined) ?? '';

  const handleCreate = async (data: ProductionOrderFormData) => {
    if (!user) return;
    try {
      await createMutation.mutateAsync({
        data: {
          productId: data.productId,
          bomId: data.bomId,
          costCenterId: data.costCenterId || undefined,
          warehouseId: data.warehouseId || undefined,
          // The form collects the open lot to attach this order to, and
          // ProductionService.createProductionOrder reads it (lot allocation,
          // lotId/lotNumber on the order) - dropping it here made the select a
          // no-op.
          lotId: data.lotId || undefined,
          quantity: data.quantity,
          startDate: data.startDate ? new Date(data.startDate) : undefined,
          assignedTo: data.assignedTo || undefined,
          assignedToName: data.assignedToName || undefined,
          notes: data.notes,
        },
        userId: user.id,
        userEmail: user.email,
      });
      setFormOpen(false);
      toast({ type: 'success', title: 'تم', description: 'تم إنشاء أمر الإنتاج.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء أمر الإنتاج.' }) });
    }
  };

  const handleApprove = async () => {
    if (!user || !approveId) return;
    try {
      await approveMutation.mutateAsync({ id: approveId, userId: user.id, userEmail: user.email });
      setApproveId(null);
      toast({ type: 'success', title: 'تمت الموافقة', description: `تمت الموافقة على الأمر ${orderNo(approveId)}. يستطيع البدء الآن.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الموافقة على أمر الإنتاج.' }) });
    }
  };

  const handleStart = async () => {
    if (!user || !startId) return;
    try {
      await startMutation.mutateAsync({ id: startId, userId: user.id, userEmail: user.email });
      setStartId(null);
      toast({ type: 'success', title: 'بدأ التنفيذ', description: `بدأ تنفيذ الأمر ${orderNo(startId)}.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل بدء أمر الإنتاج.' }) });
    }
  };

  const handleComplete = async () => {
    // The gate now REPORTS itself. It used to `return` silently, outside the try,
    // so an operator who clicked تأكيد with nothing in the warehouse select saw
    // the dialog simply not react — indistinguishable from a frozen app. The
    // dialog disables its confirm button on the same condition, so this is the
    // belt to that braces.
    if (!completeId) return;
    const scrapQuantity = Number(completeScrap) || 0;
    const reworkQuantity = Number(completeRework) || 0;
    // An all-scrap batch is a real completion: no good output, but the consumed
    // material must still be recorded and expensed.
    if (!(completeQty > 0) && scrapQuantity === 0) {
      toast({ type: 'error', title: 'خطأ', description: 'أدخل الكمية الفعلية المنتجة أو كمية الهالك — يجب أن تكون إحداهما أكبر من صفر.' });
      return;
    }
    if (!completeWarehouse) {
      toast({ type: 'error', title: 'خطأ', description: 'اختر المستودع الذي سيستلم المنتجات النهائية.' });
      return;
    }
    if (!user) {
      toast({ type: 'error', title: 'خطأ', description: 'تعذّر تحديد المستخدم الحالي. أعد تحميل الصفحة.' });
      return;
    }
    if (scrapQuantity < 0 || reworkQuantity < 0) {
      toast({ type: 'error', title: 'خطأ', description: 'كميات الهالك وإعادة التشغيل لا يمكن أن تكون سالبة.' });
      return;
    }
    if (completeExceedsPlan && !completeOverrideReady) {
      toast({
        type: 'error',
        title: 'خطأ',
        description: canApprove
          ? 'الإنتاج السليم + الهالك يتجاوز المتبقي من الأمر — فعّل التجاوز واكتب سببه.'
          : 'الإنتاج السليم + الهالك يتجاوز المتبقي من الأمر — التجاوز يتطلب صلاحية اعتماد الإنتاج.',
      });
      return;
    }
    try {
      await completeMutation.mutateAsync({
        id: completeId,
        producedQuantity: completeQty,
        warehouseId: completeWarehouse,
        scrapQuantity: scrapQuantity > 0 ? scrapQuantity : undefined,
        scrapReasonCode: scrapQuantity > 0 ? completeScrapReasonCode : undefined,
        scrapDisposition: scrapQuantity > 0 ? completeScrapDisposition : undefined,
        reworkQuantity: reworkQuantity > 0 ? reworkQuantity : undefined,
        reworkLinkedOrderId: reworkQuantity > 0 ? completeReworkLinkedOrderId : undefined,
        reworkLinkedOutputId: reworkQuantity > 0 ? completeReworkLinkedOutputId : undefined,
        overproductionReason: completeExceedsPlan && completeOverride ? completeOverrideReason.trim() : undefined,
        completionKey: completeKey || undefined,
        userId: user.id,
        userEmail: user.email,
      });
      setCompleteId(null);
      resetCompleteForm();
      toast({ type: 'success', title: 'تم الإكمال', description: `تم إكمال الأمر ${orderNo(completeId)} واحتُسبت التكاليف.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إكمال أمر الإنتاج.' }) });
    }
  };

  const handleShortClose = async () => {
    if (!shortCloseId) return;
    if (!shortCloseReason.trim()) {
      toast({ type: 'error', title: 'خطأ', description: 'سبب الإغلاق المبكر مطلوب — يُحفظ مع الأمر كسجله.' });
      return;
    }
    if (!user) {
      toast({ type: 'error', title: 'خطأ', description: 'تعذّر تحديد المستخدم الحالي. أعد تحميل الصفحة.' });
      return;
    }
    try {
      await shortCloseMutation.mutateAsync({ id: shortCloseId, reason: shortCloseReason.trim(), userId: user.id, userEmail: user.email });
      setShortCloseId(null);
      setShortCloseReason('');
      toast({ type: 'success', title: 'تم الإغلاق المبكر', description: `تم إغلاق الأمر ${orderNo(shortCloseId)} مبكراً مع ترك الكمية غير المنتجة.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إغلاق أمر الإنتاج مبكراً.' }) });
    }
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    try {
      await cancelMutation.mutateAsync({ id: cancelId, reason: cancelReason.trim() || undefined, userId: user.id, userEmail: user.email });
      setCancelId(null);
      setCancelReason('');
      toast({ type: 'success', title: 'تم الإلغاء', description: `تم إلغاء الأمر ${orderNo(cancelId)}.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إلغاء أمر الإنتاج.' }) });
    }
  };

  const isMutationLoading = createMutation.isPending || approveMutation.isPending || startMutation.isPending || completeMutation.isPending || cancelMutation.isPending || shortCloseMutation.isPending;

  const orders = listData?.data ?? [];
  const approveOrder = approveId ? orders.find((o) => o.id === approveId) ?? null : null;
  const startOrder = startId ? orders.find((o) => o.id === startId) ?? null : null;
  const completeOrder = completeId ? orders.find((o) => o.id === completeId) ?? null : null;
  // Combined output limit (good + scrap) and its authorized override. The
  // service enforces the same rule; this keeps the dialog from offering a
  // confirm the service will refuse.
  const completeAccounted =
    (completeOrder?.producedQuantity ?? 0) + (completeOrder?.scrappedQuantity ?? 0);
  const completeEntering = completeQty + (Number(completeScrap) || 0);
  const completeExceedsPlan = completeOrder
    ? exceedsPlannedQuantity(completeAccounted, completeOrder.quantity, completeEntering)
    : false;
  const completeOverrideReady =
    !completeExceedsPlan
    || (canApprove && completeOverride && completeOverrideReason.trim().length > 0);
  const cancelOrder = cancelId ? orders.find((o) => o.id === cancelId) ?? null : null;
  const shortCloseOrder = shortCloseId ? orders.find((o) => o.id === shortCloseId) ?? null : null;
  const qtyWithUnit = (qty: number, productId: string) => {
    const unit = unitByProductId.get(productId);
    return unit
      ? (
        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
          <bdi dir="ltr">{fmtNum(qty)}</bdi>
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{unit}</span>
        </span>
      )
      : <bdi dir="ltr">{fmtNum(qty)}</bdi>;
  };
  const bomLabel = (o: (typeof orders)[number]) => {
    const b = bomById.get(o.bomId);
    return b ? `${b.name} (إصدار ${b.version})` : '—';
  };
  const routingLabel = (o: (typeof orders)[number]) =>
    o.routingId ? (routingNameById.get(o.routingId) ?? '—') : '—';
  /** Plain-text counterpart of `qtyWithUnit` for the dialog `description`
   *  strings, which are template literals and cannot hold JSX. */
  const qtyText = (qty: number, productId: string) => {
    const unit = unitByProductId.get(productId);
    return unit ? `${fmtNum(qty)} ${unit}` : fmtNum(qty);
  };
  // Already carries an explicit locale ('ar-EG') — left as-is per C15, which
  // only targets the locale-less `toLocale*` calls.
  const dateStr = (t: { toDate?: () => Date } | undefined) =>
    t?.toDate ? t.toDate().toLocaleDateString('ar-EG') : '—';

  const progressPct = (row: ProductionOrder) =>
    row.quantity > 0 ? Math.min(100, Math.round((row.producedQuantity / row.quantity) * 100)) : 0;

  const columns = [
    columnHelper.accessor('orderNumber', {
      header: 'رقم الأمر',
      enableSorting: true,
      cell: (info) => {
        const created = arDate(info.row.original.createdAt, '');
        return (
          <div className="min-w-0">
            <span className="font-warm-mono text-warm-mono-md font-semibold text-light-primary dark:text-dark-primary">
              <bdi dir="ltr">{info.getValue()}</bdi>
            </span>
            {created && (
              <div className="mt-0.5 hidden truncate font-warm-mono text-warm-body-sm text-light-on-surface-variant sm:block dark:text-dark-on-surface-variant">
                <bdi dir="ltr">{created}</bdi>
              </div>
            )}
          </div>
        );
      },
      meta: { className: 'whitespace-nowrap' },
    }),
    // The product cell carries its BOM identity as a second line. BOM was its
    // own column, but the name column is the one that must never be squeezed
    // (the table is wider than the viewport, and a wrappable cell absorbs ALL
    // of that overflow), so the BOM rides along here and the table loses a
    // whole column.
    columnHelper.accessor('productId', {
      header: 'المنتج',
      cell: (info) => {
        const pid = info.getValue();
        const name = productNameById.get(pid);
        const bom = bomById.get(info.row.original.bomId);
        return (
          <div className="min-w-[160px] max-w-[220px] sm:min-w-[240px] sm:max-w-[320px]">
            {name ? (
              <span title={pid} className="line-clamp-2 font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">{name}</span>
            ) : (
              <span title={pid} className="text-light-on-surface-variant dark:text-dark-on-surface-variant">غير معروف</span>
            )}
            {bom && (
              <span className="mt-1 hidden max-w-[240px] items-center gap-1.5 md:flex" title={`${bom.name} (إصدار ${bom.version})`}>
                <span className="truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{bom.name}</span>
                <span dir="ltr" className="shrink-0 rounded bg-light-surface-container-high px-1.5 py-0.5 font-warm-mono text-[10px] leading-4 text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">v{bom.version}</span>
              </span>
            )}
          </div>
        );
      },
    }),
    // Secondary columns drop out on a `sm` / `md` / `lg` / `xl` ladder; the
    // order number, product, status and the (pinned) actions always stay.
    // Related fields share a cell (BOM with the product, cost centre with the
    // routing, assignee with the warehouse, scrap with the produced quantity),
    // which keeps the table readable without hiding anything on desktop.
    columnHelper.accessor('quantity', {
      header: 'الكمية المخططة',
      cell: (info) => qtyWithUnit(info.getValue(), info.row.original.productId),
      meta: { className: 'hidden sm:table-cell whitespace-nowrap tabular-nums' },
    }),
    columnHelper.accessor('producedQuantity', {
      header: 'الكمية المنتجة',
      cell: (info) => {
        const row = info.row.original;
        return (
          <div>
            {qtyWithUnit(info.getValue(), row.productId)}
            {/* Scrap was a mostly-empty 20th column; it is a footnote to the
                produced quantity, so it stays attached to it. */}
            {(row.scrappedQuantity ?? 0) > 0 && (
              <div className="mt-0.5 font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                هالك: <bdi dir="ltr">{fmtNum(row.scrappedQuantity)}</bdi>
              </div>
            )}
          </div>
        );
      },
      meta: { className: 'hidden md:table-cell whitespace-nowrap tabular-nums' },
    }),
    columnHelper.display({
      id: 'remaining',
      header: 'المتبقي',
      cell: (info) => {
        const row = info.row.original;
        return qtyWithUnit(Math.max(0, row.quantity - row.producedQuantity), row.productId);
      },
      meta: { className: 'hidden md:table-cell whitespace-nowrap tabular-nums' },
    }),
    columnHelper.display({
      id: 'progress',
      header: 'نسبة الإنجاز',
      cell: (info) => {
        const row = info.row.original;
        if (!row.quantity || row.quantity <= 0) return '-';
        const pct = progressPct(row);
        return (
          <div className="flex items-center gap-2">
            <span className="w-9 shrink-0 font-warm-mono text-warm-mono-sm tabular-nums" dir="ltr">{pct}%</span>
            <div
              aria-hidden="true"
              className="h-1.5 w-16 overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high"
            >
              <div
                className="h-full rounded-full bg-light-primary dark:bg-dark-primary"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      },
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => {
        const row = info.row.original;
        return (
          <span className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={info.getValue()} className={ORDER_STATUS_PILL[info.getValue()] ?? ''} />
            {/* A short-closed order reaches the SAME terminal `completed` status as
                a fully produced one, so without this mark the two are visually
                identical — even though the short-close confirm dialog explicitly
                promises "مع علامة إغلاق مبكر". */}
            {row.shortClosed && (
              <span
                title={row.shortCloseReason ? `سبب الإغلاق المبكر: ${row.shortCloseReason}` : 'أُغلق الأمر مبكراً قبل اكتمال الكمية'}
                className="inline-flex items-center gap-1 rounded-full bg-light-warning-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container"
              >
                <ScissorsIcon className="h-3 w-3" />
                إغلاق مبكر
              </span>
            )}
          </span>
        );
      },
      meta: { className: 'whitespace-nowrap' },
    }),
    columnHelper.accessor('unitCost', {
      header: 'تكلفة الوحدة',
      cell: (info) => {
        const val = info.getValue();
        return val != null && val > 0
          ? <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">{fmtCurrency(val)}</bdi>
          : <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
      },
      meta: { className: 'hidden lg:table-cell whitespace-nowrap tabular-nums' },
    }),
    columnHelper.accessor('productionVariance', {
      header: 'الانحراف',
      cell: (info) => {
        const val = info.getValue();
        if (val == null) return <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
        const isFavorable = val < 0;
        return (
          // C3: the sign was a plain text node BEFORE the number inside an RTL
          // run, so the UBA moved it to the far side and a negative variance
          // read as positive. The sign now lives inside the `<bdi>`.
          <bdi
            dir="ltr"
            className={cn(
              'font-warm-mono text-warm-mono-sm font-medium tabular-nums',
              isFavorable
                ? 'text-light-success dark:text-dark-success'
                : 'text-light-error dark:text-dark-error',
            )}
          >
            {isFavorable ? '-' : '+'}{fmtCurrency(Math.abs(val))}
          </bdi>
        );
      },
      meta: { className: 'hidden xl:table-cell whitespace-nowrap tabular-nums' },
    }),
    columnHelper.display({
      id: 'routing',
      header: 'المسار',
      cell: (info) => {
        const row = info.row.original;
        const name = row.routingId ? routingNameById.get(row.routingId) : undefined;
        const costCenter = row.costCenterId ? costCenterNameById.get(row.costCenterId) : undefined;
        return (
          <div className="max-w-[170px]">
            {name
              ? <span className="block truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={name}>{name}</span>
              : <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant" title={row.routingId}>—</span>}
            {costCenter && (
              <div className="truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={costCenter}>{costCenter}</div>
            )}
          </div>
        );
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    columnHelper.accessor('warehouseId', {
      header: 'المستودع',
      cell: (info) => {
        const id = info.getValue();
        const row = info.row.original;
        const warehouse = id ? warehouseNameById.get(id) : undefined;
        // Legacy rows stored the display name in `assignedTo` itself; new rows
        // store the id plus `assignedToName`.
        const assigned = row.assignedToName ?? row.assignedTo;
        return (
          <div className="max-w-[170px]">
            {warehouse
              ? <span className="block truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={id}>{warehouse}</span>
              : <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>}
            {assigned && (
              <div className="truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={assigned}>{assigned}</div>
            )}
          </div>
        );
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    // Start and end were two columns that read `—` for most rows. One
    // "dates" column shows the window as a range; a missing side stays an
    // explicit dash so a half-filled order is still readable.
    columnHelper.display({
      id: 'dates',
      header: 'التواريخ',
      cell: (info) => {
        const row = info.row.original;
        if (!row.startDate && !row.endDate) {
          return <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
        }
        return (
          <span className="inline-flex items-center gap-1 whitespace-nowrap font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <bdi dir="ltr">{dateStr(row.startDate)}</bdi>
            {/* `←` is bidi-neutral and points the wrong way in RTL; a mirrored
                chevron is unambiguous in both directions. */}
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="inline-block shrink-0 rtl:scale-x-[-1]"
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
            <bdi dir="ltr">{dateStr(row.endDate)}</bdi>
          </span>
        );
      },
      meta: { className: 'hidden sm:table-cell whitespace-nowrap' },
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        return (
          /* E11: up to five inline buttons in one non-wrapping cell.
             `flex-wrap` lets them reflow inside the cell instead of forcing the
             whole 20-column table wider, and each is a 44px touch target. */
          <div className="flex flex-wrap items-center justify-end gap-1">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); navigate(`/production/orders/${row.id}`); }}
              className={cn(rowActionBase, rowActionOutline)}
            >
              <EyeIcon className="h-4 w-4" />
              تفاصيل
            </button>
            {row.status === 'pending' && canApprove && (
              // Kept VISIBLE but disabled for the order's own creator: hiding it
              // made the missing step indistinguishable from "no permission".
              // The two-person control stays (service + firestore.rules).
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); if (row.createdBy !== user?.id) setApproveId(row.id); }}
                disabled={row.createdBy === user?.id}
                aria-label="موافقة"
                title={row.createdBy === user?.id ? 'لا يمكنك اعتماد أمر أنشأته بنفسك — يلزم معتمد آخر' : 'موافقة'}
                className={cn(rowActionBase, rowActionIcon, rowActionPrimary, row.createdBy === user?.id && 'cursor-not-allowed opacity-50')}
              >
                <CheckIcon className="h-4 w-4" />
              </button>
            )}
            {row.status === 'approved' && canRunInventoryStep && (
              <button type="button" aria-label="بدء" title="بدء" onClick={(e) => { e.stopPropagation(); setStartId(row.id); }} className={cn(rowActionBase, rowActionIcon, rowActionPrimary)}>
                <PlayIcon className="h-4 w-4" />
              </button>
            )}
            {(row.status === 'processing' || row.status === 'partially_completed') && canCompleteOrder && (
              <button type="button" aria-label="إكمال" title="إكمال" onClick={(e) => { e.stopPropagation(); openComplete(row); }} className={cn(rowActionBase, rowActionIcon, rowActionPrimary)}>
                <PackageCheckIcon className="h-4 w-4" />
              </button>
            )}
            {(row.status === 'processing' || row.status === 'partially_completed') && canRunInventoryStep && (
              <button type="button" aria-label="إغلاق مبكر" title="إغلاق مبكر" onClick={(e) => { e.stopPropagation(); setShortCloseId(row.id); setShortCloseReason(''); }} className={cn(rowActionBase, rowActionIcon, rowActionWarning)}>
                <ScissorsIcon className="h-4 w-4" />
              </button>
            )}
            {(row.status === 'pending' || row.status === 'approved' || row.status === 'processing' || row.status === 'partially_completed') && canRunInventoryStep && (
              <button type="button" aria-label="إلغاء" title="إلغاء" onClick={(e) => { e.stopPropagation(); setCancelId(row.id); setCancelReason(''); }} className={cn(rowActionBase, rowActionIcon, rowActionDanger)}>
                <BanIcon className="h-4 w-4" />
              </button>
            )}
          </div>
        );
      },
      meta: { className: 'whitespace-nowrap' },
    }),
  ];

  const table = useReactTable({
    data: orders,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? page + 2 : page + 1,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;
  const rowCount = table.getRowModel().rows.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            أوامر الإنتاج
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة دورة التصنيع من الاعتماد والبدء حتى الإكمال أو الإغلاق المبكر
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button type="button" onClick={() => refetch()} className={headerButton}>
            <RefreshIcon className="h-5 w-5" />
            تحديث
          </button>
          {canWrite && (
            <button type="button" onClick={() => setFormOpen(true)} className={headerPrimary}>
              <PlusIcon className="h-5 w-5" />
              أمر إنتاج جديد
            </button>
          )}
        </div>
      </header>

      {/* Toolbar: search + status filter */}
      <section
        aria-label="البحث في أوامر الإنتاج"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="relative flex w-full items-center sm:w-[260px]">
            <SearchIcon className="pointer-events-none absolute start-gutter-md h-5 w-5 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <input
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              aria-label="بحث في أوامر الإنتاج"
              placeholder="بحث في أوامر الإنتاج..."
              className={cn(toolbarControl, 'w-full ps-10 pe-gutter-md placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant [&::-webkit-search-cancel-button]:appearance-none')}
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
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
            aria-label="تصفية حسب الحالة"
            className={cn(toolbarControl, 'min-w-[8rem] whitespace-nowrap')}
          >
            <option value="">جميع الحالات</option>
            <option value="pending">قيد الانتظار</option>
            <option value="approved">موافق عليه</option>
            <option value="processing">قيد التنفيذ</option>
            <option value="partially_completed">إتمام جزئي</option>
            <option value="completed">مكتمل</option>
            <option value="cancelled">ملغي</option>
          </select>
        </div>
        <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          أوامر هذه الصفحة: <bdi className="font-warm-mono tabular-nums">{fmtNum(orders.length)}</bdi>
        </div>
      </section>

      {/* Content: skeleton → error → empty → table */}
      {isLoading && !stalled ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل أوامر الإنتاج"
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
        <section
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
        >
          <AlertIcon className="h-9 w-9 text-light-error dark:text-dark-error" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">
              تعذّر تحميل أوامر الإنتاج
            </h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            إعادة المحاولة
          </button>
        </section>
      ) : orders.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <FactoryIcon className="h-6 w-6" />
          </span>
          <h2 className="font-warm-headline text-warm-title-lg">لا توجد أوامر إنتاج مطابقة</h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {search || statusFilter
              ? 'لا توجد أوامر مطابقة للبحث أو التصفية الحالية.'
              : 'لا توجد أوامر إنتاج بعد. أنشئ أمراً جديداً لبدء دورة التصنيع.'}
          </p>
          <div className="mt-gutter-xs flex flex-wrap items-center justify-center gap-gutter-sm">
            {(search || statusFilter) && (
              <button
                type="button"
                onClick={() => { handleSearch(''); setStatusFilter(''); setPage(0); }}
                className={headerButton}
              >
                مسح البحث والتصفية
              </button>
            )}
            {canWrite && (
              <button type="button" onClick={() => setFormOpen(true)} className={headerPrimary}>
                <PlusIcon className="h-5 w-5" />
                أمر إنتاج جديد
              </button>
            )}
          </div>
        </section>
      ) : (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-start" aria-label="جدول أوامر الإنتاج">
              <caption className="sr-only">جدول أوامر الإنتاج</caption>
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
                            'whitespace-nowrap px-gutter-md py-gutter-sm align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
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
                          ) : headerContent}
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
                    className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = isStickyColumn(cell.column.id);
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-sm align-middle',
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
          {rowCount > 0 && (
            <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
              <span>
                عرض <bdi dir="ltr" className="font-warm-mono">{page * pageSize + 1}–{page * pageSize + rowCount}</bdi> من أوامر الإنتاج
              </span>
              <span>
                الصفحة <bdi dir="ltr" className="font-warm-mono">{page + 1}</bdi> من <bdi dir="ltr" className="font-warm-mono">{pageCount}</bdi>
              </span>
            </footer>
          )}
        </section>
      )}

      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="إنشاء أمر إنتاج جديد"
        isLoading={isMutationLoading}
      >
        <ProductionOrderForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
          productOptions={productOptions}
          products={productsData?.data ?? []}
          bomOptions={bomOptions}
          boms={activeBoms ?? []}
          warehouseOptions={warehouseOptions}
          defaultValues={lotPrefill ? { lotId: lotPrefill } : undefined}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!approveId}
        onOpenChange={() => setApproveId(null)}
        title="موافقة على أمر الإنتاج"
        description={approveOrder ? `الموافقة على الأمر ${approveOrder.orderNumber} — المنتج ${productNameById.get(approveOrder.productId) ?? 'غير معروف'} — الكمية ${qtyText(approveOrder.quantity, approveOrder.productId)}؟` : 'هل أنت متأكد من الموافقة على أمر الإنتاج هذا?'}
        onConfirm={handleApprove}
        isLoading={approveMutation.isPending}
      >
        {/* A5: the facts and the consequence moved out of the non-scrolling
            header into the scrolling body. Nothing was dropped. */}
        {approveOrder && (
          <dl className={dialogPanel}>
            <dt className={dialogDt}>قائمة المواد</dt>
            <dd className={dialogDd}>{bomLabel(approveOrder)}</dd>
            <dt className={dialogDt}>المسار</dt>
            <dd className={dialogDd}>{routingLabel(approveOrder)}</dd>
            <dt className={dialogDt}>التواريخ</dt>
            <dd className={cn(dialogDd, 'whitespace-nowrap')}>
              {/* C12: `←` is bidi-neutral and pointed the wrong way in RTL; an
                  explicit flex row with a mirrored chevron fixes it. */}
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <bdi dir="ltr">{dateStr(approveOrder.startDate)}</bdi>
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
                  className="inline-block shrink-0 rtl:scale-x-[-1]"
                >
                  <polyline points="9 18 15 12 9 6" />
                </svg>
                <bdi dir="ltr">{dateStr(approveOrder.endDate)}</bdi>
              </span>
            </dd>
            {approveOrder.expectedProductionCost != null && (
              <>
                <dt className={dialogDt}>التكلفة المتوقعة</dt>
                <dd className={dialogDd}><bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtCurrency(approveOrder.expectedProductionCost)}</bdi></dd>
              </>
            )}
            <dt className={dialogDt}>النتيجة</dt>
            <dd className={cn(dialogDd, 'text-light-on-surface-variant dark:text-dark-on-surface-variant')}>
              بعد الموافقة ستصبح الحالة «موافق عليه» ولن يبدأ التنفيذ إلا بزر «بدء» منفصل.
            </dd>
          </dl>
        )}
        {approveOrder && (
          <p className="mt-gutter-sm rounded-warm-md bg-light-info-container p-gutter-md font-warm-body text-warm-body-sm text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container">
            ملاحظة: لن يبدأ التنفيذ الفعلي وحجز المواد إلا عبر الضغط على زر «بدء» المنفصل.
          </p>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!startId}
        onOpenChange={() => setStartId(null)}
        title="بدء الإنتاج"
        description={startOrder ? `بدء تنفيذ الأمر ${startOrder.orderNumber} — المنتج ${productNameById.get(startOrder.productId) ?? 'غير معروف'} — الكمية ${qtyText(startOrder.quantity, startOrder.productId)}؟` : 'هل أنت متأكد من بدء أمر الإنتاج هذا?'}
        onConfirm={handleStart}
        isLoading={startMutation.isPending}
      >
        {startOrder && (
          <dl className={dialogPanel}>
            <dt className={dialogDt}>قائمة المواد</dt>
            <dd className={dialogDd}>{bomLabel(startOrder)}</dd>
            <dt className={dialogDt}>المسار</dt>
            <dd className={dialogDd}>{routingLabel(startOrder)}</dd>
            <dt className={dialogDt}>النتيجة</dt>
            <dd className={cn(dialogDd, 'text-light-on-surface-variant dark:text-dark-on-surface-variant')}>
              ستتغير الحالة إلى «قيد التنفيذ» وتبدأ مراحل الإنتاج.
            </dd>
          </dl>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!completeId}
        onOpenChange={() => setCompleteId(null)}
        title="إكمال الإنتاج"
        description={completeOrder ? `إكمال الأمر ${completeOrder.orderNumber} — المنتج ${productNameById.get(completeOrder.productId) ?? 'غير معروف'}؟` : 'أدخل الكمية الفعلية المنتجة واختر المستودع لاستلام المنتجات النهائية.'}
        onConfirm={handleComplete}
        isLoading={completeMutation.isPending}
        confirmDisabled={((!(completeQty > 0) && !(Number(completeScrap) > 0)) || !completeWarehouse || !completeOverrideReady)}
      >
        <div className="mb-4 space-y-3 font-warm-body">
          {completeOrder && (
            <dl className={dialogPanel}>
              <dt className={dialogDt}>المخطط</dt>
              <dd className={dialogDd}>{qtyText(completeOrder.quantity, completeOrder.productId)}</dd>
              <dt className={dialogDt}>المنتج حتى الآن</dt>
              <dd className={dialogDd}>{qtyText(completeOrder.producedQuantity, completeOrder.productId)}</dd>
              <dt className={dialogDt}>المتبقي</dt>
              <dd className={dialogDd}>{qtyText(Math.max(0, completeOrder.quantity - completeOrder.producedQuantity), completeOrder.productId)}</dd>
              <dt className={dialogDt}>قائمة المواد المستخدمة</dt>
              <dd className={dialogDd}>{bomLabel(completeOrder)}</dd>
              <dt className={dialogDt}>النتيجة</dt>
              <dd className={cn(dialogDd, 'text-light-on-surface-variant dark:text-dark-on-surface-variant')}>
                عند الإكمال ستُحتسب التكاليف الفعلية وتُرحّل قيود المخزون والتكلفة.
              </dd>
            </dl>
          )}
          <TextField
            label="الكمية المنتجة"
            type="number"
            step="any"
            min={0}
            // The service caps CUMULATIVE output at the order quantity, so the
            // limit on THIS completion is what is still unproduced. Stating the
            // full order quantity let a partially completed order offer a max
            // the service then rejected.
            max={completeOrder
              ? Math.max(0, completeOrder.quantity - (completeOrder.producedQuantity ?? 0))
              : undefined}
            value={completeQty}
            onChange={(e) => setCompleteQty(Number(e.target.value))}
            className={dialogField}
          />
          <select
            value={completeWarehouse}
            onChange={(e) => setCompleteWarehouse(e.target.value)}
            aria-label="مستودع استلام المنتجات النهائية"
            aria-required="true"
            aria-describedby="complete-warehouse-hint"
            className="flex min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 font-warm-body text-warm-body-sm text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
          >
            <option value="">اختر المستودع...</option>
            {warehouseOptions.map((w) => (
              <option key={w.value} value={w.value}>{w.label}</option>
            ))}
          </select>
          {!(completeQty > 0) && (
            <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">أدخل كمية أكبر من صفر للمتابعة.</p>
          )}
          {!completeWarehouse && (
            <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">المستودع مطلوب — بدونه لا يمكن استلام المنتجات النهائية.</p>
          )}
          {/*
            Completing into a DIFFERENT warehouse voids the material hold `startProduction`
            took in the order's own warehouse (`warehouse_changed`), and the draw then
            competes for whatever that warehouse actually has. That is allowed — the
            operator may genuinely have moved the batch — but it must not be silent.
          */}
          {completeOrder?.warehouseId && completeWarehouse !== completeOrder.warehouseId && (
            <p id="complete-warehouse-hint" className="text-xs text-light-warning dark:text-dark-warning">
              تنبيه: المواد محجوزة في «{warehouseOptions.find((w) => w.value === completeOrder.warehouseId)?.label ?? completeOrder.warehouseId}».
              الإكمال في مستودع آخر سيُلغي هذا الحجز ويصرف المواد من المستودع المختار.
            </p>
          )}
          {(!completeOrder?.warehouseId || completeWarehouse === completeOrder.warehouseId) && (
            <p id="complete-warehouse-hint" className="sr-only">
              Materials for this order are held in its production warehouse.
            </p>
          )}
          <TextField
            label="الكمية الهالكة (اختياري)"
            type="number"
            step="any"
            min={0}
            // Scrap is a MULTIPLIER on every BOM line, so the service bounds it by
            // what is left to account for on the order. Surfacing the same ceiling
            // here stops the mistyped-extra-zero case from reaching the warehouse.
            max={completeOrder
              ? Math.max(0, completeOrder.quantity - completeOrder.producedQuantity - (completeOrder.scrappedQuantity ?? 0))
              : undefined}
            value={completeScrap}
            onChange={(e) => setCompleteScrap(e.target.value)}
            className={dialogField}
          />
          <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
            مواد الإنتاج السليم والهالك تُصرف من وصفة واحدة، لذلك لا يمكن أن تتجاوز كمية الهالك ما لم يُحاسب عنه بعد في هذا الأمر.
          </p>
          {Number(completeScrap) > 0 && (
            <>
              <SelectField
                label="ط³ط¨ط¨ ط§ظ„ظ‡ط§ظ„ظƒ (الرمز)"
                options={[
                  { value: 'material_defect', label: 'عيب في المواد الخام' },
                  { value: 'operator_error', label: 'خطأ المشغل' },
                  { value: 'machine_failure', label: 'عطل الآلة' },
                  { value: 'tooling_wear', label: 'تآكل الأدوات' },
                  { value: 'process_deviation', label: 'انحراف العملية' },
                  { value: 'contamination', label: 'تلوث' },
                  { value: 'dimensional_out_of_spec', label: 'أبعاد خارج المواصفات' },
                  { value: 'other', label: 'أخرى' },
                ]}
                value={completeScrapReasonCode}
                onChange={(e) => setCompleteScrapReasonCode(e.target.value)}
                className={dialogField}
              />
              <SelectField
                label="تصرف الخردة"
                options={[
                  { value: 'scrap', label: 'تخريد' },
                  { value: 'rework', label: 'إعادة تصنيع' },
                  { value: 'use_as_is', label: 'استخدام كما هو' },
                  { value: 'return_to_supplier', label: 'إرجاع للمورد' },
                ]}
                value={completeScrapDisposition}
                onChange={(e) => setCompleteScrapDisposition(e.target.value)}
                className={dialogField}
              />
            </>
          )}
          {completeOrder && (
            <OverproductionOverride
              accounted={completeAccounted}
              planned={completeOrder.quantity}
              entering={completeEntering}
              canOverride={canApprove}
              enabled={completeOverride}
              onEnabledChange={setCompleteOverride}
              reason={completeOverrideReason}
              onReasonChange={setCompleteOverrideReason}
              fieldClassName={dialogField}
            />
          )}
          <TextField
            label="كمية إعادة التشغيل (اختياري)"
            type="number"
            step="any"
            value={completeRework}
            onChange={(e) => setCompleteRework(e.target.value)}
            className={dialogField}
          />
          {Number(completeRework) > 0 && (
            <>
              <TextField
                label="المرتبط بأمر إنتاج (مذكر - للتكلفة والتتبع)"
                placeholder="مثال: PO-2026-001"
                value={completeReworkLinkedOrderId}
                onChange={(e) => setCompleteReworkLinkedOrderId(e.target.value)}
                className={dialogField}
              />
              <TextField
                label="المرتبط بمخرج/دفعة الإنتاج الأصلي"
                placeholder="مثال: LOT-2026-001"
                value={completeReworkLinkedOutputId}
                onChange={(e) => setCompleteReworkLinkedOutputId(e.target.value)}
                className={dialogField}
              />
            </>
          )}
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إذا كان للمنتج خطة فحص نهائي نشطة، يُحتجز الناتج في الحجر الصحي حتى اعتماد الجودة، ويُنشأ فحص تلقائي لهذه الدفعة. يتطلب ذلك صلاحية الجودة.
          </p>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!shortCloseId}
        onOpenChange={() => setShortCloseId(null)}
        title="إغلاق أمر الإنتاج مبكراً"
        description={shortCloseOrder ? `إغلاق الأمر ${shortCloseOrder.orderNumber} مع ترك الكمية غير المنتجة (${qtyText(Math.max(0, shortCloseOrder.quantity - shortCloseOrder.producedQuantity), shortCloseOrder.productId)}) دون إنتاج.` : 'أدخل سبب الإغلاق المبكر.'}
        onConfirm={handleShortClose}
        isLoading={shortCloseMutation.isPending}
        confirmDisabled={!shortCloseReason.trim()}
      >
        <div className="mb-4 space-y-3 font-warm-body">
          {shortCloseOrder && (
            <dl className={dialogPanel}>
              <dt className={dialogDt}>الكمية غير المنتجة</dt>
              <dd className={dialogDd}>{qtyText(Math.max(0, shortCloseOrder.quantity - shortCloseOrder.producedQuantity), shortCloseOrder.productId)}</dd>
              <dt className={dialogDt}>النتيجة</dt>
              <dd className={cn(dialogDd, 'text-light-on-surface-variant dark:text-dark-on-surface-variant')}>
                المواد المنصرفة والمنتجات النهائية المسجلة تبقى كما هي، ويصبح الأمر «مكتمل» مع علامة إغلاق مبكر.
              </dd>
            </dl>
          )}
          <TextField
            label="سبب الإغلاق المبكر (مطلوب)"
            value={shortCloseReason}
            onChange={(e) => setShortCloseReason(e.target.value)}
            className={dialogField}
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => { setCancelId(null); setCancelReason(''); }}
        title="إلغاء أمر الإنتاج"
        description={cancelOrder ? `إلغاء الأمر ${cancelOrder.orderNumber} — المنتج ${productNameById.get(cancelOrder.productId) ?? 'غير معروف'}؟` : 'هل أنت متأكد من إلغاء أمر الإنتاج هذا?'}
        onConfirm={handleCancel}
        isLoading={cancelMutation.isPending}
        variant="destructive"
      >
        {cancelOrder && (
          <dl className={dialogPanel}>
            <dt className={dialogDt}>المنتج حتى الآن</dt>
            <dd className={dialogDd}>{qtyText(cancelOrder.producedQuantity, cancelOrder.productId)}</dd>
            <dt className={dialogDt}>تنبيه</dt>
            <dd className={cn(dialogDd, 'text-light-on-surface-variant dark:text-dark-on-surface-variant')}>
              الإلغاء مسموح فقط لأمر لم يستهلك أي مواد. إذا كان الأمر قد أنتج أو استهلك مواد فاستخدم «إغلاق مبكر» بدلاً منه للحفاظ على المواد المنصرفة والمنتجات المسجلة.
            </dd>
          </dl>
        )}
        {/* Persisted as `cancelReason` on the order and carried into the audit
            entry, so a later reader can tell WHY an order was abandoned. */}
        <TextField
          label="سبب الإلغاء (اختياري)"
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          className={dialogField}
        />
      </ConfirmDialog>
    </div>
  );
}
