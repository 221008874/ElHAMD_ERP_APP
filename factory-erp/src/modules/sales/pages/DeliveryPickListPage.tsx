import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  Clock,
  Lock,
  Package,
  PackageCheck,
  Truck,
} from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { PostingGateAlert } from '../../../components/forms/PostingGateAlert';
import { useToast } from '../../../components/feedback/toast/Toast';
import {
  useCompleteDelivery,
  usePackPickList,
  usePickLine,
  usePickListDetail,
  useSalesDeliveryById,
  useSalesPickListsByDelivery,
} from '../hooks/useSales';
import type { SalesService } from '../../../services/SalesService';
import type { PickList } from '../../../types/firebase/pick_lists';
import { toUserMessage } from '../../../lib/errorMessages';

type PickListDetail = Awaited<ReturnType<SalesService['getPickListDetail']>>;
type PickLineDetail = PickListDetail['lines'][number];

const pickStatusLabel: Record<PickList['status'], string> = {
  draft: 'مسودة',
  picking: 'قيد الالتقاط',
  packed: 'معبأة',
  completed: 'مكتملة',
  cancelled: 'ملغاة',
};

/** Pill tone per pick-list status. The label always accompanies the colour. */
const pickStatusPill: Record<PickList['status'], string> = {
  draft: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  picking: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  packed: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  completed: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  cancelled: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

const numberText = (value: number, maximumFractionDigits = 3) =>
  value.toLocaleString('ar-EG', { maximumFractionDigits });

/**
 * Availability is THREE states, not two, and the third one used to be silently
 * collapsed into the second:
 *
 *   verified available   → a number is shown, recording is allowed
 *   verified unavailable → a number is shown (0), recording is allowed and the
 *                          server rejects the over-pick as it always did
 *   UNKNOWN              → a read FAILED. No number is shown, recording is
 *                          blocked, and the copy says the figure could not be
 *                          VERIFIED — never that stock is unavailable.
 *
 * The distinction is the whole point: "تعذّر التحقق" (could not verify) and
 * "غير متاح" (unavailable) send the operator to opposite actions. The first
 * says retry; the second says stop picking.
 *
 * Blocking recording in the UNKNOWN state is a fail-closed UX/safety decision,
 * NOT the integrity boundary. `SalesService.pickLine` re-reads every source
 * inside its own transaction and rejects an over-pick regardless, so a pick on
 * unknown data cannot corrupt stock either way. What the block prevents is
 * worse than corruption: recording a pick whose lot/bin/serial the operator was
 * never shown, which breaks lot-expiry and serial traceability downstream.
 */
type AvailabilityState = 'verified' | 'unknown';

function availabilityOf(available: boolean): AvailabilityState {
  return available ? 'verified' : 'unknown';
}

/** On-hand cell copy. `null` means the READ FAILED, which is not the same as 0. */
function onHandPresentation(line: PickLineDetail): {
  value: string;
  note?: string;
  title?: string;
} {
  if (availabilityOf(line.stockAvailable) === 'unknown') {
    return {
      value: '—',
      // "غير متاح" was the original wording and it is WRONG here: it asserts the
      // warehouse has none of this product, when in fact the number is simply
      // missing. "غير متحقَّق منه" states the actual epistemic state.
      note: 'غير متحقَّق منه',
      title: STOCK_UNVERIFIED,
    };
  }
  // Verified, including a verified zero.
  return { value: numberText(line.onHand ?? 0) };
}

/**
 * Copy for a line whose on-hand read FAILED. Previously the service coerced the
 * failure to 0, so this cell printed "0" and the lot/bin/serial pickers were
 * hidden as if the warehouse had nothing to pick — an operator would stop
 * picking on the strength of a transient Firestore error. The cell now says the
 * figure is unknown and points at the retry.
 */
const STOCK_UNVERIFIED = 'تعذّر التحقق من رصيد المخزون — أعد المحاولة';

/**
 * Which enrichment reads failed on at least one line. Used to render the
 * pickers' own "unavailable" notes rather than silently omitting them: an
 * absent lot picker reads as "this product has no lots", which is exactly the
 * confident-wrong answer this fix exists to remove.
 */
function unavailableReasons(line: PickLineDetail): string[] {
  const reasons: string[] = [];
  if (!line.lotsAvailable) reasons.push('تعذّر التحقق من دفعات المنتج');
  if (!line.binsAvailable) reasons.push('تعذّر التحقق من مواقع التخزين');
  if (!line.serialsAvailable) reasons.push('تعذّر التحقق من الأرقام التسلسلية');
  return reasons;
}

function deliveryPickListsReady(pickLists: PickList[]): boolean {
  return pickLists.every((pick) => pick.status !== 'draft' && pick.status !== 'picking');
}

/** Shared class strings for the warm surface. */
const CARD = 'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';
const PRIMARY_BTN = 'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const SECONDARY_BTN = 'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';

export default function DeliveryPickListPage() {
  const { deliveryId } = useParams<{ deliveryId: string }>();
  const navigate = useNavigate();
  const { hasPermission } = useAuthStore();
  const { toast } = useToast();
  const { customerName, warehouseName } = useReferenceData();
  const canPick = hasPermission('inventory:write');
  const canComplete = hasPermission('sales:write')
    && hasPermission('inventory:write')
    && hasPermission('accounting:write')
    && hasPermission('accounting:post');
  const completePermissionNotice = 'إتمام التوصيل يتطلب صلاحيات المبيعات والمخزون والمحاسبة والترحيل.';

  const deliveryQuery = useSalesDeliveryById(deliveryId);
  const pickListsQuery = useSalesPickListsByDelivery(deliveryId);
  const pickLists = pickListsQuery.data ?? [];
  const [selectedPickId, setSelectedPickId] = useState('');
  const activePickId = pickLists.find((pick) => pick.id === selectedPickId)?.id ?? pickLists[0]?.id ?? '';
  const pickListQuery = usePickListDetail(activePickId);
  const pickDetail = pickListQuery.data;
  const activePick = pickLists.find((pick) => pick.id === activePickId);

  const pickLineMutation = usePickLine();
  const packMutation = usePackPickList();
  const completeMutation = useCompleteDelivery();

  const [pickingLine, setPickingLine] = useState<PickLineDetail | null>(null);
  // The INDEX of the line being picked: a pick list can carry the same product
  // on several lines, so the pick must name the exact line it was recorded on.
  const [pickingLineIndex, setPickingLineIndex] = useState(-1);
  const [pickQuantity, setPickQuantity] = useState(1);
  const [pickBinId, setPickBinId] = useState('');
  const [pickLotId, setPickLotId] = useState('');
  const [pickSerialId, setPickSerialId] = useState('');
  const [packOpen, setPackOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const today = useMemo(() => new Date(), []);
  const completeGate = usePostingGate('salesDelivery', { entryDate: today });

  const requiredQty = useMemo(
    () => (activePick?.lines ?? []).reduce((sum, line) => sum + line.requiredQty, 0),
    [activePick],
  );
  const pickedQty = useMemo(
    () => (activePick?.lines ?? []).reduce((sum, line) => sum + (line.pickedQty ?? 0), 0),
    [activePick],
  );
  const progress = requiredQty > 0 ? Math.min(100, Math.round((pickedQty / requiredQty) * 100)) : 0;
  const pickListsReady = deliveryPickListsReady(pickLists);
  const canOpenComplete = !!deliveryQuery.data
    && (deliveryQuery.data.status === 'pending' || deliveryQuery.data.status === 'shipped')
    && canComplete
    && pickListsReady
    && !completeGate.loading
    && !completeGate.blocked;
  const isLoading = deliveryQuery.isLoading
    || pickListsQuery.isLoading
    || (!!activePickId && pickListQuery.isLoading);

  /**
   * Posting-gate checklist, derived from real state only (never invented):
   * whether anything was picked, whether every open list is packed, and
   * whether the posting gate itself passes.
   */
  const postingGateChecks = [
    // A delivery with no pick list (legacy) has nothing to pick; requiring a
    // pick there contradicted the enabled confirm button.
    { label: 'تسجيل كميات الالتقاط من المستودع', ok: pickedQty > 0 || pickLists.length === 0 },
    { label: 'تأكيد التغليف ومراجعة العجز', ok: pickListsReady },
    { label: 'جاهزية الترحيل المخزني والمحاسبي', ok: !completeGate.loading && !completeGate.blocked },
  ];
  const postingGateReady = postingGateChecks.every((check) => check.ok);

  const openPickLine = useCallback((line: PickLineDetail, lineIndex: number) => {
    const remaining = Math.max(0, line.line.requiredQty - (line.line.pickedQty ?? 0));
    const serialControlled = line.serials.length > 0;
    const nextSerial = line.serials.find(
      (serial) => serial.available && !(line.line.serialNumberIds ?? []).includes(serial.serialNumberId),
    );
    setPickingLine(line);
    setPickingLineIndex(lineIndex);
    // Seed the ACTUAL remaining quantity: `Math.max(1, remaining)` seeded 1 for
    // a fractional remainder below one (e.g. 0.4 kg), which the handler then
    // rejected - the dialog opened with an invalid value.
    setPickQuantity(serialControlled ? 1 : remaining);
    setPickBinId(line.line.binId ?? line.bins[0]?.binId ?? '');
    setPickLotId(line.line.lotId ?? line.fefoLots[0]?.lotId ?? '');
    setPickSerialId(nextSerial?.serialNumberId ?? '');
  }, []);

  const handlePickLine = useCallback(async () => {
    if (!activePickId || !pickingLine) return;
    const remaining = Math.max(0, pickingLine.line.requiredQty - (pickingLine.line.pickedQty ?? 0));
    if (pickQuantity <= 0 || pickQuantity > remaining) {
      toast({ type: 'error', title: 'كمية غير صالحة', description: `أدخل كمية بين 1 و${numberText(remaining)}.` });
      return;
    }
    // Fail-closed UX decision, NOT the integrity boundary: `pickLine`
    // re-validates inside its own transaction and rejects an over-pick
    // regardless of what this page believed. What the block adds is that a pick
    // is never recorded against a lot/bin/serial the operator was not shown.
    //
    // Only the UNKNOWN state is blocked here. A VERIFIED zero is a real,
    // trustworthy answer and is passed through to the server exactly as before —
    // conflating it with "could not check" would make a genuine stock-out look
    // like an outage and would block picking lines that are legitimately empty.
    if (availabilityOf(pickingLine.stockAvailable) === 'unknown') {
      toast({ type: 'error', title: 'تعذّر التحقق من رصيد المخزون', description: STOCK_UNVERIFIED });
      return;
    }
    if (
      availabilityOf(pickingLine.lotsAvailable) === 'unknown' ||
      availabilityOf(pickingLine.serialsAvailable) === 'unknown' ||
      availabilityOf(pickingLine.binsAvailable) === 'unknown'
    ) {
      toast({ type: 'error', title: 'تعذّر التحقق من بيانات الالتقاط', description: 'أعد المحاولة قبل تسجيل الالتقاط.' });
      return;
    }
    if (pickingLine.serials.length > 0 && !pickSerialId) {
      toast({ type: 'error', title: 'اختيار مطلوب', description: 'اختر رقماً تسلسلياً متاحاً للمنتج.' });
      return;
    }
    if (pickingLine.fefoLots.length > 0 && !pickLotId) {
      toast({ type: 'error', title: 'اختيار مطلوب', description: 'اختر دفعة متاحة للمنتج.' });
      return;
    }
    try {
      await pickLineMutation.mutateAsync({
        pickId: activePickId,
        productId: pickingLine.line.productId,
        quantity: pickQuantity,
        options: {
          lineIndex: pickingLineIndex >= 0 ? pickingLineIndex : undefined,
          binId: pickBinId || undefined,
          lotId: pickLotId || undefined,
          serialNumberId: pickSerialId || undefined,
        },
      });
      toast({ type: 'success', title: 'تم تسجيل الالتقاط', description: `${pickingLine.line.productName} — ${numberText(pickQuantity)} ${pickingLine.line.unit}` });
      setPickingLine(null);
    } catch (error) {
      toast({ type: 'error', title: 'تعذر تسجيل الالتقاط', description: toUserMessage(error, { fallback: 'فشل تسجيل الالتقاط.' }) });
    }
  }, [activePickId, pickingLine, pickingLineIndex, pickQuantity, pickSerialId, pickLotId, pickBinId, pickLineMutation, toast]);

  const handlePack = useCallback(async () => {
    if (!activePickId) return;
    try {
      await packMutation.mutateAsync(activePickId);
      toast({ type: 'success', title: 'تم تأكيد التغليف', description: `قائمة الالتقاط ${activePick?.pickNumber ?? ''} أصبحت معبأة.` });
      setPackOpen(false);
    } catch (error) {
      toast({ type: 'error', title: 'تعذر تأكيد التغليف', description: toUserMessage(error, { fallback: 'فشل تأكيد التغليف.' }) });
    }
  }, [activePickId, activePick, packMutation, toast]);

  const handleComplete = useCallback(async () => {
    if (!deliveryQuery.data) return;
    try {
      await completeMutation.mutateAsync(deliveryQuery.data.id);
      toast({ type: 'success', title: 'تم إتمام التوصيل', description: `تم خصم المخزون للتوصيل ${deliveryQuery.data.deliveryNumber}.` });
      navigate(`/sales/deliveries?search=${encodeURIComponent(deliveryQuery.data.deliveryNumber)}`);
    } catch (error) {
      toast({ type: 'error', title: 'تعذر إتمام التوصيل', description: toUserMessage(error, { fallback: 'فشل إتمام التوصيل.' }) });
    }
  }, [deliveryQuery.data, completeMutation, toast, navigate]);

  const pickOptions = pickLists.map((pick) => ({
    value: pick.id,
    label: pick.pickNumber,
    secondary: `${pickStatusLabel[pick.status]} • ${pick.lines.length} سطر`,
    keywords: [pick.pickNumber, pickStatusLabel[pick.status]],
  }));

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Delivery facts header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
              قائمة الالتقاط والتغليف
            </h1>
            {activePick && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-warm-label text-warm-label-sm ${pickStatusPill[activePick.status]}`}
              >
                <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                {pickStatusLabel[activePick.status]}
              </span>
            )}
          </div>
          {deliveryQuery.data ? (
            <div className="flex flex-wrap items-center gap-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span>
                التوصيلة:{' '}
                <strong className="font-warm-mono text-light-on-surface dark:text-dark-on-surface" dir="ltr">
                  {deliveryQuery.data.deliveryNumber}
                </strong>
              </span>
              <span>
                العميل:{' '}
                <strong className="text-light-on-surface dark:text-dark-on-surface">
                  {customerName(deliveryQuery.data.customerId)}
                </strong>
              </span>
              <span>
                المستودع:{' '}
                <strong className="text-light-on-surface dark:text-dark-on-surface">
                  {warehouseName(deliveryQuery.data.warehouseId)}
                </strong>
              </span>
            </div>
          ) : (
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              تجهيز أصناف التوصيل وتأكيد التغليف
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          {activePick && (activePick.status === 'draft' || activePick.status === 'picking') && canPick && (
            <button
              type="button"
              onClick={() => setPackOpen(true)}
              disabled={pickedQty <= 0 || packMutation.isPending}
              className={SECONDARY_BTN}
            >
              <PackageCheck className="h-5 w-5" aria-hidden="true" />
              تأكيد التغليف
            </button>
          )}
          {deliveryQuery.data && (deliveryQuery.data.status === 'pending' || deliveryQuery.data.status === 'shipped') && (
            <button
              type="button"
              onClick={() => setCompleteOpen(true)}
              disabled={!canOpenComplete}
              title={!canComplete ? completePermissionNotice : !pickListsReady ? 'يجب تأكيد تغليف جميع القوائم المفتوحة أولاً' : undefined}
              className={PRIMARY_BTN}
            >
              <Truck className="h-5 w-5" aria-hidden="true" />
              إتمام التوصيل
            </button>
          )}
          <Link to="/sales/deliveries" className={SECONDARY_BTN}>
            <ArrowRight className="h-5 w-5" aria-hidden="true" />
            العودة للتوصيلات
          </Link>
        </div>
      </header>

      {/* Permission banner when completion is unavailable */}
      {!canComplete && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container p-gutter-md text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
        >
          <Lock className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="font-warm-label text-warm-label-md">{completePermissionNotice}</span>
        </div>
      )}

      {/* Load failures */}
      {deliveryQuery.error instanceof Error && (
        <div
          role="alert"
          className="flex items-start gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-gutter-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container/30 dark:text-dark-on-error-container"
        >
          <CircleAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="font-warm-body text-warm-body-sm">
            {toUserMessage(deliveryQuery.error, { fallback: 'تعذّر تحميل بيانات التسليم. حاول مرة أخرى.' })}
          </span>
        </div>
      )}
      {pickListsQuery.error instanceof Error && (
        <div
          role="alert"
          className="flex items-start gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-gutter-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container/30 dark:text-dark-on-error-container"
        >
          <CircleAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="font-warm-body text-warm-body-sm">
            {toUserMessage(pickListsQuery.error, { fallback: 'تعذّر تحميل قوائم التجهيز. حاول مرة أخرى.' })}
          </span>
        </div>
      )}

      {isLoading ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل قائمة الالتقاط"
          className={`${CARD} p-gutter-lg`}
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </section>
      ) : pickLists.length === 0 ? (
        <div className={`${CARD} flex flex-col items-center justify-center gap-gutter-sm border-dashed p-8 text-center`}>
          <Package className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
          <p className="font-warm-headline text-warm-title-lg">لا توجد قائمة التقاط مرتبطة بهذا التوصيل.</p>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            يمكن إكمال التوصيل القديم من زر الإتمام، بينما التوصيلات الجديدة تنشئ قائمة الالتقاط تلقائياً.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-gutter-lg">
          {/* Pick-list selector & progress bar */}
          <section className={`${CARD} flex flex-wrap items-center justify-between gap-gutter-md p-gutter-md`}>
            <div className="flex min-w-0 flex-1 items-center gap-gutter-sm">
              {pickLists.length > 1 ? (
                <SelectField
                  label="قائمة الالتقاط"
                  options={pickOptions}
                  value={activePickId}
                  onChange={(event) => setSelectedPickId(event.target.value)}
                  className="w-full sm:w-[280px]"
                />
              ) : (
                <div className="flex min-w-0 flex-col">
                  <span className="font-warm-label text-warm-label-md whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    قائمة الالتقاط:
                  </span>
                  <span className="truncate font-warm-mono text-warm-mono-md text-light-on-surface dark:text-dark-on-surface" dir="ltr">
                    {activePick?.pickNumber ?? '—'}
                  </span>
                </div>
              )}
            </div>

            <div className="flex w-full max-w-md min-w-[260px] flex-1 flex-col gap-1">
              <div className="flex items-center justify-between font-warm-label text-warm-label-sm">
                <span>نسبة إنجاز الالتقاط</span>
                <bdi className="font-warm-mono tabular-nums text-light-on-surface dark:text-dark-on-surface" dir="ltr">
                  {`${numberText(pickedQty)} / ${numberText(requiredQty)} (${numberText(progress)}%)`}
                </bdi>
              </div>
              <div
                role="progressbar"
                aria-label="نسبة إنجاز الالتقاط"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
                className="h-2.5 w-full overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high"
              >
                <div
                  className="h-full rounded-full bg-light-secondary transition-all duration-300 dark:bg-dark-secondary"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>

            {!pickListsReady && (
              <p className="flex items-center gap-gutter-xs font-warm-label text-warm-label-sm text-light-warning dark:text-dark-warning">
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                توجد قائمة مفتوحة تمنع إتمام التوصيل.
              </p>
            )}
          </section>

          {pickListQuery.error instanceof Error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-gutter-md font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container/30 dark:text-dark-on-error-container"
            >
              <span>{toUserMessage(pickListQuery.error, { context: 'deliveryPickList' })}</span>
              <button
                type="button"
                onClick={() => void pickListQuery.refetch()}
                disabled={pickListQuery.isFetching}
                className="inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-error/50 px-gutter-md font-warm-label text-warm-label-sm transition-colors hover:bg-light-error-container/50 disabled:opacity-50 dark:border-dark-error/50 dark:hover:bg-dark-error-container/50"
              >
                {pickListQuery.isFetching ? 'جارٍ إعادة المحاولة…' : 'أعد المحاولة'}
              </button>
            </div>
          )}

          {/* Picking table */}
          <section className={`${CARD} overflow-hidden`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-start">
                <caption className="sr-only">أصناف قائمة الالتقاط</caption>
                <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  <tr>
                    {['الصنف', 'المطلوب', 'الملتقط', 'المتبقي', 'الموقع', 'الدفعة / التسلسل', 'المتاح', 'الإجراء'].map((label) => (
                      <th
                        key={label}
                        scope="col"
                        className="whitespace-nowrap px-4 py-3 text-start font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant/60 dark:divide-dark-outline-variant/60">
                  {(pickDetail?.lines ?? []).map((line, lineIndex) => {
                    const remaining = Math.max(0, line.line.requiredQty - (line.line.pickedQty ?? 0));
                    const lotLabel = line.selectedLots
                      .map((lot) => `${lot.lotNumber}: ${numberText(lot.quantity)}`)
                      .join('، ') || '—';
                    const selectedSerials = (line.line.serialNumberIds ?? [])
                      .map((id) => line.serials.find((serial) => serial.serialNumberId === id)?.serialNumber)
                      .filter((serial): serial is string => !!serial)
                      .join('، ');
                    const unavailable = unavailableReasons(line);
                    const onHand = onHandPresentation(line);
                    const canRecordPick = canPick
                      && (activePick?.status === 'draft' || activePick?.status === 'picking')
                      && remaining > 0;
                    return (
                      <tr
                        key={`${line.line.productId}-${line.line.productCode}-${lineIndex}`}
                        className="transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                      >
                        <td className="px-4 py-3">
                          <p title={line.line.productName} className="max-w-[200px] truncate font-warm-body text-warm-body-sm font-semibold">
                            {line.line.productName}
                          </p>
                          <p className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">
                            {line.line.productCode}
                          </p>
                          {unavailable.length > 0 && (
                            <p className="mt-1 font-warm-label text-warm-label-sm text-light-warning dark:text-dark-warning">
                              {unavailable.join('، ')}
                            </p>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-start font-warm-mono text-warm-mono-sm tabular-nums">
                          <bdi>{`${numberText(line.line.requiredQty)} ${line.line.unit}`}</bdi>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-start font-warm-mono text-warm-mono-sm tabular-nums text-light-secondary dark:text-dark-secondary">
                          <bdi>{`${numberText(line.line.pickedQty ?? 0)} ${line.line.unit}`}</bdi>
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-start font-warm-mono text-warm-mono-sm tabular-nums ${remaining > 0 ? 'text-light-warning dark:text-dark-warning' : 'text-light-success dark:text-dark-success'}`}
                        >
                          <bdi>{`${numberText(remaining)} ${line.line.unit}`}</bdi>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-warm-mono text-warm-mono-sm" dir="ltr">
                          {line.line.binId ?? line.bins[0]?.binId ?? '—'}
                        </td>
                        <td className="px-4 py-3 font-warm-mono text-warm-mono-sm">
                          {lotLabel}
                          {selectedSerials && (
                            <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">{selectedSerials}</p>
                          )}
                        </td>
                        {/* The unknown figure must not render as "0", and must not
                            read as "unavailable" either: an em dash plus
                            "غير متحقَّق منه" names the epistemic state, matching how
                            `InventorySummaryCards` presents
                            `negativeStockCount === null`. */}
                        <td className="whitespace-nowrap px-4 py-3 text-start font-warm-mono text-warm-mono-sm tabular-nums" title={onHand.title}>
                          <bdi>{onHand.value}</bdi>
                          {onHand.note && (
                            <span className="block font-warm-label text-warm-label-sm text-light-warning dark:text-dark-warning">
                              {onHand.note}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => openPickLine(line, lineIndex)}
                            disabled={!canRecordPick}
                            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm bg-light-primary px-gutter-md font-warm-label text-warm-label-sm text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:bg-light-surface-container-high disabled:text-light-on-surface-variant dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary dark:disabled:bg-dark-surface-container-high dark:disabled:text-dark-on-surface-variant"
                          >
                            تسجيل الالتقاط
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      <FormDialog
        open={!!pickingLine}
        onOpenChange={(open) => { if (!open) setPickingLine(null); }}
        title="تسجيل الالتقاط"
        description={pickingLine ? `${pickingLine.line.productName} (${pickingLine.line.productCode})` : ''}
        onSave={handlePickLine}
        saveLabel="حفظ الالتقاط"
        isLoading={pickLineMutation.isPending}
        size="lg"
      >
        {pickingLine && (
          <>
            <div className="rounded-warm border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{pickingLine.line.productName}</strong>
                <span className="font-mono text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">{pickingLine.line.productCode}</span>
              </div>
              <p className="mt-1 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                المتبقي:{' '}
                <bdi className="font-mono font-semibold">
                  {numberText(Math.max(0, pickingLine.line.requiredQty - (pickingLine.line.pickedQty ?? 0)))}
                </bdi>{' '}
                {pickingLine.line.unit}
              </p>
            </div>
            {/* The dialog states the failure before any control it governs. Without
                this the lot/bin/serial selectors simply do not appear, which
                reads as "this product has none of them". The wording is about
                VERIFICATION, not about stock being absent. */}
            {availabilityOf(pickingLine.stockAvailable) === 'unknown' && (
              <p className="rounded-warm border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
                {STOCK_UNVERIFIED}. لن يتم احتساب أي كمية مرجعية من هذا السجل.
              </p>
            )}
            {unavailableReasons(pickingLine).map((reason) => (
              <p key={reason} className="rounded-warm border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
                {reason} — أعد المحاولة قبل تسجيل الالتقاط.
              </p>
            ))}
            <TextField
              label={`الكمية المختارة (${pickingLine.line.unit})`}
              type="number"
              min={1}
              max={Math.max(0, pickingLine.line.requiredQty - (pickingLine.line.pickedQty ?? 0))}
              step="any"
              value={pickQuantity}
              onChange={(event) => setPickQuantity(Number(event.target.value))}
              disabled={pickingLine.serials.length > 0}
            />
            {pickingLine.binsAvailable && pickingLine.bins.length > 0 && (
              <SelectField
                label="موقع التخزين"
                options={pickingLine.bins.map((bin) => ({
                  value: bin.binId,
                  label: bin.binId,
                  secondary: `المتاح: ${numberText(bin.quantity)}`,
                  keywords: [bin.binId, String(bin.quantity)],
                }))}
                value={pickBinId}
                onChange={(event) => setPickBinId(event.target.value)}
                placeholder="اختر الموقع"
              />
            )}
            {pickingLine.fefoLots.length > 0 && (
              <SelectField
                label="الدفعة (مرتبة حسب الأقرب انتهاءً — FEFO)"
                options={pickingLine.fefoLots.map((lot) => ({
                  value: lot.lotId,
                  label: lot.lotNumber,
                  secondary: `المتاح: ${numberText(lot.available)}${lot.expiry ? ` • ينتهي: ${lot.expiry.toLocaleDateString('ar-EG')}` : ''}`,
                  keywords: [lot.lotNumber, lot.expiry?.toLocaleDateString('ar-EG') ?? ''],
                }))}
                value={pickLotId}
                onChange={(event) => setPickLotId(event.target.value)}
                placeholder="اختر الدفعة"
              />
            )}
            {pickingLine.serials.length > 0 && (
              <SelectField
                label="الرقم التسلسلي"
                options={pickingLine.serials
                  .filter((serial) => serial.available && !(pickingLine.line.serialNumberIds ?? []).includes(serial.serialNumberId))
                  .map((serial) => ({ value: serial.serialNumberId, label: serial.serialNumber }))}
                value={pickSerialId}
                onChange={(event) => setPickSerialId(event.target.value)}
                placeholder="اختر الرقم التسلسلي"
              />
            )}
            {pickingLine.serials.length > 0 && pickingLine.serials.every((serial) => !serial.available || (pickingLine.line.serialNumberIds ?? []).includes(serial.serialNumberId)) && (
              <p className="rounded-warm border border-destructive/30 bg-light-error-container dark:bg-dark-error-container p-3 text-sm text-light-error dark:text-dark-error">
                لا توجد أرقام تسلسلية متاحة لهذا الصنف. راجع المخزون قبل إتمام الالتقاط.
              </p>
            )}
          </>
        )}
      </FormDialog>

      <ConfirmDialog
        open={packOpen}
        onOpenChange={setPackOpen}
        title="تأكيد التغليف"
        description={activePick ? `تأكيد تغليف القائمة ${activePick.pickNumber}. يمكن حزم التوريد الناقص مع تسجيله في سجل التدقيق.` : ''}
        confirmLabel="تأكيد التغليف"
        onConfirm={handlePack}
        isLoading={packMutation.isPending}
        confirmDisabled={pickedQty <= 0}
      >
        <div className="rounded-warm border p-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span>الكمية الملتقطة</span>
            <bdi className="font-mono">{numberText(pickedQty)} / {numberText(requiredQty)}</bdi>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3">
            <span>حالة القائمة</span>
            {activePick && <StatusBadge status={activePick.status} />}
          </div>
          {pickedQty < requiredQty && (
            <p className="mt-2 flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
              <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              يوجد نقص {numberText(requiredQty - pickedQty)} قبل التغليف.
            </p>
          )}
          {pickedQty >= requiredQty && (
            <p className="mt-2 flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              تم التقاط جميع الكميات المطلوبة بالكامل وجاهزة للتغليف.
            </p>
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        title="إتمام التوصيل"
        description={deliveryQuery.data ? `سيتم خصم المخزون وإكمال التوصيل ${deliveryQuery.data.deliveryNumber}.` : ''}
        confirmLabel="إتمام وترحيل التوصيل"
        variant="destructive"
        onConfirm={handleComplete}
        isLoading={completeMutation.isPending}
        confirmDisabled={!canOpenComplete || !postingGateReady}
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            التحقق من شروط بوابة الترحيل قبل خصم المخزون وإصدار سند التسليم:
          </p>
          <ul className="flex flex-col gap-2">
            {postingGateChecks.map((check) => (
              <li
                key={check.label}
                className={`flex items-center justify-between gap-3 rounded-warm border p-3 text-sm ${
                  check.ok
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-amber-500/40 bg-amber-500/10'
                }`}
              >
                <span>{check.label}</span>
                {check.ok ? (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="مستوفى" />
                ) : (
                  <Clock className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-label="قيد الانتظار" />
                )}
              </li>
            ))}
          </ul>
          <PostingGateAlert issues={completeGate.issues} loading={completeGate.loading} onRetry={completeGate.retryPeriodCheck} />
          {postingGateReady ? (
            <p className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              جميع شروط بوابة الترحيل مستوفاة.
            </p>
          ) : (
            <p className="flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
              <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              لا يمكن الإتمام قبل استيفاء جميع الشروط.
            </p>
          )}
        </div>
      </ConfirmDialog>
    </div>
  );
}
