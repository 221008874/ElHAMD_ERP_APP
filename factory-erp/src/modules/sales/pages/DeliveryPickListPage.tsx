import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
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

  const openPickLine = useCallback((line: PickLineDetail) => {
    const remaining = Math.max(0, line.line.requiredQty - (line.line.pickedQty ?? 0));
    const serialControlled = line.serials.length > 0;
    const nextSerial = line.serials.find(
      (serial) => serial.available && !(line.line.serialNumberIds ?? []).includes(serial.serialNumberId),
    );
    setPickingLine(line);
    setPickQuantity(serialControlled ? 1 : Math.max(1, remaining));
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
  }, [activePickId, pickingLine, pickQuantity, pickSerialId, pickLotId, pickBinId, pickLineMutation, toast]);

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
    <EntityPageLayout
      title="قائمة الالتقاط والتغليف"
      description={deliveryQuery.data ? `التوصيل ${deliveryQuery.data.deliveryNumber} — ${customerName(deliveryQuery.data.customerId)}` : 'تجهيز أصناف التوصيل وتأكيد التغليف'}
      isLoading={isLoading}
      actions={
        <div className="flex flex-wrap gap-2">
          {activePick && (activePick.status === 'draft' || activePick.status === 'picking') && canPick && (
            <button
              type="button"
              onClick={() => setPackOpen(true)}
              disabled={pickedQty <= 0 || packMutation.isPending}
              className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50"
            >
              تأكيد التغليف
            </button>
          )}
          {deliveryQuery.data && (deliveryQuery.data.status === 'pending' || deliveryQuery.data.status === 'shipped') && (
            <button
              type="button"
              onClick={() => setCompleteOpen(true)}
              disabled={!canOpenComplete}
              title={!canComplete ? completePermissionNotice : !pickListsReady ? 'يجب تأكيد تغليف جميع القوائم المفتوحة أولاً' : undefined}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              إتمام التوصيل
            </button>
          )}
          <Link
            to="/sales/deliveries"
            className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            العودة للتوصيلات
          </Link>
        </div>
      }
    >
      <div className="space-y-6 p-1">
        {!canComplete && (
          <p role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
            {completePermissionNotice}
          </p>
        )}
        {deliveryQuery.error instanceof Error && (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            {toUserMessage(deliveryQuery.error, { fallback: 'تعذّر تحميل بيانات التسليم. حاول مرة أخرى.' })}
          </div>
        )}
        {pickListsQuery.error instanceof Error && (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            {toUserMessage(pickListsQuery.error, { fallback: 'تعذّر تحميل قوائم التجهيز. حاول مرة أخرى.' })}
          </div>
        )}

        {deliveryQuery.data && (
          <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground">التوصيل</p>
              <p className="font-semibold">{deliveryQuery.data.deliveryNumber}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">العميل</p>
              <p className="font-medium">{customerName(deliveryQuery.data.customerId)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">المستودع</p>
              <p className="font-medium">{warehouseName(deliveryQuery.data.warehouseId)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">حالة التوصيل</p>
              <StatusBadge status={deliveryQuery.data.status} />
            </div>
          </div>
        )}

        {!pickListsQuery.isLoading && pickLists.length === 0 ? (
          <div className="rounded-lg border border-dashed bg-card p-8 text-center">
            <p className="font-medium">لا توجد قائمة التقاط مرتبطة بهذا التوصيل.</p>
            <p className="mt-1 text-sm text-muted-foreground">يمكن إكمال التوصيل القديم من زر الإتمام، بينما التوصيلات الجديدة تنشئ قائمة الالتقاط تلقائياً.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border bg-card p-4">
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(240px,0.7fr)]">
                {pickLists.length > 1 ? (
                  <SelectField
                    label="قائمة الالتقاط"
                    options={pickOptions}
                    value={activePickId}
                    onChange={(event) => setSelectedPickId(event.target.value)}
                  />
                ) : (
                  <div>
                    <p className="text-sm font-medium">رقم القائمة</p>
                    <p className="mt-1 font-semibold">{activePick?.pickNumber ?? '—'}</p>
                  </div>
                )}
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium">التقدم</span>
                    <span className="text-sm text-muted-foreground">{numberText(pickedQty)} / {numberText(requiredQty)}</span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">حالة القائمة:</span>
                {activePick && <StatusBadge status={activePick.status} />}
                {!pickListsReady && <span className="text-xs font-medium text-amber-700">توجد قائمة مفتوحة تمنع إتمام التوصيل.</span>}
              </div>
            </div>

            {pickListQuery.error instanceof Error && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                <span>{toUserMessage(pickListQuery.error, { context: 'deliveryPickList' })}</span>
                <button
                  type="button"
                  onClick={() => void pickListQuery.refetch()}
                  disabled={pickListQuery.isFetching}
                  className="rounded-md border bg-card px-3 py-1.5 text-xs font-medium hover:bg-accent disabled:opacity-50"
                >
                  {pickListQuery.isFetching ? 'جارٍ إعادة المحاولة…' : 'أعد المحاولة'}
                </button>
              </div>
            )}

            {/*
              B41 — the `min-w-[900px]` table is inside an `overflow-x-auto`
              wrapper, so the horizontal scroller (and not the PAGE) owns the
              sideways overflow. The minimum width is what makes the wrapper
              scroll at all: with only `w-full` the browser compresses eight
              columns into a 272px content area instead of overflowing.
            */}
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-[900px] text-sm">
                <thead>
                  {/* D3: `whitespace-nowrap` keeps every Arabic header on one
                      line so the header band matches the rows beneath it. */}
                  <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
                    <th className="whitespace-nowrap px-3 py-3 text-start font-medium">الصنف</th>
                    <th className="whitespace-nowrap px-3 py-3 text-end font-medium">المطلوب</th>
                    <th className="whitespace-nowrap px-3 py-3 text-end font-medium">الملتقط</th>
                    <th className="whitespace-nowrap px-3 py-3 text-end font-medium">المتبقي</th>
                    <th className="whitespace-nowrap px-3 py-3 text-start font-medium">الموقع</th>
                    <th className="whitespace-nowrap px-3 py-3 text-start font-medium">الدفعة / التسلسل</th>
                    <th className="whitespace-nowrap px-3 py-3 text-end font-medium">المتاح</th>
                    <th className="whitespace-nowrap px-3 py-3 text-start font-medium">الإجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {(pickDetail?.lines ?? []).map((line) => {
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
                      <tr key={`${line.line.productId}-${line.line.productCode}`} className="border-b last:border-0">
                        <td className="px-3 py-3">
                          <p title={line.line.productName} className="max-w-[200px] truncate font-medium">{line.line.productName}</p>
                          <p className="text-xs text-muted-foreground">{line.line.productCode}</p>
                          {unavailable.length > 0 && (
                            <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">{unavailable.join('، ')}</p>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-end font-mono"><bdi>{`${numberText(line.line.requiredQty)} ${line.line.unit}`}</bdi></td>
                        <td className="whitespace-nowrap px-3 py-3 text-end font-mono"><bdi>{`${numberText(line.line.pickedQty ?? 0)} ${line.line.unit}`}</bdi></td>
                        <td className="whitespace-nowrap px-3 py-3 text-end font-mono"><bdi>{`${numberText(remaining)} ${line.line.unit}`}</bdi></td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs">{line.line.binId ?? line.bins[0]?.binId ?? '—'}</td>
                        <td className="px-3 py-3 text-xs">
                          {lotLabel}
                          {selectedSerials && <p className="text-muted-foreground">{selectedSerials}</p>}
                        </td>
                        {/* The unknown figure must not render as "0", and must not
                            read as "unavailable" either: an em dash plus
                            "غير متحقَّق منه" names the epistemic state, matching how
                            `InventorySummaryCards` presents
                            `negativeStockCount === null`. */}
                        <td
                          className="whitespace-nowrap px-3 py-3 text-end font-mono"
                          title={onHand.title}
                        >
                          <bdi>{onHand.value}</bdi>
                          {onHand.note && (
                            <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">{onHand.note}</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() => openPickLine(line)}
                            disabled={!canRecordPick}
                            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-md px-2 text-xs font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-muted-foreground sm:min-h-0"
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
          </div>
        )}
      </div>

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
            {/* The dialog states the failure before any control it governs. Without
                this the lot/bin/serial selectors simply do not appear, which
                reads as "this product has none of them". The wording is about
                VERIFICATION, not about stock being absent. */}
            {availabilityOf(pickingLine.stockAvailable) === 'unknown' && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
                {STOCK_UNVERIFIED}. لن يتم احتساب أي كمية مرجعية من هذا السجل.
              </p>
            )}
            {unavailableReasons(pickingLine).map((reason) => (
              <p key={reason} className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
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
                label="الدفعة"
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
              <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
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
        <div className="rounded-md border p-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span>الكمية الملتقطة</span>
            <span className="font-mono">{numberText(pickedQty)} / {numberText(requiredQty)}</span>
          </div>
          {pickedQty < requiredQty && <p className="mt-2 text-xs font-medium text-amber-700">يوجد نقص {numberText(requiredQty - pickedQty)} قبل التغليف.</p>}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        title="إتمام التوصيل"
        description={deliveryQuery.data ? `سيتم خصم المخزون وإكمال التوصيل ${deliveryQuery.data.deliveryNumber}.` : ''}
        confirmLabel="إتمام التوصيل"
        variant="destructive"
        onConfirm={handleComplete}
        isLoading={completeMutation.isPending}
        confirmDisabled={!canOpenComplete}
      >
        <PostingGateAlert issues={completeGate.issues} loading={completeGate.loading} onRetry={completeGate.retryPeriodCheck} />
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
