import { useState, type ReactNode } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useToast } from '../../../components/feedback/toast/Toast';
import {
  useProductionOrderById, useStagesByOrder, useActiveBoms, useRoutingById,
  useApproveProductionOrder, useStartProduction, useCompleteProduction, useCancelProductionOrder,
  useShortCloseProductionOrder,
} from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { computeStageTimeVariance } from '../../../services/ProductionStageService';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useUserList } from '../../../hooks/useUsers';
import { warehouseOption } from '../../../lib/selectLabels';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms';
import { OverproductionOverride, exceedsPlannedQuantity } from '../components/OverproductionOverride';
import { CreateFinishedProductsDialog } from '../components/CreateFinishedProductsDialog';
import { toUserMessage } from '../../../lib/errorMessages';
import { newIdempotencyKey } from '../../../lib/idempotencyKey';
import { cn } from '../../../lib/utils';
import { useProductionCostTolerancePct } from '../../../hooks/useGeneralSettings';
import { reconcileMaterialCosts } from '../../../lib/productionCostReconciliation';

/* ── Warm control classes (mirrors the other redesigned screens) ─────────── */
const cardShell =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

const sectionTitle = 'font-warm-headline text-warm-title-md';

const metaLabel = 'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

const actionPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-md font-warm-label text-warm-label-md text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const actionOutline =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';

const actionSecondary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-secondary px-gutter-md font-warm-label text-warm-label-md text-light-on-secondary transition-colors duration-100 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-secondary dark:bg-dark-secondary dark:text-dark-on-secondary dark:focus-visible:ring-dark-secondary';

const actionWarning =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-warning-container px-gutter-md font-warm-label text-warm-label-md text-light-on-warning-container transition-colors duration-100 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-warning dark:bg-dark-warning-container dark:text-dark-on-warning-container dark:focus-visible:ring-dark-warning';

const actionDanger =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-error/40 px-gutter-md font-warm-label text-warm-label-md text-light-error transition-colors duration-100 hover:bg-light-error-container/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:border-dark-error/40 dark:text-dark-error dark:hover:bg-dark-error-container/20 dark:focus-visible:ring-dark-error';

const tableHead = 'border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container';
const thClass =
  'whitespace-nowrap px-3 py-2.5 text-start font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
const thNumeric =
  'whitespace-nowrap px-3 py-2.5 text-end font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
const tableBody = 'divide-y divide-light-outline-variant dark:divide-dark-outline-variant';
const tableRow = 'transition-colors hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container/50';
const numericCell = 'whitespace-nowrap px-3 py-2 text-end font-warm-mono text-warm-mono-md tabular-nums';

const favourableText = 'text-light-success dark:text-dark-success';
const unfavourableText = 'text-light-error dark:text-dark-error';

/* ── Warm status pill tones ────────────────────────────────────────────────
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

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

function PackageIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m7.5 4.27 9 5.15" />
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5" />
      <path d="M12 22V12" />
    </svg>
  );
}

const fmtDateTime = (d: unknown) => {
  if (!d) return '-';
  if (d instanceof Date) return d.toLocaleString('ar-EG');
  const toDate = (d as { toDate?: () => Date }).toDate;
  if (typeof toDate === 'function') return toDate.call(d).toLocaleString('ar-EG');
  return '-';
};

const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function JournalEntryLink({ entryId, label }: { entryId?: string; label: string }) {
  if (!entryId) {
    return (
      <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        -
      </span>
    );
  }
  return (
    <Link
      to={`/accounting/journal-entries/${entryId}`}
      className="font-warm-mono text-warm-mono-sm text-light-primary hover:underline dark:text-dark-primary"
    >
      {/* C12: the trailing `←` is a bidi-neutral arrow, so in RTL it renders
          pointing the wrong way. An explicit chevron flipped with
          `rtl:scale-x-[-1]` reads correctly in both directions. */}
      <span className="inline-flex items-center gap-1">
        <span>{label}:</span>
        <bdi dir="ltr">{entryId.slice(0, 8)}</bdi>
        <svg
          {...iconProps}
          width="12"
          height="12"
          className="inline-block shrink-0 rtl:scale-x-[-1]"
        >
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </span>
    </Link>
  );
}

function CostRow({ label, actual, expected }: { label: string; actual: number; expected?: number }) {
  const hasVariance = expected !== undefined;
  const variance = hasVariance ? actual - expected : 0;
  return (
    <tr className={tableRow}>
      <th scope="row" className="px-3 py-2 text-start font-warm-label text-warm-label-md">
        {label}
      </th>
      <td className={numericCell}>
        <bdi dir="ltr">{fmt(actual)}</bdi>
      </td>
      {hasVariance && (
        <td className={numericCell}>
          <bdi dir="ltr">{fmt(expected)}</bdi>
        </td>
      )}
      {hasVariance && (
        <td className={cn(numericCell, 'font-semibold', variance < 0 ? favourableText : variance > 0 ? unfavourableText : '')}>
          <bdi dir="ltr">
            {variance < 0 ? '-' : ''}
            {fmt(Math.abs(variance))}
          </bdi>
        </td>
      )}
    </tr>
  );
}

function VarianceBar({ variance }: { variance: number }) {
  const absV = Math.abs(variance);
  const maxDisplay = 5000;
  const widthPct = Math.min(100, (absV / maxDisplay) * 100);

  return (
    <div className="flex items-center gap-2">
      <div className="h-3 w-24 overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high">
        <div
          className={cn('h-full rounded-full', variance < 0 ? 'bg-light-success dark:bg-dark-success' : 'bg-light-error dark:bg-dark-error')}
          style={{ width: `${widthPct}%` }}
        />
      </div>
      {/* C3: the sign now lives INSIDE the `<bdi>` with the figure, so the UBA
          can no longer strand it on the far side of the number in an RTL run. */}
      <bdi
        dir="ltr"
        className={cn(
          'font-warm-mono text-warm-mono-md font-semibold tabular-nums',
          variance < 0 ? favourableText : unfavourableText,
        )}
      >
        {variance < 0 ? '-' : '+'}
        {fmt(absV)}
      </bdi>
    </div>
  );
}

function InfoItem({
  label,
  children,
  mono = false,
  className,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className={metaLabel}>{label}</dt>
      <dd
        className={cn(
          'mt-0.5 min-w-0 break-words font-warm-body text-warm-body-md',
          mono && 'font-warm-mono text-warm-mono-md tabular-nums',
        )}
      >
        {children}
      </dd>
    </div>
  );
}

export default function ProductionOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, hasPermission } = useAuthStore();
  const { toast } = useToast();
  const canWrite = hasPermission('production:write');
  const canApprove = hasPermission('production:approve');
  // Mirror the service's permission sets (start/short-close/cancel need
  // inventory:write too; completion needs accounting write+post).
  const canRunInventoryStep = canWrite && hasPermission('inventory:write');
  const canCompleteOrder = canRunInventoryStep && hasPermission('accounting:write') && hasPermission('accounting:post');
  // Hook must run on every render, before any early return below.
  const costTolerancePct = useProductionCostTolerancePct();
  const { data: order, isLoading: orderLoading, error: orderError, refetch: refetchOrder } = useProductionOrderById(id ?? null);
  const { data: stages, isLoading: stagesLoading, error: stagesError, refetch: refetchStages } = useStagesByOrder(id ?? null);
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: activeBoms } = useActiveBoms();
  const { data: routing } = useRoutingById(order?.routingId ?? null);
  const { data: costCentersData } = useCostCenterList({ pageSize: 200 });
  const { data: userList } = useUserList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });

  const approveMutation = useApproveProductionOrder();
  const startMutation = useStartProduction();
  const completeMutation = useCompleteProduction();
  const cancelMutation = useCancelProductionOrder();
  const shortCloseMutation = useShortCloseProductionOrder();

  const [approveOpen, setApproveOpen] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completeQty, setCompleteQty] = useState(0);
  const [completeWarehouse, setCompleteWarehouse] = useState('');
  const [completeScrap, setCompleteScrap] = useState('');
  const [completeScrapReason, setCompleteScrapReason] = useState('');
  const [completeRework, setCompleteRework] = useState('');
  const [completeReworkNotes, setCompleteReworkNotes] = useState('');
  const [completeOverride, setCompleteOverride] = useState(false);
  const [completeOverrideReason, setCompleteOverrideReason] = useState('');
  // One key per opened dialog: retries of the same submit are replays.
  const [completeKey, setCompleteKey] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [shortCloseOpen, setShortCloseOpen] = useState(false);
  const [shortCloseReason, setShortCloseReason] = useState('');
  const [finishedOpen, setFinishedOpen] = useState(false);

  if (orderLoading || stagesLoading) {
    return (
      <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
        <div role="status" aria-live="polite" className="flex flex-col gap-gutter-lg">
          <span className="sr-only">جاري تحميل أمر الإنتاج...</span>
          <div className="h-10 w-72 animate-pulse rounded-warm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-warm-md bg-light-surface-container-high dark:bg-dark-surface-container-high"
              />
            ))}
          </div>
          <div className="h-24 animate-pulse rounded-warm-md bg-light-surface-container-high dark:bg-dark-surface-container-high" />
          <div className="h-72 animate-pulse rounded-warm-md bg-light-surface-container-high dark:bg-dark-surface-container-high" />
        </div>
      </div>
    );
  }

  // A FAILED read is not a MISSING order. Rendering "أمر الإنتاج غير موجود" for
  // a `permission-denied` read told the user their order had been deleted.
  if (orderError) {
    return (
      <div className="stitch-warm flex flex-col bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
        <div
          role="alert"
          className="mx-auto flex w-full max-w-xl flex-col items-center gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/35 p-section text-center dark:border-dark-error dark:bg-dark-error-container/35"
        >
          <AlertIcon className="h-8 w-8 text-light-error dark:text-dark-error" />
          <h1 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">
            تعذّر تحميل أمر الإنتاج
          </h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
            {toUserMessage(orderError, { fallback: 'حدث خطأ أثناء القراءة.' })}
          </p>
          <div className="flex flex-wrap justify-center gap-gutter-sm">
            <button type="button" onClick={() => { void refetchOrder(); }} className={actionOutline}>
              إعادة المحاولة
            </button>
            <Link to="/production/orders" className={actionPrimary}>
              العودة للأوامر
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="stitch-warm flex flex-col bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
        <div className={cn(cardShell, 'mx-auto flex w-full max-w-xl flex-col items-center gap-gutter-md p-section text-center')}>
          <PackageIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <h1 className="font-warm-headline text-warm-title-lg">أمر الإنتاج غير موجود</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تعذّر العثور على أمر الإنتاج المطلوب أو تم حذفه.
          </p>
          <Link to="/production/orders" className={actionPrimary}>
            العودة لأوامر الإنتاج
          </Link>
        </div>
      </div>
    );
  }

  // The stage list is supporting detail, not the page: a failed read must not
  // hide the order itself, so it degrades to a notice with its own retry.
  const stagesFailed = !!stagesError;

  const products = productsData?.data ?? [];
  const product = products.find((p) => p.id === order.productId);
  const productName = product?.name ?? 'غير معروف';
  const unit = product?.unit ?? '';
  const withUnit = (q: number) => (unit ? `${q} ${unit}` : `${q}`);
  /* In RTL text the number is isolated LTR but the Arabic unit must stay in the
     surrounding RTL flow, otherwise `dir="ltr"` puts the unit left of the number
     and reverses the reading order. `withUnit` is only for plain-text contexts
     (dialog descriptions); JSX cells use this. */
  const qty = (q: number): ReactNode => (
    <>
      <bdi dir="ltr">{q}</bdi>
      {unit ? ` ${unit}` : ''}
    </>
  );
  const bom = (activeBoms ?? []).find((b) => b.id === order.bomId) ?? null;
  const bomLabel = bom ? `${bom.name} (إصدار ${bom.version})` : '—';
  // Distinct stage work-center names for prefill-only list links (the service
  // matches prefix-on-code only, so these seed the search box — see WorkCentersPage).
  const distinctWorkCenterNames = Array.from(
    new Set((stages ?? []).map((s) => s.workCenterName).filter((n): n is string => !!n)),
  );
  const routingLabel = order.routingId ? (routing?.name ?? '—') : '—';
  const costCenterName = order.costCenterId
    ? ((costCentersData?.data ?? []).find((c) => c.id === order.costCenterId)?.name ?? '—')
    : '—';
  const creatorName = (userList?.data ?? []).find((u) => u.id === order.createdBy)?.displayName ?? '—';
  const userNameById = (id: string | undefined | null) => {
    if (!id) return '—';
    // New rows store the user id and carry `assignedToName` alongside; legacy
    // rows stored the display name in `assignedTo` itself, so only Firebase-style
    // uids are looked up and anything else is already human-readable text.
    if (!/^[A-Za-z0-9]{20,}$/.test(id)) return id;
    return (userList?.data ?? []).find((u) => u.id === id || u.email === id)?.displayName ?? '—';
  };
  const warehouseOptions = (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city }));
  const hasCosts = order.totalProductionCost != null && order.totalProductionCost > 0;
  const hasExpected = order.expectedProductionCost != null;
  const hasVariance = hasCosts && order.productionVariance != null;
  const remaining = Math.max(0, order.quantity - order.producedQuantity);
  const progressPct = order.quantity > 0 ? Math.min(100, Math.round((order.producedQuantity / order.quantity) * 100)) : null;

  // Combined output limit (good + scrap) and its authorized override. Mirrors
  // the service guard so the dialog never offers a confirm it would refuse.
  const completeAccounted = (order.producedQuantity ?? 0) + (order.scrappedQuantity ?? 0);
  const completeEntering = completeQty + (Number(completeScrap) || 0);
  const completeExceedsPlan = exceedsPlannedQuantity(completeAccounted, order.quantity, completeEntering);
  const completeOverrideReady =
    !completeExceedsPlan
    || (canApprove && completeOverride && completeOverrideReason.trim().length > 0);

  /*
    Both material-cost sources are kept, never merged:
    - the routing standard was snapshotted as `expectedMaterialCost` (total);
    - the BOM theoretical cost is the frozen `bomSnapshot.totalCost` (per unit).
    They are compared per unit against the configured tolerance and only
    WARNED about - the order stays valid and the variance keeps its own plan.
  */
  const materialReconciliation = reconcileMaterialCosts(
    order.expectedMaterialCost != null && order.quantity > 0
      ? order.expectedMaterialCost / order.quantity
      : null,
    order.bomSnapshot?.totalCost,
    costTolerancePct,
  );

  const expectedUnitCost =
    order.expectedProductionCost != null && order.quantity > 0 ? order.expectedProductionCost / order.quantity : null;
  const actualUnitCost =
    order.unitCost ?? (hasCosts && order.producedQuantity > 0 ? (order.totalProductionCost ?? 0) / order.producedQuantity : null);

  const handleApprove = async () => {
    if (!user) return;
    try {
      await approveMutation.mutateAsync({ id: order.id, userId: user.id, userEmail: user.email });
      setApproveOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الموافقة على أمر الإنتاج.' }) });
    }
  };

  const handleStart = async () => {
    if (!user) return;
    try {
      await startMutation.mutateAsync({ id: order.id, userId: user.id, userEmail: user.email });
      setStartOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل بدء أمر الإنتاج.' }) });
    }
  };

  const handleComplete = async () => {
    // The gate REPORTS itself instead of returning silently outside the try: an
    // operator clicking تأكيد with an empty warehouse select or a zero quantity
    // saw the dialog simply not react. The dialog also disables its confirm
    // button on the same condition.
    const scrapQuantity = Number(completeScrap) || 0;
    const reworkQuantity = Number(completeRework) || 0;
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
        id: order.id,
        producedQuantity: completeQty,
        warehouseId: completeWarehouse,
        scrapQuantity: scrapQuantity > 0 ? scrapQuantity : undefined,
        scrapReason: scrapQuantity > 0 ? completeScrapReason : undefined,
        reworkQuantity: reworkQuantity > 0 ? reworkQuantity : undefined,
        reworkNotes: reworkQuantity > 0 ? completeReworkNotes : undefined,
        overproductionReason: completeExceedsPlan && completeOverride ? completeOverrideReason.trim() : undefined,
        completionKey: completeKey || undefined,
        userId: user.id,
        userEmail: user.email,
      });
      setCompleteOpen(false);
      setCompleteKey('');
      setCompleteQty(0);
      setCompleteWarehouse('');
      setCompleteScrap('');
      setCompleteScrapReason('');
      setCompleteRework('');
      setCompleteReworkNotes('');
      setCompleteOverride(false);
      setCompleteOverrideReason('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إكمال أمر الإنتاج.' }) });
    }
  };

  const handleShortClose = async () => {
    if (!shortCloseReason.trim()) {
      toast({ type: 'error', title: 'خطأ', description: 'سبب الإغلاق المبكر مطلوب — يُحفظ مع الأمر كسجله.' });
      return;
    }
    if (!user) {
      toast({ type: 'error', title: 'خطأ', description: 'تعذّر تحديد المستخدم الحالي. أعد تحميل الصفحة.' });
      return;
    }
    try {
      await shortCloseMutation.mutateAsync({ id: order.id, reason: shortCloseReason.trim(), userId: user.id, userEmail: user.email });
      setShortCloseOpen(false);
      setShortCloseReason('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إغلاق أمر الإنتاج مبكراً.' }) });
    }
  };

  const handleCancel = async () => {
    if (!user) return;
    try {
      await cancelMutation.mutateAsync({ id: order.id, reason: cancelReason.trim() || undefined, userId: user.id, userEmail: user.email });
      setCancelOpen(false);
      setCancelReason('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إلغاء أمر الإنتاج.' }) });
    }
  };

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Header: order identity + status actions */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h1 className="font-warm-headline text-warm-headline-lg font-warm-mono">
              <bdi dir="ltr">{order.orderNumber}</bdi>
            </h1>
            <StatusBadge status={order.status} className={ORDER_STATUS_PILL[order.status] ?? ''} />
            {/* The short-close flag is the only thing distinguishing an order
                abandoned mid-way from one that ran to completion. */}
            {order.shortClosed && (
              <span className="inline-flex items-center rounded-full bg-light-warning-container px-2.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                إغلاق مبكر
              </span>
            )}
          </div>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {productName}
            {product && (
              <>
                {' '}
                · <bdi dir="ltr">{product.code}</bdi>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-xs">
          {order.status === 'pending' && canApprove && (
            // Visible but disabled for the creator: the two-person control is
            // deliberate (service + firestore.rules), and hiding the button made
            // it look like a missing permission instead of a missing approver.
            <button
              type="button"
              onClick={() => { if (order.createdBy !== user?.id) setApproveOpen(true); }}
              disabled={order.createdBy === user?.id}
              title={order.createdBy === user?.id ? 'لا يمكنك اعتماد أمر أنشأته بنفسك — يلزم معتمد آخر' : undefined}
              className={cn(actionOutline, order.createdBy === user?.id && 'cursor-not-allowed opacity-50')}
            >
              موافقة
            </button>
          )}
          {order.status === 'approved' && canRunInventoryStep && (
            <button type="button" onClick={() => setStartOpen(true)} className={actionPrimary}>
              بدء
            </button>
          )}
           {(order.status === 'processing' || order.status === 'partially_completed') && canCompleteOrder && (
             <button
               type="button"
               onClick={() => { setCompleteOpen(true); setCompleteQty(remaining); setCompleteWarehouse(''); setCompleteScrap(''); setCompleteScrapReason(''); setCompleteRework(''); setCompleteReworkNotes(''); setCompleteOverride(false); setCompleteOverrideReason(''); setCompleteKey(newIdempotencyKey()); }}
               className={actionSecondary}
             >
               إكمال
             </button>
           )}
           {order.status === 'completed' && product?.itemType === 'semi_finished' && canWrite && (
             <button type="button" onClick={() => setFinishedOpen(true)} className={actionPrimary}>
               إنشاء منتجات نهائية
             </button>
           )}
          {(order.status === 'processing' || order.status === 'partially_completed') && canRunInventoryStep && (
            <button
              type="button"
              onClick={() => { setShortCloseOpen(true); setShortCloseReason(''); }}
              className={actionWarning}
            >
              إغلاق مبكر
            </button>
          )}
          {(order.status === 'pending' || order.status === 'approved' || order.status === 'processing' || order.status === 'partially_completed') && canRunInventoryStep && (
            <button type="button" onClick={() => { setCancelOpen(true); setCancelReason(''); }} className={actionDanger}>
              إلغاء
            </button>
          )}
          <button type="button" onClick={() => navigate('/production/orders')} className={actionOutline}>
            العودة للأوامر
          </button>
        </div>
      </header>

      {/* Key totals with progress */}
      <section aria-label="إحصائيات الكمية والإنجاز" className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 xl:grid-cols-4">
        <article className={cn(cardShell, 'p-gutter-md')}>
          <div className={metaLabel}>الكمية المخططة</div>
          <div className="mt-1 font-warm-mono text-warm-headline-md font-semibold tabular-nums">
            {qty(order.quantity)}
          </div>
        </article>
        <article className={cn(cardShell, 'p-gutter-md')}>
          <div className={metaLabel}>الكمية المنتجة</div>
          <div className={cn('mt-1 font-warm-mono text-warm-headline-md font-semibold tabular-nums', favourableText)}>
            {qty(order.producedQuantity)}
          </div>
        </article>
        <article className={cn(cardShell, 'p-gutter-md')}>
          <div className={metaLabel}>المتبقي</div>
          <div className="mt-1 font-warm-mono text-warm-headline-md font-semibold tabular-nums text-light-warning dark:text-dark-warning">
            {qty(remaining)}
          </div>
        </article>
        <article className={cn(cardShell, 'flex flex-col justify-between p-gutter-md')}>
          <div className="flex items-center justify-between gap-gutter-sm">
            <span className={metaLabel}>نسبة الإنجاز</span>
            <span className="font-warm-mono text-warm-title-md font-semibold tabular-nums">
              <bdi dir="ltr">{progressPct != null ? `${progressPct}%` : '-'}</bdi>
            </span>
          </div>
          <div
            className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high"
            title={progressPct != null ? `${progressPct}% مكتمل` : undefined}
          >
            <div className="h-full rounded-full bg-light-primary dark:bg-dark-primary" style={{ width: `${progressPct ?? 0}%` }} />
          </div>
          <p className="mt-2 font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span className="font-warm-body">تاريخ النهاية: </span>
            <bdi>{order.endDate ? order.endDate.toDate().toLocaleDateString('ar-EG') : '—'}</bdi>
          </p>
        </article>
      </section>

      {/* Information grid */}
      <section aria-label="البيانات الأساسية للأمر" className={cn(cardShell, 'p-gutter-lg')}>
        <h2 className={cn(sectionTitle, 'mb-3')}>معلومات الأمر</h2>
        <dl className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 xl:grid-cols-4">
          <InfoItem label="رقم الأمر" mono>
            <bdi dir="ltr">{order.orderNumber}</bdi>
          </InfoItem>
          <InfoItem label="الحالة">
            <span className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={order.status} className={ORDER_STATUS_PILL[order.status] ?? ''} />
              {order.shortClosed && (
                <span className="rounded-warm-sm bg-light-warning-container px-1.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                  إغلاق مبكر
                </span>
              )}
            </span>
            {order.shortClosed && (
              <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {order.shortCloseReason ? `سبب الإغلاق المبكر: ${order.shortCloseReason}` : 'أُغلق الأمر مبكراً قبل اكتمال الكمية.'}
              </p>
            )}
          </InfoItem>
          <InfoItem label="المنتج">
            <span title={order.productId}>{productName}</span>
            {product && (
              <span className="block font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">
                {product.code} • {product.unit}
              </span>
            )}
          </InfoItem>
          <InfoItem label="قائمة المواد">
            <span title={order.bomId}>{bomLabel}</span>
          </InfoItem>
          <InfoItem label="المسار">
            <span title={order.routingId ?? ''}>{routingLabel}</span>
          </InfoItem>
          <InfoItem label="مركز التكلفة">
            <span title={order.costCenterId ?? ''}>{costCenterName}</span>
          </InfoItem>
          <InfoItem label="الكمية المخططة" mono>
            {qty(order.quantity)}
          </InfoItem>
          <InfoItem label="الكمية الفعلية" mono>
            {qty(order.producedQuantity)}
          </InfoItem>
          <InfoItem label="المتبقي" mono>
            {qty(remaining)}
          </InfoItem>
          <InfoItem label="الهالك" mono>
            {qty(order.scrappedQuantity ?? 0)}
          </InfoItem>
          <InfoItem label="إعادة التشغيل" mono>
            <span title={order.reworkNotes ?? ''}>
              {qty(order.reworkQuantity ?? 0)}
            </span>
          </InfoItem>
          <InfoItem label="نسبة الإنجاز" mono>
            <bdi dir="ltr">{progressPct != null ? `${progressPct}%` : '-'}</bdi>
          </InfoItem>
          <InfoItem label="المسؤول">{order.assignedToName ?? userNameById(order.assignedTo)}</InfoItem>
          <InfoItem label="تاريخ البداية" mono>
            <bdi>{order.startDate?.toDate().toLocaleDateString('ar-EG') ?? '-'}</bdi>
          </InfoItem>
          <InfoItem label="تاريخ النهاية" mono>
            <bdi>{order.endDate?.toDate().toLocaleDateString('ar-EG') ?? '-'}</bdi>
          </InfoItem>
          <InfoItem label="أنشئ بواسطة">
            <span title={order.createdBy}>{creatorName}</span>
          </InfoItem>
          <InfoItem label="ملاحظات" className="sm:col-span-2 xl:col-span-4">
            {order.notes ?? '—'}
          </InfoItem>
        </dl>
      </section>

      {/*
        Both material-cost sources are preserved (routing standard → the
        variance plan, BOM → what completion consumes). This only WARNS when
        they disagree beyond the configured tolerance; it never blocks.
      */}
      {materialReconciliation?.exceedsTolerance && (
        <section
          role="alert"
          aria-label="تنبيه تعارض تكلفة المواد"
          className="rounded-warm-md border border-light-warning/40 bg-light-warning-container p-gutter-md font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
        >
          <p className="font-warm-label text-warm-label-md">
            تنبيه: تكلفة المواد القياسية في المسار لا تطابق تكلفة قائمة المواد
          </p>
          <p className="mt-1 leading-snug">
            المسار: <bdi dir="ltr">{fmt(materialReconciliation.routingStandardPerUnit)}</bdi> للوحدة · قائمة المواد:{' '}
            <bdi dir="ltr">{fmt(materialReconciliation.bomTheoreticalPerUnit)}</bdi> للوحدة · الفرق{' '}
            <bdi dir="ltr">{fmt(materialReconciliation.differencePct)}%</bdi> (السماحية{' '}
            <bdi dir="ltr">{fmt(costTolerancePct)}%</bdi>). لا يمنع هذا التنبيه التنفيذ، لكن تقرير الانحراف سيبدو
            كخسارة إنتاج حقيقية إن كانت إحدى التكلفتين قديمة.
          </p>
        </section>
      )}

      {/* Cost analysis + expected costs + variance panel */}
      {hasCosts ? (
        <div className="grid grid-cols-1 gap-gutter-lg xl:grid-cols-3">
          <section
            aria-label="تحليل التكاليف"
            className={cn(cardShell, 'overflow-hidden', hasVariance ? 'xl:col-span-2' : 'xl:col-span-3')}
          >
            <div className="border-b border-light-outline-variant px-4 py-3 font-warm-headline text-warm-title-md dark:border-dark-outline-variant">
              تحليل التكاليف
            </div>
            <div className="overflow-x-auto">
              {/* E4: `min-w` — with only `w-full` the browser compresses the
                  columns to fit instead of engaging the horizontal scroller. */}
              <table className="w-full min-w-[420px] border-collapse text-start">
                <caption className="sr-only">تحليل التكاليف</caption>
                <thead className={tableHead}>
                  <tr>
                    <th scope="col" className={thClass}>البند</th>
                    <th scope="col" className={thNumeric}>الفعلي</th>
                    {hasExpected && <th scope="col" className={thNumeric}>المتوقع</th>}
                    {hasExpected && <th scope="col" className={thNumeric}>الانحراف</th>}
                  </tr>
                </thead>
                <tbody className={tableBody}>
                  <CostRow label="المواد" actual={order.totalMaterialCost ?? 0} expected={order.expectedMaterialCost} />
                  <CostRow label="الأجور" actual={order.totalLaborCost ?? 0} expected={order.expectedLaborCost} />
                  <CostRow label="النفقات العامة" actual={order.totalOverheadCost ?? 0} expected={order.expectedOverheadCost} />
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-light-outline-variant bg-light-surface-container font-semibold dark:border-dark-outline-variant dark:bg-dark-surface-container">
                    <th scope="row" className="px-3 py-2 text-start font-warm-label text-warm-label-md">الإجمالي</th>
                    <td className={numericCell}>
                      <bdi dir="ltr">{fmt(order.totalProductionCost ?? 0)}</bdi>
                    </td>
                    {hasExpected && (
                      <td className={numericCell}>
                        <bdi dir="ltr">{fmt(order.expectedProductionCost ?? 0)}</bdi>
                      </td>
                    )}
                    {hasExpected && (
                      <td
                        className={cn(
                          numericCell,
                          'font-semibold',
                          (order.productionVariance ?? 0) < 0 ? favourableText : unfavourableText,
                        )}
                      >
                        <bdi dir="ltr">
                          {(order.productionVariance ?? 0) < 0 ? '-' : ''}
                          {fmt(Math.abs(order.productionVariance ?? 0))}
                        </bdi>
                      </td>
                    )}
                  </tr>
                  {order.unitCost != null && (
                    <tr className="bg-light-surface-container dark:bg-dark-surface-container">
                      <th scope="row" className="px-3 py-2 text-start font-warm-label text-warm-label-md">تكلفة الوحدة</th>
                      <td className={cn(numericCell, 'font-semibold')} colSpan={hasExpected ? 3 : 1}>
                        <bdi dir="ltr">{fmt(order.unitCost)}</bdi>
                      </td>
                    </tr>
                  )}
                </tfoot>
              </table>
            </div>
          </section>

          {hasVariance && (
            <section
              aria-label="التكاليف المتوقعة والانحراف"
              className={cn(cardShell, 'flex flex-col justify-between gap-gutter-md p-gutter-lg')}
            >
              <div>
                <h2 className={sectionTitle}>التكاليف المتوقعة والانحراف</h2>
                <dl className="mt-3 flex flex-col gap-2 font-warm-body text-warm-body-sm">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">التكلفة المتوقعة للوحدة:</dt>
                    <dd className="font-warm-mono font-semibold tabular-nums">
                      <bdi dir="ltr">{expectedUnitCost != null ? fmt(expectedUnitCost) : '—'}</bdi>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">التكلفة الفعلية الحالية للوحدة:</dt>
                    <dd className="font-warm-mono font-semibold tabular-nums">
                      <bdi dir="ltr">{actualUnitCost != null ? fmt(actualUnitCost) : '—'}</bdi>
                    </dd>
                  </div>
                </dl>
              </div>
              <div
                className={cn(
                  'flex flex-col gap-gutter-sm rounded-warm border p-gutter-md',
                  (order.productionVariance ?? 0) < 0
                    ? 'border-light-success/40 bg-light-success-container/40 dark:border-dark-success/40 dark:bg-dark-success-container/40'
                    : 'border-light-error/40 bg-light-error-container/40 dark:border-dark-error/40 dark:bg-dark-error-container/40',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  <span className="font-warm-label text-warm-label-sm">صافي الانحراف</span>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full px-2.5 py-1 font-warm-label text-warm-label-sm',
                      (order.productionVariance ?? 0) < 0
                        ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                        : 'bg-light-error text-light-on-error dark:bg-dark-error dark:text-dark-on-error',
                    )}
                  >
                    {(order.productionVariance ?? 0) < 0 ? 'مواتي' : 'غير مواتي'}
                  </span>
                </div>
                <VarianceBar variance={order.productionVariance ?? 0} />
                <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {/* Standard cost, not budget. `productionVariance` is measured
                      against `expectedProductionCost` — the BOM/routing standard
                      snapshotted onto the order. There is no budget in the model. */}
                  {(order.productionVariance ?? 0) < 0
                    ? 'مواتي (أقل من التكلفة القياسية)'
                    : 'غير مواتي (أعلى من التكلفة القياسية)'}
                </p>
              </div>
            </section>
          )}
        </div>
      ) : hasExpected ? (
        /* Planned costs (visible before completion) */
        <section className={cn(cardShell, 'overflow-hidden')}>
          <div className="border-b border-light-outline-variant px-4 py-3 font-warm-headline text-warm-title-md dark:border-dark-outline-variant">
            التكاليف المتوقعة (قبل الإكمال)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] border-collapse text-start">
              <caption className="sr-only">التكاليف المتوقعة</caption>
              <thead className={tableHead}>
                <tr>
                  <th scope="col" className={thClass}>البند</th>
                  <th scope="col" className={thNumeric}>المتوقع</th>
                </tr>
              </thead>
              <tbody className={tableBody}>
                <CostRow label="المواد" actual={order.expectedMaterialCost ?? 0} />
                <CostRow label="الأجور" actual={order.expectedLaborCost ?? 0} />
                <CostRow label="النفقات العامة" actual={order.expectedOverheadCost ?? 0} />
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-light-outline-variant bg-light-surface-container font-semibold dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  <th scope="row" className="px-3 py-2 text-start font-warm-label text-warm-label-md">الإجمالي المتوقع</th>
                  <td className={numericCell}>
                    <bdi dir="ltr">{fmt(order.expectedProductionCost ?? 0)}</bdi>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      ) : null}

      {/* Production stages */}
      {stagesFailed && (
        <section role="alert" className={cn(cardShell, 'border-light-error/40 p-gutter-lg dark:border-dark-error/40')}>
          <p className="font-warm-headline text-warm-title-sm text-light-error dark:text-dark-error">
            تعذّر تحميل مراحل الإنتاج
          </p>
          <p className="mt-1 font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بقية بيانات الأمر معروضة بشكل صحيح، لكن جدول المراحل غير متاح.
          </p>
          <button type="button" onClick={() => { void refetchStages(); }} className={cn(actionOutline, 'mt-3')}>
            إعادة المحاولة
          </button>
        </section>
      )}
      {!stagesFailed && stages && stages.length > 0 && (
        <section aria-label="مراحل الإنتاج" className={cn(cardShell, 'overflow-hidden')}>
          <div className="border-b border-light-outline-variant px-4 py-3 font-warm-headline text-warm-title-md dark:border-dark-outline-variant">
            مراحل الإنتاج
          </div>
          <div className="overflow-x-auto">
            {/* E4: 15 columns need a real minimum — with only `w-full` the
                browser compresses each to ~25px at 320px instead of scrolling. */}
            <table className="w-full min-w-[1180px] border-collapse text-start">
              <caption className="sr-only">مراحل الإنتاج</caption>
              <thead className={tableHead}>
                <tr>
                  <th scope="col" className={thClass}>الم رقم</th>
                  <th scope="col" className={thClass}>الاسم</th>
                  <th scope="col" className={thClass}>مركز العمل</th>
                  <th scope="col" className={thClass}>الحالة</th>
                  <th scope="col" className={thClass}>المشغّل</th>
                  <th scope="col" className={thNumeric}>وقت التجهيز الفعلي</th>
                  <th scope="col" className={thNumeric}>وقت التشغيل الفعلي</th>
                  <th scope="col" className={thNumeric}>وقت التجهيز المخطط</th>
                  <th scope="col" className={thNumeric}>وقت التشغيل المخطط</th>
                  <th scope="col" className={thNumeric}>الانحراف (فعلي − مخطط)</th>
                  <th scope="col" className={thNumeric}>كمية مبدوءة</th>
                  <th scope="col" className={thNumeric}>كمية مكتملة</th>
                  <th scope="col" className={thNumeric}>الهالك</th>
                  <th scope="col" className={thClass}>بدء المرحلة</th>
                  <th scope="col" className={thClass}>انتهاء المرحلة</th>
                </tr>
              </thead>
              <tbody className={tableBody}>
                {stages.map((stage) => (
                  <tr key={stage.id} className={tableRow}>
                    <td className="px-3 py-2 font-warm-mono text-warm-mono-sm">
                      <bdi dir="ltr">{stage.stepNumber}</bdi>
                    </td>
                    <td className="px-3 py-2 font-warm-label text-warm-label-md">{stage.name}</td>
                    <td className="px-3 py-2">
                      {stage.workCenterName ? <bdi>{stage.workCenterName}</bdi> : '—'}
                    </td>
                    <td className="px-3 py-2"><StatusBadge status={stage.status} /></td>
                    <td className="px-3 py-2">{stage.assignedToName ?? userNameById(stage.assignedTo)}</td>
                    <td className={numericCell}>
                      <bdi dir="ltr">{stage.actualSetupTimeMinutes != null ? `${stage.actualSetupTimeMinutes} د` : '-'}</bdi>
                    </td>
                    <td className={numericCell}>
                      <bdi dir="ltr">{stage.actualRunTimeMinutes != null ? `${stage.actualRunTimeMinutes} د` : '-'}</bdi>
                    </td>
                    <td className={numericCell}>
                      <bdi dir="ltr">{stage.plannedSetupTimeMinutes != null ? `${stage.plannedSetupTimeMinutes} د` : '-'}</bdi>
                    </td>
                    <td className={numericCell}>
                      <bdi dir="ltr">{stage.plannedRunTimeMinutes != null ? `${stage.plannedRunTimeMinutes} د` : '-'}</bdi>
                    </td>
                    {(() => {
                      const variance = computeStageTimeVariance(stage);
                      if (variance == null) return <td className={numericCell}>-</td>;
                      return (
                        <td className={cn(numericCell, 'font-semibold')}>
                          <bdi
                            dir="ltr"
                            className={variance < 0 ? favourableText : variance > 0 ? unfavourableText : ''}
                          >
                            {variance < 0 ? '-' : variance > 0 ? '+' : ''}
                            {variance === 0 ? '0 د' : `${Math.abs(variance)} د`}
                          </bdi>
                        </td>
                      );
                    })()}
                    <td className={numericCell}><bdi dir="ltr">{stage.quantityStarted}</bdi></td>
                    <td className={numericCell}><bdi dir="ltr">{stage.quantityCompleted}</bdi></td>
                    <td className={numericCell}><bdi dir="ltr">{stage.quantityScrapped}</bdi></td>
                    <td className="whitespace-nowrap px-3 py-2 font-warm-mono text-warm-mono-sm">
                      <bdi>{fmtDateTime(stage.startedAt)}</bdi>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-warm-mono text-warm-mono-sm">
                      <bdi>{fmtDateTime(stage.completedAt)}</bdi>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Related links */}
      <section className={cn(cardShell, 'flex flex-col gap-2 p-gutter-md')}>
        <h2 className={cn(sectionTitle, 'text-warm-title-sm')}>روابط مرتبطة</h2>
        <div className="flex flex-wrap gap-2">
          <Link
            to={bom ? `/production/boms?search=${encodeURIComponent(bom.name)}` : '/production/boms'}
            className="inline-flex min-h-[36px] items-center rounded-warm border border-light-outline-variant px-3 py-1.5 font-warm-label text-warm-label-sm text-light-primary transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-primary dark:hover:bg-dark-surface-container"
          >
            قائمة المواد: {bomLabel} — عرض في قوائم المواد
          </Link>
          {order.routingId && (
            <Link
              to={routing?.name ? `/production/routings?search=${encodeURIComponent(routing.name)}` : '/production/routings'}
              className="inline-flex min-h-[36px] items-center rounded-warm border border-light-outline-variant px-3 py-1.5 font-warm-label text-warm-label-sm text-light-primary transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-primary dark:hover:bg-dark-surface-container"
            >
              المسار: {routingLabel} — عرض في المسارات
            </Link>
          )}
          <Link
            to={product ? `/inventory/stock-levels?productId=${order.productId}&search=${encodeURIComponent(product.name)}` : `/inventory/stock-levels?productId=${order.productId}`}
            className="inline-flex min-h-[36px] items-center rounded-warm border border-light-outline-variant px-3 py-1.5 font-warm-label text-warm-label-sm text-light-primary transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-primary dark:hover:bg-dark-surface-container"
          >
            المخزون: {productName} — عرض مستويات المخزون
          </Link>
          <Link
            to={`/quality/ncrs?productionOrderId=${order.id}`}
            className="inline-flex min-h-[36px] items-center rounded-warm border border-light-outline-variant px-3 py-1.5 font-warm-label text-warm-label-sm text-light-primary transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-primary dark:hover:bg-dark-surface-container"
          >
            تقارير عدم المطابقة — عرض المرتبطة بهذا الأمر
          </Link>
          {distinctWorkCenterNames.map((wcName) => (
            <Link
              key={wcName}
              to={`/production/work-centers?search=${encodeURIComponent(wcName)}`}
              className="inline-flex min-h-[36px] items-center rounded-warm border border-light-outline-variant px-3 py-1.5 font-warm-label text-warm-label-sm text-light-primary transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-primary dark:hover:bg-dark-surface-container"
            >
              مركز العمل: {wcName} — عرض في مراكز العمل
            </Link>
          ))}
        </div>
      </section>

      {/* Journal entries */}
      {hasCosts && (
        <section className={cn(cardShell, 'flex flex-col gap-2 p-gutter-md')}>
          <h2 className={cn(sectionTitle, 'text-warm-title-sm')}>قيود الدفتر اليومي</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-warm border border-light-outline-variant p-3 dark:border-dark-outline-variant">
              <p className={cn(metaLabel, 'mb-1')}>إدخال المواد (WIP / المخزون)</p>
              <JournalEntryLink entryId={order.materialIssueEntryId} label="أمر إنتاج" />
            </div>
            <div className="rounded-warm border border-light-outline-variant p-3 dark:border-dark-outline-variant">
              <p className={cn(metaLabel, 'mb-1')}>إدخال الأجور (WIP / تصفية التصنيع)</p>
              <JournalEntryLink entryId={order.laborEntryId} label="تحميل أجور" />
            </div>
            <div className="rounded-warm border border-light-outline-variant p-3 dark:border-dark-outline-variant">
              <p className={cn(metaLabel, 'mb-1')}>إدخال النفقات العامة (WIP / التصنيع)</p>
              <JournalEntryLink entryId={order.overheadEntryId} label="تحميل نفقات" />
            </div>
            <div className="rounded-warm border border-light-outline-variant p-3 dark:border-dark-outline-variant">
              <p className={cn(metaLabel, 'mb-1')}>إدخال التسليم (مصنع / WIP)</p>
              <JournalEntryLink entryId={order.completionEntryId} label="تام الصنع" />
            </div>
            {order.varianceEntryId && (
              <div className="rounded-warm border border-light-outline-variant p-3 dark:border-dark-outline-variant">
                <p className={cn(metaLabel, 'mb-1')}>إدخال الانحراف (الانحرافات)</p>
                <JournalEntryLink entryId={order.varianceEntryId} label="انحراف" />
              </div>
            )}
          </div>
        </section>
      )}

      {!hasCosts && (
        <section className={cn(cardShell, 'p-gutter-md')}>
          <p className="text-center font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا توجد بيانات تكاليف متاحة. يتم حساب التكاليف عند إكمال أمر الإنتاج.
          </p>
        </section>
      )}

      <ConfirmDialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        title="موافقة على أمر الإنتاج"
        description={`الموافقة على الأمر ${order.orderNumber} — المنتج ${productName} — الكمية ${withUnit(order.quantity)}؟`}
        onConfirm={handleApprove}
        isLoading={approveMutation.isPending}
      >
        {/* A5: the facts and the consequence moved out of the non-scrolling
            header into the scrolling body. No clause was dropped. */}
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">قائمة المواد</dt>
          <dd className="min-w-0 break-words">{bomLabel}</dd>
          <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المسار</dt>
          <dd className="min-w-0 break-words">{routingLabel}</dd>
          <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
          <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بعد الموافقة ستصبح الحالة «موافق عليه» ولن يبدأ التنفيذ إلا بزر «بدء» منفصل.
          </dd>
        </dl>
      </ConfirmDialog>

      <ConfirmDialog
        open={startOpen}
        onOpenChange={setStartOpen}
        title="بدء الإنتاج"
        description={`بدء تنفيذ الأمر ${order.orderNumber} — المنتج ${productName} — الكمية ${withUnit(order.quantity)}؟`}
        onConfirm={handleStart}
        isLoading={startMutation.isPending}
      >
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">قائمة المواد</dt>
          <dd className="min-w-0 break-words">{bomLabel}</dd>
          <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المسار</dt>
          <dd className="min-w-0 break-words">{routingLabel}</dd>
          <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
          <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
            ستتغير الحالة إلى «قيد التنفيذ» وتبدأ مراحل الإنتاج.
          </dd>
        </dl>
      </ConfirmDialog>

      <ConfirmDialog
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        title="إكمال الإنتاج"
        description={`إكمال الأمر ${order.orderNumber} — المنتج ${productName}؟`}
        onConfirm={handleComplete}
        isLoading={completeMutation.isPending}
        confirmDisabled={((!(completeQty > 0) && !(Number(completeScrap) > 0)) || !completeWarehouse || !completeOverrideReady)}
      >
        <div className="mb-4 space-y-3">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المخطط</dt>
            <dd className="min-w-0 break-words">{withUnit(order.quantity)}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج حتى الآن</dt>
            <dd className="min-w-0 break-words">{withUnit(order.producedQuantity)}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المتبقي</dt>
            <dd className="min-w-0 break-words">{withUnit(remaining)}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">قائمة المواد المستخدمة</dt>
            <dd className="min-w-0 break-words">{bomLabel}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">سيُستلم إلى المخزون (المادي)</dt>
            <dd className="min-w-0 break-words">
              <bdi dir="ltr" className="tabular-nums">{withUnit(completeQty)}</bdi> إلى المستودع المختار — مخزون منتجات نهائية فعلي، وليس سعة التشغيلة.
            </dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">التشغيلية (سعة تخطيط)</dt>
            <dd className="min-w-0 break-words">
              {order.lotId ? (order.lotNumber ?? order.lotId) : 'بدون تشغيلة — صرف مستقل'} — سعة حمل ماكينة (حاوية تخطيط)، لا تُعدّ مخزوناً.
            </dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
            <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
              عند الإكمال ستُحتسب التكاليف الفعلية وتُرحّل قيود المخزون والتكلفة.
            </dd>
          </dl>
          <TextField
            label="الكمية المنتجة"
            type="number"
            step="any"
            min={0}
            // The service caps CUMULATIVE output at the order quantity, so the
            // limit on THIS completion is what is still unproduced.
            max={Math.max(0, order.quantity - (order.producedQuantity ?? 0))}
            value={completeQty}
            onChange={(e) => setCompleteQty(Number(e.target.value))}
          />
          <select
            value={completeWarehouse}
            onChange={(e) => setCompleteWarehouse(e.target.value)}
            aria-label="مستودع استلام المنتجات النهائية"
            className="flex h-10 w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-2 text-sm leading-snug ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">اختر المستودع...</option>
            {warehouseOptions.map((w) => (
              <option key={w.value} value={w.value}>{w.label}</option>
            ))}
          </select>
          <TextField
            label="الكمية الهالكة (اختياري)"
            type="number"
            step="any"
            min={0}
            max={Math.max(0, order.quantity - (order.producedQuantity ?? 0) - (order.scrappedQuantity ?? 0))}
            value={completeScrap}
            onChange={(e) => setCompleteScrap(e.target.value)}
          />
          {Number(completeScrap) > 0 && (
            <TextField
              label="سبب الهالك (مطلوب عند تسجيل الهالك)"
              value={completeScrapReason}
              onChange={(e) => setCompleteScrapReason(e.target.value)}
            />
          )}
          <OverproductionOverride
            accounted={completeAccounted}
            planned={order.quantity}
            entering={completeEntering}
            canOverride={canApprove}
            enabled={completeOverride}
            onEnabledChange={setCompleteOverride}
            reason={completeOverrideReason}
            onReasonChange={setCompleteOverrideReason}
          />
          <TextField
            label="كمية إعادة التشغيل (اختياري)"
            type="number"
            step="any"
            value={completeRework}
            onChange={(e) => setCompleteRework(e.target.value)}
          />
          {Number(completeRework) > 0 && (
            <TextField
              label="ملاحظات إعادة التشغيل"
              value={completeReworkNotes}
              onChange={(e) => setCompleteReworkNotes(e.target.value)}
            />
          )}
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إذا كان للمنتج خطة فحص نهائي نشطة، يُحتجز الناتج في الحجر الصحي حتى اعتماد الجودة، ويُنشأ فحص تلقائي لهذه الدفعة. يتطلب ذلك صلاحية الجودة.
          </p>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={shortCloseOpen}
        onOpenChange={setShortCloseOpen}
        title="إغلاق أمر الإنتاج مبكراً"
        description={`إغلاق الأمر ${order.orderNumber} مع ترك ${withUnit(remaining)} دون إنتاج.`}
        onConfirm={handleShortClose}
        isLoading={shortCloseMutation.isPending}
        confirmDisabled={!shortCloseReason.trim()}
      >
        <div className="mb-4 space-y-3">
          <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            المواد المنصرفة والمنتجات النهائية المسجلة تبقى كما هي، ويصبح الأمر «مكتمل» مع علامة إغلاق مبكر.
          </p>
          <TextField
            label="سبب الإغلاق المبكر (مطلوب)"
            value={shortCloseReason}
            onChange={(e) => setShortCloseReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={(open) => { setCancelOpen(open); if (!open) setCancelReason(''); }}
        title="إلغاء أمر الإنتاج"
        description={`إلغاء الأمر ${order.orderNumber} — المنتج ${productName}؟`}
        onConfirm={handleCancel}
        isLoading={cancelMutation.isPending}
        variant="destructive"
      >
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج حتى الآن</dt>
          <dd className="min-w-0 break-words">{withUnit(order.producedQuantity)}</dd>
          <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">تنبيه</dt>
          <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
            الإلغاء مسموح فقط لأمر لم يستهلك أي مواد. إذا كان الأمر قد أنتج أو استهلك مواد فاستخدم «إغلاق مبكر» بدلاً منه للحفاظ على المواد المنصرفة والمنتجات المسجلة.
          </dd>
        </dl>
        {/* Persisted as `cancelReason` on the order and carried into the audit entry. */}
        <TextField
          label="سبب الإلغاء (اختياري)"
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
        />
      </ConfirmDialog>

      <CreateFinishedProductsDialog
        open={finishedOpen}
        onClose={() => setFinishedOpen(false)}
        bulkOrder={order}
        bulkProduct={product}
        products={products}
        boms={activeBoms ?? []}
        warehouseOptions={warehouseOptions}
      />
    </div>
  );
}