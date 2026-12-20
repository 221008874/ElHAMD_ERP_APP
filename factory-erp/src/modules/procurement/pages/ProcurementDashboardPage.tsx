import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ClipboardList, FlaskConical, PackageSearch, ReceiptText, ShoppingCart, TriangleAlert } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { useProcurementDashboard, usePurchaseOrderList, useGoodsReceiptList } from '../hooks/useProcurement';
import { useNcrList, useInspectionList } from '../../quality/hooks/useQuality';
import {
  OPEN_PO_STATUSES,
  findNcrBlockedGrs,
  findQualityHolds,
  findPutAwayShortfalls,
  findOverduePOs,
  totalPutAwayRemaining,
} from '../lib/dashboardAlerts';
import { ProcurementSummaryCards } from '../components/ProcurementSummaryCards';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';

/** Shared warm button shells (page-local, no shared component is changed). */
const PRIMARY_BTN =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 focus-visible:ring-offset-light-surface dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary dark:focus-visible:ring-offset-dark-surface';
const OUTLINE_BTN =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 focus-visible:ring-offset-light-surface dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary dark:focus-visible:ring-offset-dark-surface';

const KPI_CARD =
  'flex flex-col gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg text-start dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

export default function ProcurementDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const fmtCurrency = useFormatCurrency();
  const { data: summary, isLoading, error: summaryError, refetch: refetchSummary } = useProcurementDashboard();
  // DISPLAY ONLY: read-only sums over loaded POs (no service/logic change).
  const { data: poData, isLoading: poLoading, error: poError, refetch: refetchPOs } = usePurchaseOrderList({ pageSize: 200 });
  // DISPLAY ONLY: alert reads (list queries only — no mutation/service change).
  // GRs back both the NCR-blocked and the put-away cards (one shared read);
  // NCRs/inspections come from the existing quality list reads.
  const { data: grData, isLoading: grLoading, error: grError, refetch: refetchGRs } = useGoodsReceiptList({ pageSize: 200 });
  const { data: ncrData, isLoading: ncrLoading, error: ncrError, refetch: refetchNcrs } = useNcrList({ limit: 200 });
  const { data: inspectionData, isLoading: inspectionLoading, error: inspectionError, refetch: refetchInspections } = useInspectionList({ limit: 200 });

  // Per-source failure flags: a card whose own read failed shows a placeholder,
  // never a zero. (The banner still fires for ANY failed read.)
  const summaryFailed = !!summaryError;
  const poFailed = !!poError;
  const grFailed = !!grError;
  const ncrFailed = !!ncrError;
  const inspectionFailed = !!inspectionError;
  // A failed read must never render as a measured zero: a manager would read
  // "nothing is overdue" / "no blocked receipts" when the data was never retrieved.
  const loadError = summaryError ?? poError ?? grError ?? ncrError ?? inspectionError ?? null;

  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');

  const [now] = useState(() => Date.now());
  const amounts = useMemo(() => {
    const open = (poData?.data ?? []).filter((po) => OPEN_PO_STATUSES.includes(po.status));
    const openValue = open.reduce((s, po) => s + (po.total ?? 0), 0);
    // Same rule as before (open + past expectedDelivery), via the shared helper.
    const overdue = findOverduePOs(open, now);
    const overdueValue = overdue.reduce((s, po) => s + (po.total ?? 0), 0);
    return { openValue, overdueCount: overdue.length, overdueValue };
  }, [poData?.data, now]);

  // DISPLAY ONLY: quality/put-away alerts over the loaded windows (same
  // 200-row convention as the PO sums above — counts reflect loaded rows).
  const alerts = useMemo(() => {
    const blocked = findNcrBlockedGrs(grData?.data ?? [], ncrData ?? []);
    const holds = findQualityHolds(inspectionData ?? []);
    const shortfalls = findPutAwayShortfalls(grData?.data ?? []);
    return {
      blocked,
      holds,
      shortfalls,
      shortfallUnits: totalPutAwayRemaining(shortfalls),
    };
  }, [grData?.data, ncrData, inspectionData]);

  /** Retry every failed read, not only the summary (the banner covers all of them). */
  const retry = () => {
    if (summaryError) void refetchSummary();
    if (poError) void refetchPOs();
    if (grError) void refetchGRs();
    if (ncrError) void refetchNcrs();
    if (inspectionError) void refetchInspections();
  };

  /** `…` while loading or after a failure — never a fabricated number. */
  const figure = (loading: boolean, failed: boolean, render: () => string | number) =>
    loading || failed ? '…' : render();

  const blockedFigures = alerts.blocked.slice(0, 2).map((gr) => gr.grNumber);

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            ملخص المشتريات
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            مؤشرات التوريد، والالتزامات المالية المفتوحة، وتنبيهات الجودة والتسكين
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button type="button" onClick={() => navigate('/procurement/requisitions')} className={PRIMARY_BTN}>
              <ShoppingCart className="h-5 w-5" aria-hidden />
              <span>عرض الطلبات</span>
            </button>
            {canApprove && (
              <button type="button" onClick={() => navigate('/procurement/purchase-orders')} className={OUTLINE_BTN}>
                <ClipboardList className="h-5 w-5" aria-hidden />
                <span>عرض أوامر الشراء</span>
              </button>
            )}
          </div>
        )}
      </header>

      {/* Error banner: never fake zeros */}
      {loadError && (
        <section
          role="alert"
          className="flex flex-col items-start justify-between gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/35 p-gutter-lg sm:flex-row sm:items-center dark:border-dark-error dark:bg-dark-error-container/35"
        >
          <div className="flex items-start gap-gutter-md">
            <TriangleAlert className="h-7 w-7 shrink-0 text-light-error dark:text-dark-error" aria-hidden />
            <div className="min-w-0">
              <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
                تعذّر تحميل مؤشرات المشتريات
              </h2>
              <p className="mt-1 font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
                فشل الاتصال بخدمة بيانات المشتريات. لم يتم عرض أرقام تقديرية أو أصفار مؤقتة حفاظاً على دقة البيانات.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={retry}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error focus-visible:ring-offset-2 dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            إعادة المحاولة
          </button>
        </section>
      )}

      {/* 4 summary cards (requisitions / approvals / purchase orders / receipts) */}
      <ProcurementSummaryCards summary={summary} isLoading={isLoading} hasError={summaryFailed} />

      {/* 3 money KPIs */}
      <section aria-label="المؤشرات المالية للمشتريات" className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
        <button
          type="button"
          onClick={() => navigate('/procurement/purchase-orders')}
          title="إجمالي قيمة أوامر الشراء المفتوحة (معتمدة/مرسلة/مستلمة جزئياً)"
          className={`${KPI_CARD} text-light-on-surface transition-colors hover:border-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface dark:hover:border-dark-primary dark:focus-visible:ring-dark-primary`}
        >
          <span className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            قيمة الأوامر المفتوحة
          </span>
          <span className="break-words font-warm-mono text-warm-headline-md font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface" dir="ltr">
            {figure(poLoading, poFailed, () => fmtCurrency(amounts.openValue))}
          </span>
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {poFailed
              ? 'تعذّر تحميل القيمة'
              : 'أوامر شراء مفتوحة (معتمدة/مرسلة/مستلمة جزئياً)'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/procurement/purchase-orders')}
          title="أوامر مفتوحة تجاوزت تاريخ التسليم المتوقع"
          className={`${KPI_CARD} text-light-on-surface transition-colors hover:border-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface dark:hover:border-dark-primary dark:focus-visible:ring-dark-primary`}
        >
          <span className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            أوامر متأخرة التسليم
          </span>
          <span className="break-words font-warm-mono text-warm-headline-md font-semibold tabular-nums text-light-error dark:text-dark-error" dir="ltr">
            {figure(poLoading, poFailed, () => amounts.overdueCount)}
          </span>
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {poFailed ? 'تعذّر تحميل العدد' : 'أوامر مفتوحة تجاوزت تاريخ التسليم المتوقع'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/procurement/purchase-orders')}
          title="قيمة الأوامر المتأخرة"
          className={`${KPI_CARD} text-light-on-surface transition-colors hover:border-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface dark:hover:border-dark-primary dark:focus-visible:ring-dark-primary`}
        >
          <span className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            قيمة المتأخرات
          </span>
          <span className="break-words font-warm-mono text-warm-headline-md font-semibold tabular-nums text-light-warning dark:text-dark-warning" dir="ltr">
            {figure(poLoading, poFailed, () => fmtCurrency(amounts.overdueValue))}
          </span>
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {poFailed ? 'تعذّر تحميل القيمة' : 'إجمالي قيمة الأوامر المتأخرة'}
          </span>
        </button>
      </section>

      {/* Quality & put-away alerts */}
      <section aria-label="تنبيهات الجودة والتسكين" className="flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <h2 className="font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">
            تنبيهات الجودة والتسكين
          </h2>
          <button
            type="button"
            onClick={() => navigate('/quality/ncrs')}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm px-gutter-sm font-warm-label text-warm-label-md text-light-primary transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
          >
            <span>عرض سجل الجودة</span>
            <ArrowLeft className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
          {/* NCR-blocked receipts */}
          <div className="flex flex-col justify-between gap-gutter-md rounded-warm-md border border-light-error/50 bg-light-error-container/25 p-gutter-lg dark:border-dark-error/50 dark:bg-dark-error-container/25">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-warm-label text-warm-label-md text-light-error dark:text-dark-error">
                  استلامات محجوبة بتقرير عدم مطابقة
                </div>
                <div className="mt-1 font-warm-mono text-warm-headline-md font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface" dir="ltr">
                  {figure(grLoading || ncrLoading, grFailed || ncrFailed, () => alerts.blocked.length)}
                </div>
              </div>
              <TriangleAlert className="h-6 w-6 shrink-0 text-light-error dark:text-dark-error" aria-hidden />
            </div>
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {grFailed || ncrFailed
                ? 'تعذّر تحميل الاستلامات أو تقارير عدم المطابقة.'
                : blockedFigures.length > 0
                  ? <>استلامات مرحّلة عليها تقارير مفتوحة — منها {blockedFigures.map((n, i) => (
                      <span key={n}>
                        {i > 0 && ' و '}
                        <span className="font-warm-mono" dir="ltr">{n}</span>
                      </span>
                    ))}.</>
                  : 'لا توجد استلامات محجوبة بتقارير عدم مطابقة مفتوحة.'}
            </p>
            <button
              type="button"
              onClick={() => navigate('/procurement/goods-receipts')}
              title="القائمة تعرض شارة عدم مطابقة لكل استلام محجوب."
              className="inline-flex min-h-[44px] items-center gap-gutter-xs self-start rounded-warm font-warm-label text-warm-label-sm text-light-error transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:text-dark-error dark:focus-visible:ring-dark-error"
            >
              <span>مراجعة الاستلامات</span>
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </button>
          </div>

          {/* Quality holds */}
          <div className="flex flex-col justify-between gap-gutter-md rounded-warm-md border border-light-warning/50 bg-light-warning-container/25 p-gutter-lg dark:border-dark-warning/50 dark:bg-dark-warning-container/25">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-warm-label text-warm-label-md text-light-warning dark:text-dark-warning">فحوصات محتجزة</div>
                <div className="mt-1 font-warm-mono text-warm-headline-md font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface" dir="ltr">
                  {figure(inspectionLoading, inspectionFailed, () => alerts.holds.length)}
                </div>
              </div>
              <FlaskConical className="h-6 w-6 shrink-0 text-light-warning dark:text-dark-warning" aria-hidden />
            </div>
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {inspectionFailed
                ? 'تعذّر تحميل الفحوصات.'
                : 'فحوصات مكتملة بنتيجة رفض أو مشروط، أو بكمية محتجزة قبل الإفراج المخزني.'}
            </p>
            <button
              type="button"
              onClick={() => navigate('/quality/inspections')}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs self-start rounded-warm font-warm-label text-warm-label-sm text-light-warning transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-warning dark:text-dark-warning dark:focus-visible:ring-dark-warning"
            >
              <span>عرض الفحوصات</span>
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </button>
          </div>

          {/* Put-away remaining */}
          <div className="flex flex-col justify-between gap-gutter-md rounded-warm-md border border-light-info/50 bg-light-info-container/25 p-gutter-lg dark:border-dark-info/50 dark:bg-dark-info-container/25">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-warm-label text-warm-label-md text-light-info dark:text-dark-info">باقي التسكين</div>
                <div className="mt-1 font-warm-mono text-warm-headline-md font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface" dir="ltr">
                  {figure(grLoading, grFailed, () => alerts.shortfalls.length)}
                </div>
              </div>
              <PackageSearch className="h-6 w-6 shrink-0 text-light-info dark:text-dark-info" aria-hidden />
            </div>
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {grFailed
                ? 'تعذّر تحميل الاستلامات.'
                : alerts.shortfalls.length > 0
                  ? <>وحدات متبقية غير مُسكّنة: <span className="font-warm-mono" dir="ltr">{alerts.shortfallUnits}</span> في <span className="font-warm-mono" dir="ltr">{alerts.shortfalls.length}</span> استلام.</>
                  : 'كل الاستلامات المرحّلة تم تسكينها.'}
            </p>
            <button
              type="button"
              onClick={() => navigate('/procurement/goods-receipts')}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs self-start rounded-warm font-warm-label text-warm-label-sm text-light-info transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-info dark:text-dark-info dark:focus-visible:ring-dark-info"
            >
              <span>متابعة التسكين</span>
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>

        {/* Existing honesty notes, restyled (kept, not deleted). */}
        <div className="flex flex-col gap-1 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <p className="flex items-start gap-2 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <ReceiptText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>بطاقة التأخير الرابعة (أوامر متأخرة التسليم) معروضة أعلاه ضمن بطاقات القيم.</span>
          </p>
          <p className="flex items-start gap-2 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <ReceiptText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>الأعداد والقيم محسوبة من أحدث 200 سجل محمّل — افتح القوائم للأرقام الكاملة.</span>
          </p>
        </div>
      </section>
    </div>
  );
}
