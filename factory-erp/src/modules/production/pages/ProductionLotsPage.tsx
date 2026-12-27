import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Layers, Plus, RefreshCw, Search, TriangleAlert, X } from 'lucide-react';
import { useLotList, useOrdersByLot, useCreateLot, useStartLot, useCompleteLot, useCancelLot, useUpdateLotWeights } from '../hooks/useProduction';
import { toUserMessage } from '../../../lib/errorMessages';
import { TextField, TextAreaField } from '../../../components/forms';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { cn } from '../../../lib/utils';
import type { ProductionLot, LotComponentLine } from '../../../types/firebase/production_lots';
import { lotWeightVariance, summarizeLotWeightVariance } from '../../../types/firebase/production_lots';
import { lotConsumedQuantities } from '../../../lib/lotConsumption';
import { productUnitKey } from '../../../services/UomService';

/* ── Warm surface tones (mirrors the production module's other warm pages) ── */
const LOT_STATUS_TONES: Record<ProductionLot['status'], string> = {
  planned: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  in_progress: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  completed: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  cancelled: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

const LOT_STATUS_LABELS: Record<ProductionLot['status'], string> = {
  planned: 'مخطط',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتملة',
  cancelled: 'ملغاة',
};

/** Order statuses that still keep a lot open (mirrors `ProductionLotService`). */
const OPEN_ORDER_STATUSES = new Set(['pending', 'approved', 'processing', 'partially_completed']);

/* ── Warm control classes ─────────────────────────────────────────────────── */
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const headerButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';
const toolbarControl =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-gutter-md font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-60 dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';
const toolbarLabel = 'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
/** Colour overrides for the shared form controls (their own behaviour stays). */
const warmField =
  'border-light-outline-variant bg-light-surface text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary';
const iconButton =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';
const modalPanel =
  'relative z-50 flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface';
const modalHeader =
  'flex shrink-0 items-start justify-between gap-gutter-md border-b border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container';
const modalFooter =
  'flex shrink-0 flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant';
const sectionCard =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest';
const subTableHead =
  'border-b border-light-outline-variant bg-light-surface-container font-warm-label text-warm-label-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';

/** Four-decimal rounding, the same precision the lot service stores. */
const round4 = (value: number) => Math.round(value * 1e4) / 1e4;
const round1 = (value: number) => Math.round(value * 10) / 10;

/** A read that never resolves must not spin forever (shared DataTable contract). */
const LOADING_TIMEOUT_MS = 15_000;

function LotComponentLines({ lines, title }: { lines: LotComponentLine[]; title: string }) {
  if (!lines || lines.length === 0) {
    return <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{title}: —</p>;
  }
  return (
    <div>
      <p className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{title}:</p>
      <ul className="mt-0.5 flex flex-col gap-0.5 font-warm-body text-warm-body-sm">
        {lines.map((line) => (
          <li key={productUnitKey(line.productId, line.unit ?? '')} className="flex items-center justify-between gap-gutter-sm">
            <span className="min-w-0 truncate">{line.productName || line.productId}</span>
            <bdi dir="ltr" className="shrink-0 font-warm-mono tabular-nums">
              {round4(line.quantity)} {line.unit}
            </bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface CreateLotDialogProps {
  open: boolean;
  onClose: () => void;
}

function CreateLotDialog({ open, onClose }: CreateLotDialogProps) {
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [error, setError] = useState('');
  const createLot = useCreateLot();

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div className="fixed inset-0 bg-light-scrim/50 dark:bg-dark-scrim/60" aria-hidden="true" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="lot-create-title" className={cn(modalPanel, 'max-w-md')}>
        <header className={modalHeader}>
          <h2 id="lot-create-title" className="min-w-0 truncate font-warm-headline text-warm-title-lg">تشغيلة إنتاج جديدة</h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className={iconButton}>
            <X className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        </header>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            try {
              await createLot.mutateAsync({
                name,
                notes: notes || undefined,
                weightKg: weightKg.trim() ? Number(weightKg) : undefined,
              });
              setName('');
              setNotes('');
              setWeightKg('');
              onClose();
            } catch (err) {
              setError(toUserMessage(err, { fallback: 'تعذر إنشاء التشغيلة' }));
            }
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col gap-gutter-md overflow-y-auto px-gutter-lg py-gutter-lg">
            <TextField
              label="اسم التشغيلة"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className={warmField}
            />
            <TextField
              label="وزن التشغيلة (كغ) — اختياري"
              type="number"
              min={0}
              step="any"
              value={weightKg}
              onChange={(e) => setWeightKg(e.target.value)}
              className={warmField}
              hint="أداة الوزن للحمولة، مثل 300. تُستخدم للتحقق من أن الأوامر اللاحقة لا تتجاوز الوزن المتاح."
            />
            <TextAreaField
              label="ملاحظات (ماكينة، وردية، مرجع)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={warmField}
            />
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              تُنشأ التشغيلة كقشرة تخطيط. أضف أوامر الإنتاج (أحجام التعبئة) منها، ثم ابدأ التشغيلة لتسجيل الأوزان المُدخلة فعلياً في الماكينة.
            </p>
            {error && (
              <p role="alert" className="rounded-warm-md bg-light-error-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
                {error}
              </p>
            )}
          </div>
          <footer className={modalFooter}>
            <button type="button" onClick={onClose} className={headerButton}>إلغاء</button>
            <button
              type="submit"
              disabled={createLot.isPending || !name.trim()}
              title={createLot.isPending ? 'جاري حفظ التشغيلة...' : !name.trim() ? 'اسم التشغيلة مطلوب' : 'حفظ'}
              className={cn(headerPrimary, 'disabled:cursor-not-allowed disabled:opacity-50')}
            >
              {createLot.isPending ? 'جاري الحفظ...' : 'حفظ'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

interface LotDetailDialogProps {
  lot: ProductionLot;
  onClose: () => void;
  /** Gates the lifecycle actions: a reader has no business starting or closing a lot. */
  canWrite: boolean;
}

function LotDetailDialog({ lot, onClose, canWrite }: LotDetailDialogProps) {
  const { data: orders, isLoading } = useOrdersByLot(lot.id);
  const startLot = useStartLot();
  const completeLot = useCompleteLot();
  const cancelLot = useCancelLot();
  const updateWeights = useUpdateLotWeights();
  const [cancelReason, setCancelReason] = useState('');
  const [error, setError] = useState('');
  // Separate recipe units must not overwrite each other's weight drafts.
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [correcting, setCorrecting] = useState(false);
  const [correctReason, setCorrectReason] = useState('');
  const [confirmAction, setConfirmAction] = useState<'start' | 'complete' | 'cancel' | null>(null);
  // A saved correction is shown immediately: `lot` is a snapshot held by the
  // parent list, so it would not reflect the write until the dialog reopened.
  const [savedIssued, setSavedIssued] = useState<LotComponentLine[] | null>(null);

  const planned = lot.plannedQuantities ?? [];
  const issued = savedIssued ?? lot.issuedQuantities ?? [];
  const memberList = orders ?? [];

  // Mass balance: what the member completions actually consumed (derived from
  // each order's frozen BOM snapshot; the lot itself never moves stock).
  const consumption = lotConsumedQuantities(memberList);

  // Union comparison (planned-only, issued-only and consumed-only rows
  // included), shared with the list badge so both report the same thing.
  const weightRows = lotWeightVariance(planned, issued, consumption.lines);
  const variance = summarizeLotWeightVariance(weightRows);
  const differingComponents = variance.overIssued + variance.underIssued;

  const editable = canWrite && (lot.status === 'planned' || (lot.status === 'in_progress' && correcting));

  const draftValue = (row: (typeof weightRows)[number]): string =>
    draft[productUnitKey(row.productId, row.unit ?? '')]
    ?? String(round4(correcting ? (row.issued ?? row.planned ?? 0) : (row.planned ?? row.issued ?? 0)));

  /** Validated component lines from the editor; blank cells are skipped. */
  const draftLines = (): LotComponentLine[] => {
    const lines: LotComponentLine[] = [];
    for (const row of weightRows) {
      const raw = draftValue(row).trim();
      if (!raw) continue;
      const quantity = Number(raw);
      if (!Number.isFinite(quantity) || quantity < 0) {
        throw new Error(`الوزن المصروف لـ ${row.productName} يجب أن يكون رقماً غير سالب`);
      }
      lines.push({ productId: row.productId, productName: row.productName, unit: row.unit, quantity });
    }
    if (lines.length === 0) throw new Error('أدخل وزناً واحداً على الأقل');
    return lines;
  };

  const requestStart = () => {
    setError('');
    try {
      draftLines();
      setConfirmAction('start');
    } catch (e) {
      setError(toUserMessage(e, { fallback: 'تحقق من الأوزان المصروفة' }));
    }
  };

  const recordStart = async () => {
    setError('');
    try {
      await startLot.mutateAsync({ id: lot.id, issuedQuantities: draftLines() });
      setConfirmAction(null);
      onClose();
    } catch (e) {
      setConfirmAction(null);
      setError(toUserMessage(e, { fallback: 'تعذر بدء التشغيلة' }));
    }
  };

  const saveCorrection = async () => {
    setError('');
    try {
      if (!correctReason.trim()) throw new Error('سبب تعديل الأوزان مطلوب');
      const lines = draftLines();
      await updateWeights.mutateAsync({ id: lot.id, issuedQuantities: lines, reason: correctReason.trim() });
      setSavedIssued(lines);
      setCorrecting(false);
      setDraft({});
      setCorrectReason('');
    } catch (e) {
      setError(toUserMessage(e, { fallback: 'تعذر تعديل الأوزان' }));
    }
  };

  const resetDraft = () => setDraft({});

  // Output progress across member orders (same "units" convention as the lot's
  // totalOrderQuantity): produced ÷ planned.
  const memberPlanned = (orders ?? []).reduce((s, o) => s + (o.quantity ?? 0), 0);
  const memberProduced = (orders ?? []).reduce((s, o) => s + (o.producedQuantity ?? 0), 0);
  const memberProgressPct = memberPlanned > 0 ? Math.min(100, Math.round((memberProduced / memberPlanned) * 100)) : null;

  /*
    Lifecycle availability is derived from the MEMBERS' statuses, not from
    `lot.orderCount`. `productionOrderIds` keeps cancelled members (their
    `lotId` stays on the order by design), so `orderCount` over-counts: a lot
    whose members were all cancelled used to show neither "close" (in_progress
    only) nor "cancel" (orderCount !== 0) and became a dead end, even though
    the service would have allowed either. Mirrors the service guards:
    - close: every member terminal, at least one not cancelled;
    - cancel: no member left that is not cancelled.
  */
  const openMembers = memberList.filter((o) => OPEN_ORDER_STATUSES.has(o.status));  const activeMembers = memberList.filter((o) => o.status !== 'cancelled');
  const canCloseLot = !isLoading && openMembers.length === 0 && activeMembers.length > 0;
  const canCancelLot = !isLoading && activeMembers.length === 0;

  const shareOf = (quantity: number): number | null =>
    lot.totalOrderQuantity > 0 ? (quantity / lot.totalOrderQuantity) * 100 : null;

  const runConfirmedAction = async () => {
    setError('');
    try {
      if (confirmAction === 'start') {
        await recordStart();
      } else if (confirmAction === 'complete') {
        await completeLot.mutateAsync(lot.id);
        setConfirmAction(null);
        onClose();
      } else if (confirmAction === 'cancel') {
        await cancelLot.mutateAsync({ id: lot.id, reason: cancelReason });
        setConfirmAction(null);
        onClose();
      }
    } catch (e) {
      setConfirmAction(null);
      setError(toUserMessage(e, {
        fallback: confirmAction === 'start' ? 'تعذر بدء التشغيلة' : confirmAction === 'complete' ? 'تعذر إغلاق التشغيلة' : 'تعذر إلغاء التشغيلة',
      }));
    }
  };

  const confirmMeta = confirmAction === 'start'
    ? {
        title: 'بدء التشغيلة',
        description: `بدء التشغيلة «${lot.name}» (${lot.lotNumber}) وتثبيت الأوزان المصروفة المُدخلة أعلاه؟ تُسجَّل الأوزان كسجل للماكينة ولا تحرّك المخزون؛ استهلاك المخزون يُرحَّل عند إتمام أوامر الإنتاج الأعضاء.`,
        confirmLabel: 'بدء التشغيلة',
      }
    : confirmAction === 'complete'
      ? {
          title: 'إغلاق التشغيلة',
          description: `إغلاق التشغيلة «${lot.name}» (${lot.lotNumber})؟ هذا يثبت انتهاء حمولة الماكينة بعد انتهاء جميع أوامر الإنتاج الأعضاء، ولا يمكن التراجع عنه.`,
          confirmLabel: 'إغلاق التشغيلة',
        }
      : {
          title: 'إلغاء التشغيلة',
          description: `إلغاء التشغيلة «${lot.name}» (${lot.lotNumber})؟ يُسمح بالإلغاء عندما لا تحتوي على أوامر إنتاج نشطة فقط، ويُحفظ السبب في سجل التدقيق.`,
          confirmLabel: 'إلغاء التشغيلة',
        };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div className="fixed inset-0 bg-light-scrim/50 dark:bg-dark-scrim/60" aria-hidden="true" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="lot-detail-title" className={cn(modalPanel, 'max-w-3xl')}>
        <header className={modalHeader}>
          <div className="min-w-0">
            <h2 id="lot-detail-title" className="min-w-0 truncate font-warm-headline text-warm-title-lg">
              <bdi dir="ltr" className="font-warm-mono">{lot.lotNumber}</bdi> — {lot.name}
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-gutter-xs font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span>الحالة الحالية:</span>
              <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 font-warm-label text-warm-label-sm', LOT_STATUS_TONES[lot.status])}>
                {LOT_STATUS_LABELS[lot.status]}
              </span>
              <span aria-hidden="true">·</span>
              <span><bdi dir="ltr" className="font-warm-mono tabular-nums">{lot.orderCount}</bdi> أمر</span>
              <span aria-hidden="true">·</span>
              <span>إجمالي كمية التعبئة <bdi dir="ltr" className="font-warm-mono tabular-nums">{lot.totalOrderQuantity}</bdi></span>
            </p>
            {lot.notes && <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{lot.notes}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="إغلاق" className={iconButton}>
            <X className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-gutter-lg overflow-y-auto px-gutter-lg py-gutter-lg">
          {/* Planned vs issued weights */}
          <section aria-labelledby="lot-weights-title">
            <div className="mb-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
              <h3 id="lot-weights-title" className="font-warm-label text-warm-label-lg">الأوزان المخططة مقابل المصروفة</h3>
              {issued.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 font-warm-label text-warm-label-sm">
                  {differingComponents > 0 ? (
                    <span className="rounded-full bg-light-warning-container px-2.5 py-0.5 text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                      فرق في {differingComponents} مكون ({variance.overIssued} زيادة / {variance.underIssued} نقص)
                    </span>
                  ) : (
                    <span className="rounded-full bg-light-success-container px-2.5 py-0.5 text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container">
                      مطابق للمخطط
                    </span>
                  )}
                  {variance.missingIssued > 0 && (
                    <span className="rounded-full bg-light-surface-container-high px-2.5 py-0.5 text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
                      {variance.missingIssued} بدون وزن مصروف
                    </span>
                  )}
                  {variance.missingPlanned > 0 && (
                    <span className="rounded-full bg-light-surface-container-high px-2.5 py-0.5 text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
                      {variance.missingPlanned} مادة إضافية
                    </span>
                  )}
                </div>
              )}
            </div>
            <p className="mb-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              المخطط = Σ أوامر الأعضاء. المصروف = الأوزان الفعلية المُدخلة للماكينة، والفرق = المصروف − المخطط.
              المستهلك = ما استُهلك فعلياً عند إتمام أوامر الأعضاء (لا يحرك المخزون من هنا).
            </p>
            <div className={cn(sectionCard, 'overflow-hidden')}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-start">
                  <caption className="sr-only">مقارنة الأوزان المخططة بالأوزان المصروفة لكل مكوّن</caption>
                  <thead>
                    <tr className={subTableHead}>
                      <th scope="col" className="px-gutter-md py-gutter-sm text-start">المكون</th>
                      <th scope="col" className="px-gutter-md py-gutter-sm text-end">الوزن المخطط</th>
                      <th scope="col" className="px-gutter-md py-gutter-sm text-end">الوزن المصروف</th>
                      <th scope="col" className="px-gutter-md py-gutter-sm text-end">المستهلك</th>
                      <th scope="col" className="px-gutter-md py-gutter-sm text-end">الفرق</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant font-warm-body text-warm-body-sm dark:divide-dark-outline-variant">
                    {weightRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-gutter-md py-gutter-lg text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          لا توجد مكونات بعد. تُحسب الأوزان المخططة عند إضافة أوامر إنتاج لهذه التشغيلة.
                        </td>
                      </tr>
                    ) : (
                      weightRows.map((row) => {
                        // While the row is editable the difference follows what is
                        // typed, not the last saved value.
                        const typed = editable ? draftValue(row).trim() : '';
                        const typedQty = typed ? Number(typed) : null;
                        const shownIssued = editable ? typedQty : row.issued;
                        const shownDiff =
                          row.planned != null && shownIssued != null && Number.isFinite(shownIssued)
                            ? shownIssued - row.planned
                            : null;
                        return (
                        <tr key={productUnitKey(row.productId, row.unit ?? '')}>
                          <td className="px-gutter-md py-gutter-sm">{row.productName}</td>
                          <td className="px-gutter-md py-gutter-sm text-end">
                            <bdi dir="ltr" className="font-warm-mono tabular-nums">{row.planned != null ? `${round4(row.planned)} ${row.unit}` : '—'}</bdi>
                          </td>
                          <td className="px-gutter-md py-gutter-sm text-end">
                            {editable ? (
                              <span className="inline-flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  dir="ltr"
                                  aria-label={`الوزن المصروف لـ ${row.productName}`}
                                  value={draftValue(row)}
                                  onChange={(e) => setDraft((prev) => ({ ...prev, [productUnitKey(row.productId, row.unit ?? '')]: e.target.value }))}
                                  className={cn(warmField, 'h-9 w-28 rounded-warm border px-2 text-end font-warm-mono text-warm-mono-sm')}
                                />
                                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">{row.unit}</span>
                              </span>
                            ) : row.issued != null ? (
                              <bdi dir="ltr" className="font-warm-mono tabular-nums">{round4(row.issued)} {row.unit}</bdi>
                            ) : (
                              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
                            )}
                          </td>
                          <td className="px-gutter-md py-gutter-sm text-end">
                            {row.consumed != null ? (
                              <bdi
                                dir="ltr"
                                className="font-warm-mono tabular-nums"
                                title="المستهلك فعلياً حسب إتمام أوامر الأعضاء (المخزون لا يتحرك من التشغيلة)"
                              >
                                {round4(row.consumed)}{' '}
                                {row.unit}
                              </bdi>
                            ) : (
                              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
                            )}
                          </td>
                          <td className="px-gutter-md py-gutter-sm text-end">
                            {shownDiff == null ? (
                              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
                            ) : (
                              <bdi
                                dir="ltr"
                                className={cn(
                                  'font-warm-mono tabular-nums',
                                  Math.abs(shownDiff) < 1e-9
                                    ? 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                                    : shownDiff > 0
                                      ? 'text-light-error dark:text-dark-error'
                                      : 'text-light-success dark:text-dark-success',
                                )}
                              >
                                {shownDiff > 0 ? '+' : ''}{round4(shownDiff)} {row.unit}
                              </bdi>
                            )}
                          </td>
                        </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {(lot.status === 'planned' || (lot.status === 'in_progress' && correcting)) && canWrite && (
                <div className="flex flex-wrap items-center gap-gutter-sm border-t border-light-outline-variant px-gutter-md py-gutter-sm dark:border-dark-outline-variant">
                  {correcting ? (
                    <>
                      <TextField
                        label="سبب التعديل (مطلوب)"
                        value={correctReason}
                        onChange={(e) => setCorrectReason(e.target.value)}
                        className={cn(warmField, 'min-w-[220px] flex-1')}
                      />
                      <button
                        type="button"
                        onClick={saveCorrection}
                        disabled={updateWeights.isPending || !correctReason.trim()}
                        title={updateWeights.isPending ? 'جاري حفظ التعديل...' : !correctReason.trim() ? 'سبب تعديل الأوزان مطلوب' : 'حفظ التعديل'}
                        className={cn(headerPrimary, 'min-h-[40px] px-gutter-md font-warm-label text-warm-label-sm disabled:cursor-not-allowed disabled:opacity-50')}
                      >
                        {updateWeights.isPending ? 'جاري الحفظ...' : 'حفظ التعديل'}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setCorrecting(false); setDraft({}); setCorrectReason(''); }}
                        className={headerButton}
                      >
                        إلغاء
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={requestStart}
                        disabled={startLot.isPending || weightRows.length === 0 || !canWrite}
                        title={startLot.isPending
                          ? 'جاري بدء التشغيلة...'
                          : !canWrite
                            ? 'بدء التشغيلة يتطلب صلاحية «كتابة الإنتاج»'
                            : weightRows.length === 0
                              ? 'لا مكونات بعد — أضف أوامر إنتاج أولاً لتُحسب الأوزان المخططة'
                              : 'بدء التشغيلة'}
                        className={cn(headerPrimary, 'min-h-[40px] px-gutter-md font-warm-label text-warm-label-sm disabled:cursor-not-allowed disabled:opacity-50')}
                      >
                        {startLot.isPending ? 'جاري البدء...' : 'بدء التشغيلة'}
                      </button>
                      <button
                        type="button"
                        onClick={resetDraft}
                        disabled={Object.keys(draft).length === 0}
                        title={Object.keys(draft).length === 0 ? 'لا توجد تعديلات لإعادة تعيينها' : 'إعادة تعيين إلى المخطط'}
                        className={cn(headerButton, 'disabled:cursor-not-allowed disabled:opacity-50')}
                      >
                        إعادة تعيين إلى المخطط
                      </button>
                      <p className="min-w-0 flex-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {weightRows.length === 0
                          ? 'لا مكونات بعد — أضف أوامر إنتاج أولاً لتُحسب الأوزان المخططة.'
                          : 'عدّل الأوزان المصروفة إن اختلفت عن المخطط، ثم ابدأ التشغيلة لتثبيتها.'}
                      </p>
                    </>
                  )}
                </div>
              )}
              {lot.status === 'in_progress' && canWrite && !correcting && (
                <div className="flex flex-wrap items-center gap-gutter-sm border-t border-light-outline-variant px-gutter-md py-gutter-sm dark:border-dark-outline-variant">
                  <button type="button" onClick={() => setCorrecting(true)} className={headerButton}>
                    تصحيح الأوزان المصروفة
                  </button>
                  <p className="min-w-0 flex-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    التصحيح يتطلب سبباً ويُسجَّل في سجل التدقيق.
                  </p>
                </div>
              )}
            </div>
            {consumption.ordersWithoutBasis > 0 && (
              <p role="note" className="mt-gutter-sm rounded-warm border border-light-warning/40 bg-light-warning-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                استهلاك <bdi dir="ltr" className="font-warm-mono tabular-nums">{consumption.ordersWithoutBasis}</bdi> أوامر
                غير محسوب: أوامر قديمة بلا لقطة وصفة إنتاج محفوظة، فلا يمكن اشتقاق ما استهلكته.
              </p>
            )}
          </section>

          {/* Member orders & shares */}
          <section aria-labelledby="lot-orders-title">
            <div className="mb-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
              <h3 id="lot-orders-title" className="font-warm-label text-warm-label-lg">أوامر الإنتاج المشاركة ونسبها</h3>
              {canWrite && (
                <Link to={`/production/orders?create=1&lotId=${lot.id}`} className={headerButton}>
                  + أمر إنتاج لهذه التشغيلة
                </Link>
              )}
            </div>
            {!isLoading && orders && orders.length > 0 && (
              <p className="mb-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                الإنتاج المنجز: <bdi dir="ltr" className="font-warm-mono tabular-nums">{round4(memberProduced)}</bdi> من{' '}
                <bdi dir="ltr" className="font-warm-mono tabular-nums">{round4(memberPlanned)}</bdi>
                {memberProgressPct != null && <> (<bdi dir="ltr" className="font-warm-mono tabular-nums">{memberProgressPct}%</bdi>)</>}
              </p>
            )}
            {isLoading ? (
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جاري التحميل...</p>
            ) : !orders || orders.length === 0 ? (
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لا توجد أوامر بعد. أنشئ أوامر الإنتاج من صفحة أوامر الإنتاج واختر هذه التشغيلة في حقل «التشغيلة».
              </p>
            ) : (
              <div className={cn(sectionCard, 'overflow-hidden')}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] border-collapse text-start">
                    <caption className="sr-only">أوامر الإنتاج الأعضاء ونسبة مشاركة كل أمر في التشغيلة</caption>
                    <thead>
                      <tr className={subTableHead}>
                        <th scope="col" className="px-gutter-md py-gutter-sm text-start">رقم الأمر</th>
                        <th scope="col" className="px-gutter-md py-gutter-sm text-start">المنتج</th>
                        <th scope="col" className="px-gutter-md py-gutter-sm text-end">الكمية</th>
                        <th scope="col" className="px-gutter-md py-gutter-sm text-end">المنتج</th>
                        <th scope="col" className="px-gutter-md py-gutter-sm text-start">الحالة</th>
                        <th scope="col" className="px-gutter-md py-gutter-sm text-end">نسبة المشاركة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-variant font-warm-body text-warm-body-sm dark:divide-dark-outline-variant">
                      {orders.map((order) => {
                        const share = shareOf(order.quantity);
                        return (
                          <Fragment key={order.id}>
                            <tr>
                              <td className="px-gutter-md py-gutter-sm align-middle">
                                <Link
                                  to={`/production/orders/${order.id}`}
                                  className="rounded-warm-sm font-warm-mono text-light-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
                                >
                                  <bdi dir="ltr">{order.orderNumber}</bdi>
                                </Link>
                              </td>
                              <td className="min-w-0 px-gutter-md py-gutter-sm align-middle">
                                <span className="flex min-w-0 flex-col">
                                  <bdi dir="ltr" title={order.productId} className="truncate font-warm-mono text-warm-mono-sm">{order.productId}</bdi>
                                  {order.bomSnapshot && (
                                    <span className="truncate text-light-on-surface-variant dark:text-dark-on-surface-variant">{order.bomSnapshot.bomName}</span>
                                  )}
                                </span>
                              </td>
                              <td className="px-gutter-md py-gutter-sm align-middle text-end">
                                <bdi dir="ltr" className="font-warm-mono tabular-nums">{order.quantity}</bdi>
                              </td>
                              <td className="px-gutter-md py-gutter-sm align-middle text-end">
                                <bdi dir="ltr" className="font-warm-mono tabular-nums">{order.producedQuantity ?? 0}</bdi>
                              </td>
                              <td className="px-gutter-md py-gutter-sm align-middle">
                                {/* The translated label, not the raw enum. */}
                                <StatusBadge status={order.status} />
                              </td>
                              <td className="px-gutter-md py-gutter-sm align-middle text-end">
                                <bdi dir="ltr" className="font-warm-mono tabular-nums">{share == null ? '—' : `${round1(share)}%`}</bdi>
                              </td>
                            </tr>
                            {order.lotPlannedQuantities && order.lotPlannedQuantities.length > 0 && (
                              <tr className="bg-light-surface-container-low/60 dark:bg-dark-surface-container/40">
                                <td colSpan={6} className="px-gutter-md py-gutter-sm">
                                  <LotComponentLines lines={order.lotPlannedQuantities} title="حصة هذا الأمر من التشغيلة" />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* Lifecycle panels: start / close / cancel */}
          {(canWrite && (lot.status === 'planned' || lot.status === 'in_progress')) && (
            <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-2 xl:grid-cols-3">
              {canCloseLot && (
                <div className="flex flex-col gap-gutter-sm rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  <div className="font-warm-label text-warm-label-md">إغلاق التشغيلة</div>
                  <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {lot.status === 'planned'
                      ? 'لم تُسجَّل أوزان الصرف بعد، لكن كل أوامر الأعضاء منتهية — يمكن الإغلاق.'
                      : 'كل أوامر الأعضاء منتهية — يمكن إغلاق التشغيلة.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setConfirmAction('complete')}
                    disabled={completeLot.isPending}
                    title={completeLot.isPending ? 'جاري إغلاق التشغيلة...' : 'إغلاق التشغيلة'}
                    className={cn(
                      'mt-auto inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-secondary px-gutter-sm font-warm-label text-warm-label-sm text-light-on-secondary transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-secondary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-secondary dark:text-dark-on-secondary dark:focus-visible:ring-dark-secondary',
                    )}
                  >
                    {completeLot.isPending ? 'جاري الإغلاق...' : 'إغلاق التشغيلة'}
                  </button>
                </div>
              )}

              {canCancelLot && (
                <div className="flex flex-col gap-gutter-sm rounded-warm border border-light-error/40 bg-light-error-container/20 p-gutter-md dark:border-dark-error/40 dark:bg-dark-error-container/20">
                  <div className="font-warm-label text-warm-label-md text-light-error dark:text-dark-error">إلغاء التشغيلة</div>
                  <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    متاح عندما لا تحتوي التشغيلة على أوامر نشطة (الأوامر الملغاة لا تمنع الإلغاء).
                  </p>
                  <TextField
                    label="سبب الإلغاء"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    className={warmField}
                  />
                  <button
                    type="button"
                    onClick={() => setConfirmAction('cancel')}
                    disabled={cancelLot.isPending || !cancelReason.trim()}
                    title={cancelLot.isPending ? 'جاري إلغاء التشغيلة...' : !cancelReason.trim() ? 'سبب إلغاء التشغيلة مطلوب' : 'إلغاء التشغيلة'}
                    className="mt-auto inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-error px-gutter-sm font-warm-label text-warm-label-sm text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
                  >
                    {cancelLot.isPending ? 'جاري الإلغاء...' : 'إلغاء التشغيلة'}
                  </button>
                </div>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-warm-md bg-light-error-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
              {error}
            </p>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(open) => {
          if (!open && !startLot.isPending && !completeLot.isPending && !cancelLot.isPending) setConfirmAction(null);
        }}
        title={confirmMeta.title}
        description={confirmMeta.description}
        confirmLabel={confirmMeta.confirmLabel}
        variant={confirmAction === 'cancel' ? 'destructive' : 'default'}
        confirmDisabled={confirmAction === 'cancel' && !cancelReason.trim()}
        isLoading={startLot.isPending || completeLot.isPending || cancelLot.isPending}
        onConfirm={() => void runConfirmedAction()}
      />
    </div>
  );
}

export function ProductionLotsPage() {
  const { hasPermission } = useAuthStore();
  // Not gated before: every create/start/complete/cancel control on this page was
  // rendered to any reader and simply rejected with a permission error on click.
  const canWrite = hasPermission('production:write');

  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [searchField, setSearchField] = useState<'lotNumber' | 'name'>('lotNumber');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);

  // The cursor that ENDS each page. Same shape the BOM / order / work-centre /
  // routing lists use, so the paging behaviour is identical across the module.
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});

  // A Firestore CURSOR, not the page number. Passing the number would hand a bare
  // integer to `startAt` as a document reference and be rejected the moment
  // anything moved off page 0.
  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useLotList({
    status: statusFilter || undefined,
    search: search || undefined,
    // Only meaningful while searching; the service matches ONE field.
    searchField: search ? searchField : undefined,
    cursor,
    pageSize,
  });

  // A read that never settles (offline + empty cache) would otherwise spin the
  // skeleton forever. After the timeout the page reports an error it can retry.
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

  // The cursor only exists inside the server response, so it cannot be derived
  // during render — it has to be recorded once the response lands. This is the
  // same shape the BOM, order, work-centre and routing lists already use.
  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);
  // A change of filter or page size invalidates every stored cursor: they point
  // into the old page boundaries and would silently skip or repeat rows.
  const resetPaging = useCallback(() => {
    setPage(0);
    setPageCursors({});
  }, []);

  const [createOpen, setCreateOpen] = useState(false);
  const [detailLot, setDetailLot] = useState<ProductionLot | null>(null);

  const rows = listData?.data ?? [];
  const pageCount = listData?.hasMore ? page + 2 : page + 1;
  const hasFilters = Boolean(search || statusFilter);
  const searchActive = search.trim().length > 0;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">التشغيلات</h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تجميع أوامر الإنتاج في تشغيلات موحدة ومقارنة الأوزان المخططة والفعلية للمكونات
          </p>
        </div>
        <button
          type="button"
          onClick={() => { if (canWrite) setCreateOpen(true); }}
          disabled={!canWrite}
          title={!canWrite ? 'إنشاء تشغيلة يتطلب صلاحية «كتابة الإنتاج» (production:write)' : 'تشغيلة جديدة'}
          className={cn(headerPrimary, 'disabled:cursor-not-allowed disabled:opacity-50')}
        >
          <Plus className="h-5 w-5" aria-hidden="true" />
          تشغيلة جديدة
        </button>
      </header>

      {/* Search & filter */}
      <section
        aria-label="البحث والتصفية"
        className="flex flex-wrap items-end justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
      >
        <div className="flex min-w-[240px] flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="lot-search" className={toolbarLabel}>بحث</label>
            {/* Which field the term matches. One field at a time because a
                two-field OR needs a composite index that is not deployed. */}
            <div className="flex items-center gap-1">
              <label htmlFor="lot-search-field" className="sr-only">حقل البحث</label>
              <select
                id="lot-search-field"
                aria-label="حقل البحث"
                value={searchField}
                onChange={(e) => { setSearchField(e.target.value === 'name' ? 'name' : 'lotNumber'); resetPaging(); }}
                className="min-h-[36px] rounded-warm border border-light-outline-variant bg-light-surface px-2 font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
              >
                <option value="lotNumber">برقم التشغيلة</option>
                <option value="name">بالاسم</option>
              </select>
            </div>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
            <input
              id="lot-search"
              type="search"
              aria-label={searchField === 'name' ? 'بحث باسم التشغيلة' : 'بحث برقم التشغيلة'}
              value={search}
              onChange={(e) => { setSearch(e.target.value); resetPaging(); }}
              placeholder={searchField === 'name' ? 'بحث باسم التشغيلة...' : 'بحث برقم التشغيلة...'}
              className={cn(toolbarControl, 'ps-10 pe-gutter-md [&::-webkit-search-cancel-button]:appearance-none')}
            />
            {search && (
              <button
                type="button"
                onClick={() => { setSearch(''); resetPaging(); }}
                aria-label="مسح البحث"
                className="absolute end-gutter-xs top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div className="flex min-w-[220px] flex-col gap-1">
          <label htmlFor="lot-status-filter" className={toolbarLabel}>الحالة</label>
          <select
            id="lot-status-filter"
            aria-label="تصفية حسب الحالة"
            className={toolbarControl}
            value={statusFilter}
            // Disabled while searching, and it says so. The service cannot combine
            // `status` with the search range (on either the lot number or the
            // name) without an undeployed composite index, so leaving the select
            // live while searching returned lots of every status while the
            // control still read "قيد التنفيذ" — a silent change of data set
            // under an active filter.
            disabled={searchActive}
            title={searchActive ? 'تصفية الحالة معطلة أثناء البحث — لا يمكن الجمع بين البحث ونافذة الحالة بدون فهرس مركّب' : undefined}
            aria-describedby={searchActive ? 'lot-status-filter-hint' : undefined}
            onChange={(e) => { setStatusFilter(e.target.value); resetPaging(); }}
          >
            <option value="">كل الحالات</option>
            <option value="planned">مخطط</option>
            <option value="in_progress">قيد التنفيذ</option>
            <option value="completed">مكتملة</option>
            <option value="cancelled">ملغاة</option>
          </select>
          {searchActive && (
            <p id="lot-status-filter-hint" className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              تصفية الحالة معطلة أثناء البحث برقم التشغيلة.
            </p>
          )}
        </div>
      </section>

      {/* Content: skeleton → error → empty → table. A failed read is its own
          state: rendering it as an empty list told the user they have no
          production lots, which is a different (and wrong) statement. */}
      {isLoading && !stalled ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل التشغيلات"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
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
          <TriangleAlert className="h-9 w-9 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">تعذّر تحميل التشغيلات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تعذّر تحميل التشغيلات.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { void refetch(); }}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            إعادة المحاولة
          </button>
        </section>
      ) : rows.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <Layers className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="font-warm-headline text-warm-title-lg">لا توجد تشغيلات</h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {hasFilters
              ? 'لا توجد تشغيلات مطابقة. عدّل البحث أو الفلتر.'
              : 'لا توجد تشغيلات بعد. أنشئ تشغيلة ثم اربط أوامر التعبئة بها.'}
          </p>
          {hasFilters && (
            <button type="button" onClick={() => { setSearch(''); setStatusFilter(''); resetPaging(); }} className={headerButton}>
              إعادة تعيين التصفية
            </button>
          )}
        </section>
      ) : (
        <section
          aria-label="جدول التشغيلات"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-start" aria-label="جدول التشغيلات">
              <caption className="sr-only">تشغيلات الإنتاج — اختر رقم التشغيلة لعرض تفاصيلها وأوامرها</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <tr>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">الرقم</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">الاسم</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">الحالة</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-end font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">الأوامر</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-end font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">إجمالي الكمية</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-end font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">المكونات</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {rows.map((lot) => (
                  <tr
                    key={lot.id}
                    className="bg-light-surface-container-lowest align-middle transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {/* The lot number is the control: it was previously a bare
                        <tr onClick> with no tabIndex, no role and no key handler,
                        so the detail dialog was unreachable without a mouse. */}
                    <td className="px-gutter-md py-gutter-md">
                      <button
                        type="button"
                        onClick={() => setDetailLot(lot)}
                        className="rounded-warm-sm font-warm-mono font-semibold text-light-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
                      >
                        <bdi dir="ltr">{lot.lotNumber}</bdi>
                        <span className="sr-only"> — عرض تفاصيل التشغيلة</span>
                      </button>
                    </td>
                    <td className="px-gutter-md py-gutter-md">{lot.name}</td>
                    <td className="px-gutter-md py-gutter-md">
                      <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 font-warm-label text-warm-label-sm', LOT_STATUS_TONES[lot.status])}>
                        {LOT_STATUS_LABELS[lot.status]}
                      </span>
                    </td>
                    <td className="px-gutter-md py-gutter-md text-end">
                      <bdi dir="ltr" className="font-warm-mono tabular-nums">{lot.orderCount}</bdi>
                    </td>
                    <td className="px-gutter-md py-gutter-md text-end">
                      <bdi dir="ltr" className="font-warm-mono tabular-nums">{lot.totalOrderQuantity}</bdi>
                    </td>
                    <td className="px-gutter-md py-gutter-md text-end">
                      <bdi dir="ltr" className="font-warm-mono tabular-nums">{(lot.plannedQuantities ?? []).length}</bdi> مكون
                      {(() => {
                        // Same comparison as the detail table: the badge only
                        // appears once the machine load was actually recorded.
                        if ((lot.issuedQuantities ?? []).length === 0) return null;
                        const v = summarizeLotWeightVariance(
                          lotWeightVariance(lot.plannedQuantities, lot.issuedQuantities),
                        );
                        const differs = v.overIssued + v.underIssued;
                        return (
                          <span
                            className={cn(
                              'mt-1 flex w-fit items-center gap-1 rounded-full px-2 py-0.5 font-warm-label text-warm-label-sm',
                              differs > 0
                                ? 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container'
                                : 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
                            )}
                            title={
                              differs > 0
                                ? `${v.overIssued} مكونات مصروفة أكثر من المخطط، ${v.underIssued} أقل`
                                : 'الأوزان المصروفة مطابقة للمخطط'
                            }
                          >
                            {differs > 0 ? `فرق ${differs}` : 'مطابق'}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-gutter-md py-gutter-md">
                      <button type="button" onClick={() => setDetailLot(lot)} className={headerButton}>
                        التفاصيل
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
            <span>
              عرض <bdi dir="ltr" className="font-warm-mono tabular-nums">{rows.length}</bdi> تشغيلة
            </span>
            <span>
              الصفحة <bdi dir="ltr" className="font-warm-mono">{page + 1}</bdi> من <bdi dir="ltr" className="font-warm-mono">{pageCount}</bdi>
            </span>
          </footer>
        </section>
      )}

      {/* The list is server-paginated, so without this the page past the first
          `pageSize` lots is unreachable. */}
      {!isLoading && rows.length > 0 && (
        <PaginationControls
          pageIndex={page}
          pageCount={pageCount}
          totalItems={-1}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(n) => { setPageSize(n); resetPaging(); }}
        />
      )}

      <CreateLotDialog open={createOpen} onClose={() => setCreateOpen(false)} />
      {detailLot && <LotDetailDialog key={detailLot.id} lot={detailLot} canWrite={canWrite} onClose={() => setDetailLot(null)} />}
    </div>
  );
}

export default ProductionLotsPage;
