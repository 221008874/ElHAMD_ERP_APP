import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMrpDashboard, useMrpRuns, useMrpResults, useMrpPlannedOrders, useRunMrp, useApprovePlannedOrder, useCancelPlannedOrder, useConvertToRequisition } from '../hooks/useMrp';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import type { MrpRun, MrpResult, MrpPlannedOrder } from '../../../types/firebase';
import { getMrpWarehouseLabel } from '../../../types/firebase/mrp';
import { useWarehousesMap } from '../../../hooks/useReferenceData';
import { warehouseOption } from '../../../lib/selectLabels';
import { fmtDateShort } from '../../../lib/arLocale';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

/**
 * C15 — every date in this file goes through the shared Arabic-locale
 * formatter, so a run date can never print Latin digits on one screen and
 * Arabic-Indic on another (the earlier bare `toLocaleDateString()` followed the
 * BROWSER locale).
 */
const arDate = (ms: number) => fmtDateShort(new Date(ms));

/**
 * Run-scope dialog. Mounted ONLY while open so its warehouse query never
 * runs on page load (and never affects the read-only dashboard queries).
 */
function MrpRunDialog({
  onClose,
  onRun,
  isRunning,
}: {
  onClose: () => void;
  onRun: (scope?: { warehouseId: string; warehouseName: string }) => void;
  isRunning: boolean;
}) {
  const warehousesMap = useWarehousesMap();
  const [warehouseId, setWarehouseId] = useState('');
  const options = useMemo(
    () => [...warehousesMap.entries()].map(([id, w]) => warehouseOption({ id, code: w.code, name: w.name })),
    [warehousesMap],
  );
  const selected = options.find((o) => o.value === warehouseId);

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title="تشغيل تخطيط المواد"
      description="حساب خطة المتطلبات من أوامر الإنتاج المفتوحة ومصادر الطلب الأخرى."
      confirmLabel="تشغيل"
      isLoading={isRunning}
      confirmDisabled={warehouseId !== '' && !selected}
      onConfirm={() => {
        if (!selected) {
          onRun(undefined);
        } else {
          onRun({ warehouseId: selected.value, warehouseName: selected.label });
        }
      }}
    >
      <label htmlFor="mrp-scope-warehouse" className="mb-1 block text-sm font-medium">
        نطاق المستودع (اختياري)
      </label>
      <select
        id="mrp-scope-warehouse"
        value={warehouseId}
        onChange={(e) => setWarehouseId(e.target.value)}
        disabled={isRunning}
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
      >
        <option value="">كل المستودعات</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.code ? `${o.label} · ${o.code}` : o.label}
          </option>
        ))}
      </select>
      <p className="mt-2 text-xs text-muted-foreground">
        عند اختيار مستودع تُحسب الكميات المتوفرة والصافية مقابل رصيد ذلك المستودع فقط، ويُعرض النطاق على كل صف مخطط. اتركه فارغًا لحساب الإجمالي عبر كل المستودعات كما قبل.
      </p>
    </ConfirmDialog>
  );
}

export default function MrpDashboardPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('production:write');
  const canProcure = hasPermission('procurement:write');

  const {
    data: summary, isLoading: summaryLoading, error: summaryError, refetch: refetchSummary,
  } = useMrpDashboard();
  const {
    data: runs, isLoading: runsLoading, error: runsError, refetch: refetchRuns,
  } = useMrpRuns();
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const {
    data: results, isLoading: resultsLoading, error: resultsError, refetch: refetchResults,
  } = useMrpResults(selectedRunId ?? '');
  const {
    data: plannedOrders, isLoading: plannedLoading, error: plannedError, refetch: refetchPlanned,
  } = useMrpPlannedOrders(selectedRunId ?? '');

  const runMrpMutation = useRunMrp();
  const approveMutation = useApprovePlannedOrder();
  const cancelMutation = useCancelPlannedOrder();
  const convertMutation = useConvertToRequisition();
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();
  const [confirm, setConfirm] = useState<{ kind: 'approve' | 'convert' | 'cancel'; order: MrpPlannedOrder } | null>(null);
  const [runDialogOpen, setRunDialogOpen] = useState(false);

  const confirmCopy = confirm
    ? confirm.kind === 'approve'
      ? {
          title: 'تأكيد الموافقة على الأمر المخطط',
          // A5: the full identity of the planned order (order number, product +
          // code, quantity, cost, lead time, required-by date, warehouse) used to
          // be concatenated into ONE ~180-char description string mixing 5 Latin
          // tokens, 4 numerals and 3 em-dashes. The shared dialog now clamps the
          // description, so it is no longer a dead end, but the facts belong in the
          // scrolling body as a definition list where each row is one fact.
          description: 'الموافقة على الأمر المخطط أدناه؟',
          confirmLabel: 'موافقة',
          variant: 'default' as const,
        }
      : confirm.kind === 'convert'
        ? {
            title: 'تأكيد التحويل إلى طلب شراء',
            description: 'تحويل الأمر المخطط أدناه إلى طلب شراء بالكمية والتكلفة المبيّنتين؟',
            confirmLabel: 'تحويل إلى طلب شراء',
            variant: 'default' as const,
          }
        : {
            title: 'تأكيد إلغاء الأمر المخطط',
            description: 'إلغاء الأمر المخطط أدناه؟',
            confirmLabel: 'تأكيد الإلغاء',
            variant: 'destructive' as const,
          }
    : null;

  /**
   * The planned-order facts, as label/value rows instead of one long sentence.
   * `dir="ltr"` isolates each Latin/numeric token from the Arabic label beside
   * it (canonical decision 6), so `PO-20260901-001` and `RM-1` cannot reorder.
   */
  const plannedTargetRows = (po: MrpPlannedOrder): Array<[string, string]> => {
    const warehouse = getMrpWarehouseLabel(po);
    return [
      ['رقم الأمر', po.orderNumber],
      ['المنتج', po.productName],
      ['كود المنتج', po.productCode],
      ['الكمية', `${po.quantity} ${po.unit}`],
      ['التكلفة الإجمالية', fmtCurrency(po.totalCost)],
      ['مدة التسليم', `${po.leadTimeDays} يوم`],
      ['مطلوب بحلول', arDate(po.requiredByDate.seconds * 1000)],
      ...(warehouse ? [['المستودع', warehouse] as [string, string]] : []),
    ];
  };

  const handleRunMrp = async (scope?: { warehouseId: string; warehouseName: string }) => {
    try {
      await runMrpMutation.mutateAsync(scope ? { warehouseId: scope.warehouseId, warehouseName: scope.warehouseName } : undefined);
      setRunDialogOpen(false);
      toast({ type: 'success', title: 'اكتمل التشغيل', description: 'تم حساب خطة المتطلبات.' });
    } catch (err) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(err, { fallback: 'فشل تشغيل تخطيط المواد.' }) });
    }
  };

  return (
    <EntityPageLayout
      title="لوحة التحكم - تخطيط المتطلبات"
      description="تخطيط متطلبات المواد — حساب احتياجات المواد من أوامر الإنتاج"
      actions={
        canWrite && (
          <button
            onClick={() => setRunDialogOpen(true)}
            disabled={runMrpMutation.isPending}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {runMrpMutation.isPending ? 'جاري تشغيل تخطيط المواد...' : 'تشغيل تخطيط المواد'}
          </button>
        )
      }
    >
      {runDialogOpen && (
        <MrpRunDialog
          onClose={() => setRunDialogOpen(false)}
          onRun={handleRunMrp}
          isRunning={runMrpMutation.isPending}
        />
      )}
      <div className="space-y-6">
        {/* Summary Cards */}
        {summaryLoading ? (
          <LoadingState />
        ) : summaryError ? (
          /* A failed summary read used to fall through the `summary &&` guard and
             make the whole KPI grid disappear with no explanation — the page then
             looked like a factory that had never run MRP. */
          <div role="alert" className="rounded-lg border border-destructive/40 bg-card p-4">
            <p className="text-sm font-medium text-destructive">تعذّر تحميل ملخص تخطيط المواد</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {toUserMessage(summaryError, { fallback: 'الأرقام أدناه غير محدّثة.' })}
            </p>
            <button
              type="button"
              onClick={() => { void refetchSummary(); }}
              className="mt-3 rounded-md border px-3 py-1.5 text-sm font-medium"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : summary && (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">آخر تشغيل</p>
              {/* B33: `text-2xl` inside a 128px card (96px of content) at 320px.
                  An `ar-EG` date such as `١٢‏/٣‏/٢٠٢٦` measures ~110px at that
                  size, so the value spilled past the card border. `text-lg` at
                  base + `sm:text-2xl` from 640px, where the card is wide enough
                  to hold it, keeps the same information inside the box.
                  `tabular-nums` stops the digits reflowing, `break-words` is the
                  last-resort guard if a locale ever renders a longer string. */}
              <p className="mt-1 text-lg font-bold tabular-nums break-words text-blue-600 sm:text-2xl dark:text-blue-400">
                {summary.lastRunAt
                  ? arDate(summary.lastRunAt.seconds * 1000)
                  /* An English fallback in an Arabic-only card. */
                  : 'لم يُشغَّل بعد'}
              </p>
            </div>
            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">أوامر مخططة معلقة</p>
              <p className="mt-1 text-2xl font-bold tabular-nums break-words text-amber-700 dark:text-amber-400">
                {summary.pendingPlannedOrders}
              </p>
            </div>
            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">تكلفة النقص الإجمالية</p>
              <p className="mt-1 text-2xl font-bold tabular-nums break-words text-red-600 dark:text-red-400">
                {fmtCurrency(summary.totalShortageCost)}
              </p>
            </div>
            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">عناصر مخزون منخفض</p>
              <p className="mt-1 text-2xl font-bold tabular-nums break-words text-purple-600 dark:text-purple-400">
                {summary.lowStockItems}
              </p>
            </div>
          </div>
        )}

        {/* Run History */}
        <div>
          <h3 className="mb-3 text-lg font-semibold">سجل تشغيل تخطيط المواد</h3>
          {runsLoading ? (
            <LoadingState />
          ) : runsError ? (
            <div role="alert" className="rounded-lg border border-destructive/40 p-4">
              <p className="text-sm font-medium text-destructive">تعذّر تحميل سجل تشغيلات تخطيط المواد</p>
              <button
                type="button"
                onClick={() => { void refetchRuns(); }}
                className="mt-3 rounded-md border px-3 py-1.5 text-sm font-medium"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : runs && runs.length > 0 ? (
            /* B32 (critical): this table was the ONE hand-rolled table on the page
               with neither an `overflow-x-auto` wrapper nor a `min-w` — the two
               tables below it had the wrapper. With only `w-full` the browser
               COMPRESSES eight columns to fit the 272px content box rather than
               scrolling, so every value wrapped mid-word. */
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b">
                    <th scope="col" className="px-4 py-2 text-start font-medium text-muted-foreground whitespace-nowrap">رقم التشغيل</th>
                    <th scope="col" className="px-4 py-2 text-start font-medium text-muted-foreground whitespace-nowrap">الحالة</th>
                    <th className="hidden px-4 py-2 text-start font-medium text-muted-foreground md:table-cell">النطاق</th>
                    <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground md:table-cell">الأوامر</th>
                    <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground lg:table-cell">المكونات</th>
                    <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground lg:table-cell">النقص</th>
                    <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground lg:table-cell">أوامر مخططة</th>
                    <th scope="col" className="px-4 py-2 text-start font-medium text-muted-foreground whitespace-nowrap">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((run: MrpRun) => (
                    <tr
                      key={run.id}
                      className={`border-b hover:bg-muted/50 cursor-pointer ${selectedRunId === run.id ? 'bg-muted/30' : ''}`}
                      onClick={() => setSelectedRunId(run.id)}
                    >
                      <td className="px-4 py-2 font-medium whitespace-nowrap">{run.runNumber}</td>
                      <td className="px-4 py-2">
                        <StatusBadge status={run.status} />
                      </td>
                      <td className="hidden px-4 py-2 md:table-cell">{getMrpWarehouseLabel(run) ?? 'كل المستودعات'}</td>
                      <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap md:table-cell">{run.productionOrdersProcessed}</td>
                      <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap lg:table-cell">{run.componentsAnalyzed}</td>
                      <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap lg:table-cell">
                        {/* D: `text-red-600` had no `dark:` pair while the positive
                            branch beside it uses a paired emerald — the two
                            criticality colours behaved differently in dark theme. */}
                        <span className={run.shortagesFound > 0 ? 'text-red-600 dark:text-red-400 font-medium' : ''}>
                          {run.shortagesFound}
                        </span>
                      </td>
                      <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap lg:table-cell">{run.plannedOrdersGenerated}</td>
                      <td className="px-4 py-2">
                        <button
                          onClick={(e) => { e.stopPropagation(); setSelectedRunId(run.id); }}
                          className="whitespace-nowrap text-xs text-blue-600 hover:underline dark:text-blue-400"
                        >
                          عرض التفاصيل
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">لا توجد تشغيلات لتخطيط المواد بعد. انقر "تشغيل تخطيط المواد" للبدء.</p>
          )}
        </div>

        {/* Selected Run Details */}
        {selectedRunId && (
          <div className="space-y-6">
            {(() => {
              const selectedRun = runs?.find((r: MrpRun) => r.id === selectedRunId);
              const scopeLabel = selectedRun ? getMrpWarehouseLabel(selectedRun) : null;
              return scopeLabel ? (
                <p className="rounded-md border bg-muted/40 px-4 py-2 text-sm text-muted-foreground">
                  نطاق التشغيل: {scopeLabel} — حُسبت الكميات المتوفرة والصافية مقابل رصيد هذا المستودع فقط.
                </p>
              ) : null;
            })()}
            {/* Results (Component Requirements) */}
            <div>
              <h3 className="mb-3 text-lg font-semibold">متطلبات المكونات</h3>
              {resultsLoading ? (
                <LoadingState />
              ) : resultsError ? (
                /* A failed read rendered the same "لا توجد نتائج مكونات" as a run
                   that genuinely found nothing — the exact false negative the
                   query cache's own docs call out. */
                <div role="alert" className="rounded-lg border border-destructive/40 p-4">
                  <p className="text-sm font-medium text-destructive">تعذّر تحميل متطلبات المكونات</p>
                  <button
                    type="button"
                    onClick={() => { void refetchResults(); }}
                    className="mt-3 rounded-md border px-3 py-1.5 text-sm font-medium"
                  >
                    إعادة المحاولة
                  </button>
                </div>
              ) : results && results.length > 0 ? (
                <>
                <div className="rounded-lg border overflow-x-auto">
                  {/* E4: the wrapper existed but there was no `min-w`, so `w-full`
                      alone let the browser compress nine columns instead of
                      scrolling. A minimum below the wrapper is what makes the
                      horizontal scroller do what it exists for. */}
                  <table className="w-full min-w-[900px] text-sm">
                    <thead>
                      <tr className="border-b">
                        <th scope="col" className="px-4 py-2 text-start font-medium text-muted-foreground whitespace-nowrap">المكون</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground md:table-cell">الاحتياج الإجمالي</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground md:table-cell">المتوفر</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground md:table-cell">الاحتياج الصافي</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground lg:table-cell">الكمية المقترحة</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground lg:table-cell">تكلفة الوحدة (من BOM)</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground lg:table-cell">مهلة التوريد</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground lg:table-cell">تكلفة النقص</th>
                        <th scope="col" className="px-4 py-2 text-start font-medium text-muted-foreground whitespace-nowrap">الحالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((r: MrpResult) => (
                        <tr key={r.id} className="border-b hover:bg-muted/50">
                          <td className="px-4 py-2">
                            <div>
                              <span className="font-medium">{r.productName || r.productCode}</span>
                              {r.productName ? (
                                <span className="me-2 text-muted-foreground">{r.productCode}</span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 text-xs text-muted-foreground">
                              أمر الإنتاج:{' '}
                              {r.productionOrderId ? (
                                <Link to={`/production/orders/${r.productionOrderId}`} className="text-primary hover:underline">{r.orderNumber}</Link>
                              ) : (
                                <span>{r.orderNumber}</span>
                              )}
                            </div>
                          </td>
                          {/* D21: every quantity / money / lead-time cell gets
                              `text-end tabular-nums whitespace-nowrap`, and the
                              figure+unit pair is isolated in `<bdi dir="ltr">` so
                              the neutral space between a Latin numeral and an
                              Arabic unit word cannot migrate across the run. */}
                          <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap md:table-cell">
                            <bdi dir="ltr">{r.grossRequirement.toFixed(1)} {r.unit}</bdi>
                          </td>
                          <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap md:table-cell">
                            <Link to={`/inventory/stock-levels?productId=${r.productId}`} className="text-primary hover:underline">
                              <bdi dir="ltr">{r.availableStock.toFixed(1)} {r.unit}</bdi>
                            </Link>
                          </td>
                          <td className="hidden px-4 py-2 text-end font-medium tabular-nums whitespace-nowrap md:table-cell">
                            <span className={r.netRequirement > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}>
                              <bdi dir="ltr">{r.netRequirement.toFixed(1)} {r.unit}</bdi>
                            </span>
                          </td>
                          <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap lg:table-cell">
                            <bdi dir="ltr">{r.suggestedOrderQuantity} {r.unit}</bdi>
                          </td>
                          <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap lg:table-cell" title="سعر الوحدة من قائمة المواد (BOM)">
                            <bdi dir="ltr">{fmtCurrency(r.unitCost)}</bdi>
                          </td>
                          <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap lg:table-cell">
                            <bdi dir="ltr">{r.leadTimeDays} يوم</bdi>
                          </td>
                          <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap lg:table-cell">
                            {r.shortageCost > 0
                              ? <bdi dir="ltr">{fmtCurrency(r.shortageCost)}</bdi>
                              : '-'}
                          </td>
                          <td className="px-4 py-2">
                            {/* The badge alone. It used to be followed by this
                                page's own Arabic gloss in brackets, so the same
                                state read as two labels at once — and while the
                                badge had no mapping it rendered the raw English
                                enum, giving `⚠ fulfilled (مُلبّى)`. One label per
                                state; the legend below explains what they mean. */}
                            <StatusBadge status={r.disposition} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">الحالة: مخطط = بانتظار الشراء • تم الطلب = أُدرج في أمر مخطط • مُلبّى = تم تأمين الكمية • مُتجاهَل = مستبعد من الخطة.</p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">لا توجد نتائج مكونات لهذا التشغيل.</p>
              )}
            </div>

            {/* Planned Orders */}
            <div>
              <h3 className="mb-3 text-lg font-semibold">أوامر الشراء المخططة</h3>
              {plannedLoading ? (
                <LoadingState />
              ) : plannedError ? (
                <div role="alert" className="rounded-lg border border-destructive/40 p-4">
                  <p className="text-sm font-medium text-destructive">تعذّر تحميل أوامر الشراء المخططة</p>
                  <button
                    type="button"
                    onClick={() => { void refetchPlanned(); }}
                    className="mt-3 rounded-md border px-3 py-1.5 text-sm font-medium"
                  >
                    إعادة المحاولة
                  </button>
                </div>
              ) : plannedOrders && plannedOrders.length > 0 ? (
                <div className="rounded-lg border overflow-x-auto">
                  {/* E4: 12 columns is the widest table on the page — at 320px a
                      `w-full` table without a minimum gives ~25px per column and
                      every money figure breaks mid-number. */}
                  <table className="w-full min-w-[1100px] text-sm">
                    <thead>
                      <tr className="border-b">
                        <th scope="col" className="px-4 py-2 text-start font-medium text-muted-foreground whitespace-nowrap">رقم الأمر</th>
                        <th scope="col" className="px-4 py-2 text-start font-medium text-muted-foreground whitespace-nowrap">المنتج</th>
                        <th className="hidden px-4 py-2 text-start font-medium text-muted-foreground lg:table-cell">المورد</th>
                        <th className="hidden px-4 py-2 text-start font-medium text-muted-foreground lg:table-cell">المستودع</th>
                        <th scope="col" className="px-4 py-2 text-end font-medium text-muted-foreground whitespace-nowrap">الكمية</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground md:table-cell">تكلفة الوحدة</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground md:table-cell">التكلفة الإجمالية</th>
                        <th className="hidden px-4 py-2 text-end font-medium text-muted-foreground lg:table-cell">مدة التسليم</th>
                        <th scope="col" className="px-4 py-2 text-end font-medium text-muted-foreground whitespace-nowrap">مطلوب بحلول</th>
                        <th scope="col" className="px-4 py-2 text-start font-medium text-muted-foreground whitespace-nowrap">الحالة</th>
                        <th className="hidden px-4 py-2 text-start font-medium text-muted-foreground lg:table-cell">طلب الشراء</th>
                        <th scope="col" className="px-4 py-2 text-start font-medium text-muted-foreground whitespace-nowrap">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plannedOrders.map((po: MrpPlannedOrder) => (
                        <tr key={po.id} className="border-b hover:bg-muted/50">
                          <td className="px-4 py-2 font-medium whitespace-nowrap">
                            <div>{po.orderNumber}</div>
                            {po.sourceOrderIds.length > 0 && (
                              <div className="mt-0.5 text-xs font-normal text-muted-foreground">
                                أوامر المصدر ({po.sourceOrderIds.length}):{' '}
                                {po.sourceOrderIds.map((id, i) => (
                                  <span key={id}>
                                    {i > 0 && '، '}
                                    <Link to={`/production/orders/${id}`} title={id} className="text-primary hover:underline">أمر {i + 1}</Link>
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2">
                            <div>
                              <span className="font-medium">{po.productName}</span>
                              <span className="me-2 text-muted-foreground">{po.productCode}</span>
                            </div>
                          </td>
                          <td className="hidden px-4 py-2 lg:table-cell" title={po.supplierId ?? ''}>{po.supplierName ?? '—'}</td>
                          <td className="hidden px-4 py-2 lg:table-cell">{getMrpWarehouseLabel(po) ?? '—'}</td>
                          <td className="px-4 py-2 text-end tabular-nums whitespace-nowrap">
                            <bdi dir="ltr">{po.quantity} {po.unit}</bdi>
                          </td>
                          <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap md:table-cell">
                            <bdi dir="ltr">{fmtCurrency(po.unitCost)}</bdi>
                          </td>
                          <td className="hidden px-4 py-2 text-end font-medium tabular-nums whitespace-nowrap md:table-cell">
                            <bdi dir="ltr">{fmtCurrency(po.totalCost)}</bdi>
                          </td>
                          <td className="hidden px-4 py-2 text-end tabular-nums whitespace-nowrap lg:table-cell">
                            <bdi dir="ltr">{po.leadTimeDays} يوم</bdi>
                          </td>
                          <td className="px-4 py-2 text-end tabular-nums whitespace-nowrap">
                            {arDate(po.requiredByDate.seconds * 1000)}
                          </td>
                          <td className="px-4 py-2">
                            <StatusBadge status={po.status} />
                          </td>
                          <td className="hidden px-4 py-2 lg:table-cell">
                            {po.prNumber && po.purchaseRequisitionId ? (
                              <Link to={`/procurement/requisitions?search=${encodeURIComponent(po.prNumber)}`} className="text-primary hover:underline text-xs">{po.prNumber}</Link>
                            ) : (
                              <span className="text-muted-foreground text-xs">-</span>
                            )}
                          </td>
                          <td className="px-4 py-2">
                            {po.status === 'pending' && (
                              /* E11: three inline buttons ≈246px in one cell made
                                 the actions column the widest thing in the table.
                                 `flex-wrap` lets them reflow into the pinned
                                 actions column instead of widening the whole
                                 table; `whitespace-nowrap` keeps each Arabic label
                                 intact. */
                              <div className="flex flex-wrap gap-x-2 gap-y-1">
                                {canProcure && (
                                  <>
                                    <button
                                      onClick={() => setConfirm({ kind: 'approve', order: po })}
                                      disabled={approveMutation.isPending}
                                      className="whitespace-nowrap text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                                    >
                                       موافقة
                                    </button>
                                    <button
                                      onClick={() => setConfirm({ kind: 'convert', order: po })}
                                      disabled={convertMutation.isPending}
                                      className="whitespace-nowrap text-xs text-blue-600 hover:underline dark:text-blue-400 disabled:opacity-50"
                                    >
                                       تحويل إلى طلب شراء
                                    </button>
                                  </>
                                )}
                                {/* Cancelling a planned order calls
                                    `MrpService.cancelPlannedOrder`, which requires
                                    `procurement:write`. The button sat OUTSIDE the
                                    `canProcure` gate, so a `production:read` user
                                    saw a live "إلغاء" on every pending order and
                                    only discovered the problem by clicking it. */}
                                {canProcure && (
                                  <button
                                    onClick={() => setConfirm({ kind: 'cancel', order: po })}
                                    disabled={cancelMutation.isPending}
                                    className="whitespace-nowrap text-xs text-red-600 hover:underline dark:text-red-400 disabled:opacity-50"
                                  >
                                    إلغاء
                                  </button>
                                )}
                              </div>
                            )}
                            {po.status === 'approved' && canProcure && (
                              <button
                                onClick={() => setConfirm({ kind: 'convert', order: po })}
                                disabled={convertMutation.isPending}
                                className="whitespace-nowrap text-xs text-blue-600 hover:underline dark:text-blue-400 disabled:opacity-50"
                              >
                                 تحويل إلى طلب شراء
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">لا توجد أوامر مخططة لهذا التشغيل.</p>
              )}
            </div>
          </div>
        )}
      </div>
      {confirm && confirmCopy && (
        <ConfirmDialog
          open
          onOpenChange={() => setConfirm(null)}
          title={confirmCopy.title}
          description={confirmCopy.description}
          confirmLabel={confirmCopy.confirmLabel}
          variant={confirmCopy.variant}
          isLoading={
            confirm.kind === 'approve'
              ? approveMutation.isPending
              : confirm.kind === 'convert'
                ? convertMutation.isPending
                : cancelMutation.isPending
          }
          onConfirm={() => {
            if (confirm.kind === 'approve') approveMutation.mutate(confirm.order.id);
            else if (confirm.kind === 'convert') convertMutation.mutate(confirm.order.id);
            else cancelMutation.mutate(confirm.order.id);
            setConfirm(null);
          }}
        >
          {/* A5: the order's full identity renders in the SCROLLING body as a
              definition list — one fact per row, each Latin/numeric token
              isolated — instead of one ~180-char sentence in the
              non-scrolling header. No fact was dropped. */}
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            {plannedTargetRows(confirm.order).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words">
                  <bdi dir="ltr">{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </ConfirmDialog>
      )}
    </EntityPageLayout>
  );
}
