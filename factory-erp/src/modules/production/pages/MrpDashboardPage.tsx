import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Boxes,
  CircleAlert,
  Clock,
  Crosshair,
  ExternalLink,
  History,
  Hourglass,
  Info,
  Loader2,
  PackageSearch,
  Play,
  ShoppingBag,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useMrpDashboard, useMrpRuns, useMrpResults, useMrpPlannedOrders, useRunMrp, useApprovePlannedOrder, useCancelPlannedOrder, useConvertToRequisition } from '../hooks/useMrp';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import type { MrpRun, MrpResult, MrpPlannedOrder } from '../../../types/firebase';
import { getMrpWarehouseLabel } from '../../../types/firebase/mrp';
import { useWarehousesMap } from '../../../hooks/useReferenceData';
import { warehouseOption } from '../../../lib/selectLabels';
import { arDateTime, fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

/**
 * C15 — every date in this file goes through the shared Arabic-locale
 * formatter, so a run date can never print Latin digits on one screen and
 * Arabic-Indic on another (the earlier bare `toLocaleDateString()` followed the
 * BROWSER locale).
 */
const arDate = (ms: number) => fmtDateShort(new Date(ms));

/* ── Warm control classes (mirrors the other redesigned screens) ─────────── */
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const cardShell =
  'overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

const sectionHeader =
  'flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container';

const sectionTitle = 'font-warm-headline text-warm-title-md';

const thClass =
  'whitespace-nowrap px-3 py-3 text-start font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant';
const thNumeric =
  'whitespace-nowrap px-3 py-3 text-end font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant';
const theadClass =
  'border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container';
const tbodyClass = 'divide-y divide-light-outline-variant dark:divide-dark-outline-variant';
const rowHover =
  'transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container/60';

const footerLink =
  'inline-flex items-center gap-1 font-warm-label text-warm-label-sm text-light-primary hover:underline dark:text-dark-primary';

const rowActionBase =
  'inline-flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-warm px-2.5 font-warm-label text-warm-label-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-50 dark:focus-visible:ring-dark-primary';
const rowActionOutline =
  'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container';
const rowActionPrimary =
  'bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container';
const rowActionDanger =
  'border border-light-error/40 text-light-error hover:bg-light-error-container/30 dark:border-dark-error/40 dark:text-dark-error dark:hover:bg-dark-error-container/20';

const dialogPanel =
  'grid grid-cols-1 gap-x-gutter-md gap-y-gutter-xs rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface sm:grid-cols-[auto_1fr] dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface';
const dialogDt = 'text-light-on-surface-variant dark:text-dark-on-surface-variant';
const dialogDd = 'min-w-0 break-words';

/* ── Warm status pills ──────────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (status is never conveyed by
 * colour alone); these classes only re-tone it into the warm palette.
 */
const successPill =
  'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container';
const warningPill =
  'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container';
const infoPill =
  'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container';
const neutralPill =
  'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';

const RUN_STATUS_PILL: Record<string, string> = {
  completed: successPill,
  running: infoPill,
  failed: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

const PLANNED_STATUS_PILL: Record<string, string> = {
  pending: warningPill,
  approved: infoPill,
  converted_to_pr: successPill,
  cancelled: neutralPill,
};

const DISPOSITION_PILL: Record<string, string> = {
  planned: warningPill,
  ordered: infoPill,
  fulfilled: successPill,
  ignored: neutralPill,
};

/* ── Local warm building blocks ──────────────────────────────────────────── */
function KpiCard({
  label,
  icon: Icon,
  iconClassName,
  value,
  valueClassName,
  hint,
}: {
  label: string;
  icon: LucideIcon;
  iconClassName?: string;
  value: ReactNode;
  valueClassName?: string;
  hint?: ReactNode;
}) {
  return (
    <article className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
      <div className="flex items-center justify-between gap-gutter-sm">
        <span className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{label}</span>
        <Icon className={cn('h-5 w-5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant', iconClassName)} aria-hidden="true" />
      </div>
      <div className={cn('font-warm-mono text-warm-headline-md font-semibold tabular-nums', valueClassName)}>
        {value}
      </div>
      {hint && (
        <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {hint}
        </div>
      )}
    </article>
  );
}

function MrpKpiSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="جارٍ تحميل مؤشرات تخطيط المتطلبات"
      className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 xl:grid-cols-4"
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
          <div className="h-7 w-28 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
          <div className="h-3 w-full animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
        </div>
      ))}
    </div>
  );
}

function MrpTableSkeleton({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div aria-busy="true" aria-label={label} className="flex flex-col gap-gutter-md p-gutter-lg">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-gutter-md">
          <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
          <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
          <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
          <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
        </div>
      ))}
    </div>
  );
}

function MrpErrorState({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
    >
      <CircleAlert className="h-9 w-9 text-light-error dark:text-dark-error" aria-hidden="true" />
      <div className="min-w-0">
        <h3 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">{title}</h3>
        <p className="mt-1 max-w-prose font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {message}
        </p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
      >
        إعادة المحاولة
      </button>
    </div>
  );
}

function MrpEmptyState({ icon: Icon, message }: { icon: LucideIcon; message: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-gutter-sm p-section text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="max-w-prose font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {message}
      </p>
    </div>
  );
}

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
      <div className="flex flex-col gap-gutter-md font-warm-body text-light-on-surface dark:text-dark-on-surface">
        <p className="text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          يقوم محرك تخطيط المتطلبات بتفكيك قوائم المواد لأوامر الإنتاج المفتوحة والمعتمدة، ومقارنتها بالأرصدة
          المتاحة حالياً في المستودعات لاقتراح أوامر الشراء اللازمة.
        </p>
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="mrp-scope-warehouse"
            className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface"
          >
            نطاق المستودع (اختياري)
          </label>
          <select
            id="mrp-scope-warehouse"
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            disabled={isRunning}
            aria-describedby="mrp-scope-hint"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
          >
            <option value="">كل المستودعات</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.code ? `${o.label} · ${o.code}` : o.label}
              </option>
            ))}
          </select>
        </div>
        <p id="mrp-scope-hint" className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          عند اختيار مستودع تُحسب الكميات المتوفرة والصافية مقابل رصيد ذلك المستودع فقط، ويُعرض النطاق على كل صف مخطط.
          اتركه فارغًا لحساب الإجمالي عبر كل المستودعات كما قبل.
        </p>
      </div>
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

  // `getRuns()` is ordered by createdAt desc, so the first row is the latest run.
  const latestRun = runs?.[0];
  const latestRunDate = summary?.lastRunAt ?? latestRun?.startedAt;
  const selectedRun = runs?.find((r: MrpRun) => r.id === selectedRunId);
  const selectedScope = selectedRun ? getMrpWarehouseLabel(selectedRun) : null;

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
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {runDialogOpen && (
        <MrpRunDialog
          onClose={() => setRunDialogOpen(false)}
          onRun={handleRunMrp}
          isRunning={runMrpMutation.isPending}
        />
      )}

      {/* Page header + primary action */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            لوحة التحكم - تخطيط المتطلبات
          </h1>
          <p className="mt-gutter-xs max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تشغيل تخطيط متطلبات المواد من أوامر الإنتاج المفتوحة، تحليل النقص، وإدارة أوامر الشراء المخططة
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setRunDialogOpen(true)}
            disabled={runMrpMutation.isPending}
            className={headerPrimary}
          >
            {runMrpMutation.isPending ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-5 w-5" aria-hidden="true" />
            )}
            <span>{runMrpMutation.isPending ? 'جاري تشغيل تخطيط المواد...' : 'تشغيل تخطيط المواد'}</span>
          </button>
        )}
      </header>

      {/* Four KPI cards */}
      <section aria-label="مؤشرات تخطيط المتطلبات" className="flex flex-col gap-gutter-md">
        {summaryLoading ? (
          <MrpKpiSkeleton />
        ) : summaryError ? (
          /* A failed summary read used to fall through the `summary &&` guard and
             make the whole KPI grid disappear with no explanation — the page then
             looked like a factory that had never run MRP. */
          <MrpErrorState
            title="تعذّر تحميل ملخص تخطيط المواد"
            message={toUserMessage(summaryError, { fallback: 'الأرقام أدناه غير محدّثة.' })}
            onRetry={() => { void refetchSummary(); }}
          />
        ) : summary ? (
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label="آخر تشغيل"
              icon={Clock}
              iconClassName="text-light-primary dark:text-dark-primary"
              value={
                latestRun?.runNumber
                  ? <bdi dir="ltr">{latestRun.runNumber}</bdi>
                  : latestRunDate
                    ? <bdi dir="ltr">{arDateTime(latestRunDate)}</bdi>
                    : 'لم يُشغَّل بعد'
              }
              valueClassName="font-warm-mono text-warm-title-lg font-semibold tabular-nums"
              hint={
                latestRunDate ? (
                  <span className="inline-flex flex-wrap items-center gap-1">
                    <bdi dir="ltr">{arDateTime(latestRunDate)}</bdi>
                    {latestRun && (
                      <>
                        <span aria-hidden="true">·</span>
                        <StatusBadge status={latestRun.status} className={RUN_STATUS_PILL[latestRun.status] ?? ''} />
                      </>
                    )}
                  </span>
                ) : (
                  'لا يوجد تشغيل مسجّل بعد'
                )
              }
            />
            <KpiCard
              label="أوامر مخططة معلقة"
              icon={Hourglass}
              iconClassName="text-light-warning dark:text-dark-warning"
              value={<bdi dir="ltr">{fmtNum(summary.pendingPlannedOrders)}</bdi>}
              hint="بانتظار الموافقة أو التحويل لطلب شراء"
            />
            <KpiCard
              label="تكلفة النقص الإجمالية"
              icon={Wallet}
              iconClassName="text-light-error dark:text-dark-error"
              value={<bdi dir="ltr">{fmtCurrency(summary.totalShortageCost)}</bdi>}
              valueClassName="font-warm-mono text-warm-headline-md font-semibold tabular-nums text-light-error dark:text-dark-error"
              hint="إجمالي تكلفة المكونات الناقصة"
            />
            <KpiCard
              label="عناصر مخزون منخفض"
              icon={Boxes}
              iconClassName="text-light-info dark:text-dark-info"
              value={<bdi dir="ltr">{fmtNum(summary.lowStockItems)}</bdi>}
              hint="مكونات دون حد الأمان المطلوب"
            />
          </div>
        ) : null}
      </section>

      {/* MRP runs history */}
      <section aria-label="سجل تشغيل تخطيط المواد" className={cardShell}>
        <div className={sectionHeader}>
          <div className="flex items-center gap-gutter-sm">
            <History className="h-5 w-5 text-light-primary dark:text-dark-primary" aria-hidden="true" />
            <h2 className={sectionTitle}>سجل تشغيل تخطيط المواد</h2>
          </div>
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            اختر تشغيلاً لعرض متطلبات المكونات وأوامر الشراء المخططة
          </span>
        </div>
        {runsLoading ? (
          <MrpTableSkeleton label="جارٍ تحميل سجل تشغيلات تخطيط المواد" />
        ) : runsError ? (
          <div className="p-gutter-md">
            <MrpErrorState
              title="تعذّر تحميل سجل تشغيلات تخطيط المواد"
              message={toUserMessage(runsError, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
              onRetry={() => { void refetchRuns(); }}
            />
          </div>
        ) : runs && runs.length > 0 ? (
          /* B32 (critical): this table was the ONE hand-rolled table on the page
             with neither an `overflow-x-auto` wrapper nor a `min-w` — the two
             tables below it had the wrapper. With only `w-full` the browser
             COMPRESSES eight columns to fit the 272px content box rather than
             scrolling, so every value wrapped mid-word. */
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-right">
              <thead className={theadClass}>
                <tr>
                  <th scope="col" className={thClass}>رقم التشغيل</th>
                  <th scope="col" className={thClass}>الحالة</th>
                  <th scope="col" className={thClass}>النطاق</th>
                  <th scope="col" className={thNumeric}>الأوامر</th>
                  <th scope="col" className={thNumeric}>المكونات</th>
                  <th scope="col" className={thNumeric}>النقص</th>
                  <th scope="col" className={thNumeric}>أوامر مخططة</th>
                  <th scope="col" className={cn(thClass, 'text-end')}>إجراءات</th>
                </tr>
              </thead>
              <tbody className={tbodyClass}>
                {runs.map((run: MrpRun) => {
                  const isSelected = selectedRunId === run.id;
                  return (
                    <tr
                      key={run.id}
                      onClick={() => setSelectedRunId(run.id)}
                      className={cn(
                        'cursor-pointer',
                        isSelected
                          ? 'bg-light-surface-container-low dark:bg-dark-surface-container'
                          : rowHover,
                      )}
                    >
                      <td className="whitespace-nowrap px-3 py-3 font-warm-mono text-warm-mono-md font-semibold">
                        <div className="flex items-center gap-2">
                          {isSelected && (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-light-primary dark:bg-dark-primary" aria-hidden="true" />
                          )}
                          <bdi dir="ltr">{run.runNumber}</bdi>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <StatusBadge status={run.status} className={RUN_STATUS_PILL[run.status] ?? ''} />
                      </td>
                      <td className="px-3 py-3 font-warm-body text-warm-body-md">
                        {getMrpWarehouseLabel(run) ?? 'كل المستودعات'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                        <bdi dir="ltr">{fmtNum(run.productionOrdersProcessed)}</bdi>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                        <bdi dir="ltr">{fmtNum(run.componentsAnalyzed)}</bdi>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                        {/* D: `text-red-600` had no `dark:` pair while the positive
                            branch beside it uses a paired emerald — the two
                            criticality colours behaved differently in dark theme. */}
                        <span
                          className={cn(
                            'font-warm-mono tabular-nums',
                            run.shortagesFound > 0 && 'font-semibold text-light-error dark:text-dark-error',
                          )}
                        >
                          <bdi dir="ltr">{fmtNum(run.shortagesFound)}</bdi>
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                        <bdi dir="ltr">{fmtNum(run.plannedOrdersGenerated)}</bdi>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-end">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setSelectedRunId(run.id); }}
                          className={cn(
                            rowActionBase,
                            'min-h-[36px] px-3',
                            isSelected
                              ? 'border border-light-primary bg-light-surface-container-lowest text-light-primary dark:border-dark-primary dark:bg-dark-surface-container dark:text-dark-primary'
                              : rowActionOutline,
                          )}
                        >
                          {isSelected ? 'محدد حالياً' : 'عرض التفاصيل'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <MrpEmptyState icon={History} message='لا توجد تشغيلات لتخطيط المواد بعد. انقر "تشغيل تخطيط المواد" للبدء.' />
        )}
      </section>

      {/* Selected run details */}
      {selectedRunId && (
        <div className="flex flex-col gap-gutter-lg">
          {/* Scope banner */}
          {selectedRun && (
          <section
            aria-label="نطاق التشغيل المحدد"
            className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-primary/30 bg-light-primary-container/35 p-gutter-md dark:border-dark-primary/30 dark:bg-dark-primary-container/25"
          >
            <div className="flex items-start gap-gutter-sm sm:items-center">
              <Crosshair className="mt-0.5 h-[22px] w-[22px] shrink-0 text-light-primary sm:mt-0 dark:text-dark-primary" aria-hidden="true" />
              <div className="min-w-0">
                <div className="font-warm-label text-warm-label-lg text-light-on-surface dark:text-dark-on-surface">
                  التشغيل المحدد:{' '}
                  <bdi dir="ltr" className="font-warm-mono">{selectedRun.runNumber}</bdi>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <span>النطاق: {selectedScope ?? 'كل المستودعات'}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    تاريخ التشغيل: <bdi dir="ltr">{arDateTime(selectedRun.startedAt)}</bdi>
                  </span>
                </div>
                {selectedScope && (
                  <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    حُسبت الكميات المتوفرة والصافية مقابل رصيد هذا المستودع فقط.
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <StatusBadge status={selectedRun.status} className={RUN_STATUS_PILL[selectedRun.status] ?? ''} />
              <span className="rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-3 py-1 font-warm-label text-warm-label-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                <bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtNum(selectedRun.productionOrdersProcessed)}</bdi>{' '}
                أوامر إنتاج
                <span aria-hidden="true"> · </span>
                <bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtNum(selectedRun.componentsAnalyzed)}</bdi>{' '}
                مكونات
                <span aria-hidden="true"> · </span>
                <bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtNum(selectedRun.shortagesFound)}</bdi>{' '}
                حالات نقص
              </span>
            </div>
          </section>
          )}

          {/* Component requirements */}
          <section aria-label="متطلبات المكونات" className={cardShell}>
            <div className={sectionHeader}>
              <div className="flex items-center gap-gutter-sm">
                <PackageSearch className="h-5 w-5 text-light-secondary dark:text-dark-secondary" aria-hidden="true" />
                <h2 className={sectionTitle}>متطلبات المكونات</h2>
              </div>
              <Link to="/inventory/stock-levels" className={footerLink}>
                <span>مراجعة أرصدة المخزون</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
            {resultsLoading ? (
              <MrpTableSkeleton label="جارٍ تحميل متطلبات المكونات" />
            ) : resultsError ? (
              /* A failed read rendered the same "لا توجد نتائج مكونات" as a run
                 that genuinely found nothing — the exact false negative the
                 query cache's own docs call out. */
              <div className="p-gutter-md">
                <MrpErrorState
                  title="تعذّر تحميل متطلبات المكونات"
                  message={toUserMessage(resultsError, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
                  onRetry={() => { void refetchResults(); }}
                />
              </div>
            ) : results && results.length > 0 ? (
              <>
                <div className="w-full overflow-x-auto">
                  {/* E4: the wrapper existed but there was no `min-w`, so `w-full`
                      alone let the browser compress nine columns instead of
                      scrolling. A minimum below the wrapper is what makes the
                      horizontal scroller do what it exists for. */}
                  <table className="w-full min-w-[900px] border-collapse text-right">
                    <thead className={theadClass}>
                      <tr>
                        <th scope="col" className={thClass}>المكون</th>
                        <th scope="col" className={thNumeric}>الاحتياج الإجمالي</th>
                        <th scope="col" className={thNumeric}>المتوفر</th>
                        <th scope="col" className={thNumeric}>الاحتياج الصافي</th>
                        <th scope="col" className={thNumeric}>الكمية المقترحة</th>
                        <th scope="col" className={thNumeric}>تكلفة الوحدة (من BOM)</th>
                        <th scope="col" className={thNumeric}>مهلة التوريد</th>
                        <th scope="col" className={thNumeric}>تكلفة النقص</th>
                        <th scope="col" className={thClass}>الحالة</th>
                      </tr>
                    </thead>
                    <tbody className={tbodyClass}>
                      {results.map((r: MrpResult) => (
                        <tr key={r.id} className={rowHover}>
                          <td className="px-3 py-3">
                            <div className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
                              {r.productName || r.productCode}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2">
                              {r.productName ? (
                                <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">
                                  {r.productCode}
                                </span>
                              ) : null}
                              <span className="text-light-outline-variant dark:text-dark-outline-variant" aria-hidden="true">|</span>
                              <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                أمر الإنتاج:{' '}
                                {r.productionOrderId ? (
                                  <Link to={`/production/orders/${r.productionOrderId}`} className="text-light-primary hover:underline dark:text-dark-primary">
                                    <bdi dir="ltr">{r.orderNumber}</bdi>
                                  </Link>
                                ) : (
                                  <bdi dir="ltr">{r.orderNumber}</bdi>
                                )}
                              </span>
                            </div>
                          </td>
                          {/* D21: every quantity / money / lead-time cell gets
                              `text-end tabular-nums whitespace-nowrap`, and the
                              figure+unit pair is isolated in `<bdi dir="ltr">` so
                              the neutral space between a Latin numeral and an
                              Arabic unit word cannot migrate across the run. */}
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                            <bdi dir="ltr">{r.grossRequirement.toFixed(1)} {r.unit}</bdi>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                            <Link to={`/inventory/stock-levels?productId=${r.productId}`} className="text-light-primary hover:underline dark:text-dark-primary">
                              <bdi dir="ltr">{r.availableStock.toFixed(1)} {r.unit}</bdi>
                            </Link>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md font-medium tabular-nums">
                            <span className={r.netRequirement > 0 ? 'text-light-error dark:text-dark-error' : 'text-light-success dark:text-dark-success'}>
                              <bdi dir="ltr">{r.netRequirement.toFixed(1)} {r.unit}</bdi>
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                            <bdi dir="ltr">{r.suggestedOrderQuantity} {r.unit}</bdi>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums" title="سعر الوحدة من قائمة المواد (BOM)">
                            <bdi dir="ltr">{fmtCurrency(r.unitCost)}</bdi>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                            <bdi dir="ltr">{r.leadTimeDays} يوم</bdi>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                            <span className={r.shortageCost > 0 ? 'font-semibold text-light-error dark:text-dark-error' : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'}>
                              <bdi dir="ltr">{fmtCurrency(r.shortageCost)}</bdi>
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            {/* The badge alone. It used to be followed by this
                                page's own Arabic gloss in brackets, so the same
                                state read as two labels at once — and while the
                                badge had no mapping it rendered the raw English
                                enum, giving `⚠ fulfilled (مُلبّى)`. One label per
                                state; the legend below explains what they mean. */}
                            <StatusBadge status={r.disposition} className={DISPOSITION_PILL[r.disposition] ?? ''} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* Results legend (mockup footer + the existing disposition legend) */}
                <footer className="flex flex-wrap items-center gap-x-gutter-lg gap-y-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-light-error dark:bg-dark-error" aria-hidden="true" />
                    <span>احتياج صافي موجب (نقص يتطلب توريداً)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-light-success dark:bg-dark-success" aria-hidden="true" />
                    <span>احتياج صافي صفر (الرصيد المتاح يغطي الطلب)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Info className="h-4 w-4 shrink-0 text-light-primary dark:text-dark-primary" aria-hidden="true" />
                    <span>تُحسب الكمية المقترحة بمراعاة الحد الأدنى للطلب ومضاعفات التعبئة.</span>
                  </div>
                  <p className="w-full">
                    الحالة: مخطط = بانتظار الشراء • تم الطلب = أُدرج في أمر مخطط • مُلبّى = تم تأمين الكمية • مُتجاهَل = مستبعد من الخطة.
                  </p>
                </footer>
              </>
            ) : (
              <MrpEmptyState icon={PackageSearch} message="لا توجد نتائج مكونات لهذا التشغيل." />
            )}
          </section>

          {/* Planned purchase orders */}
          <section aria-label="أوامر الشراء المخططة" className={cardShell}>
            <div className={sectionHeader}>
              <div className="flex items-center gap-gutter-sm">
                <ShoppingBag className="h-5 w-5 text-light-primary dark:text-dark-primary" aria-hidden="true" />
                <h2 className={sectionTitle}>أوامر الشراء المخططة</h2>
              </div>
              <Link to="/procurement/purchase-orders" className={footerLink}>
                <span>قائمة أوامر الشراء</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
            {plannedLoading ? (
              <MrpTableSkeleton label="جارٍ تحميل أوامر الشراء المخططة" />
            ) : plannedError ? (
              <div className="p-gutter-md">
                <MrpErrorState
                  title="تعذّر تحميل أوامر الشراء المخططة"
                  message={toUserMessage(plannedError, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
                  onRetry={() => { void refetchPlanned(); }}
                />
              </div>
            ) : plannedOrders && plannedOrders.length > 0 ? (
              <div className="w-full overflow-x-auto">
                {/* E4: 12 columns is the widest table on the page — at 320px a
                    `w-full` table without a minimum gives ~25px per column and
                    every money figure breaks mid-number. */}
                <table className="w-full min-w-[1100px] border-collapse text-right">
                  <thead className={theadClass}>
                    <tr>
                      <th scope="col" className={thClass}>رقم الأمر</th>
                      <th scope="col" className={thClass}>المنتج</th>
                      <th scope="col" className={thClass}>المورد</th>
                      <th scope="col" className={cn(thClass, 'hidden xl:table-cell')}>المستودع</th>
                      <th scope="col" className={thNumeric}>الكمية</th>
                      <th scope="col" className={cn(thNumeric, 'hidden lg:table-cell')}>تكلفة الوحدة</th>
                      <th scope="col" className={thNumeric}>التكلفة الإجمالية</th>
                      <th scope="col" className={cn(thNumeric, 'hidden md:table-cell')}>مدة التسليم</th>
                      <th scope="col" className={thNumeric}>مطلوب بحلول</th>
                      <th scope="col" className={thClass}>الحالة</th>
                      <th scope="col" className={thClass}>طلب الشراء</th>
                      <th scope="col" className={cn(thClass, 'sticky left-0 border-r border-light-outline-variant bg-light-surface-container text-end dark:border-dark-outline-variant dark:bg-dark-surface-container')}>إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className={tbodyClass}>
                    {plannedOrders.map((po: MrpPlannedOrder) => {
                      const hasActions = canProcure && (po.status === 'pending' || po.status === 'approved');
                      return (
                        <tr key={po.id} className={rowHover}>
                          <td className="whitespace-nowrap px-3 py-3">
                            <div className="font-warm-mono text-warm-mono-md font-semibold">
                              <bdi dir="ltr">{po.orderNumber}</bdi>
                            </div>
                            {po.sourceOrderIds.length > 0 && (
                              <div className="mt-0.5 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                أوامر المصدر ({po.sourceOrderIds.length}):{' '}
                                {po.sourceOrderIds.map((id, i) => (
                                  <span key={id}>
                                    {i > 0 && '، '}
                                    <Link to={`/production/orders/${id}`} title={id} className="text-light-primary hover:underline dark:text-dark-primary">
                                      أمر {i + 1}
                                    </Link>
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
                              {po.productName}
                            </div>
                            <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">
                              {po.productCode}
                            </span>
                          </td>
                          <td className="px-3 py-3 font-warm-body text-warm-body-md" title={po.supplierId ?? ''}>
                            {po.supplierName ?? '—'}
                          </td>
                          <td className="hidden px-3 py-3 font-warm-body text-warm-body-sm text-light-on-surface-variant xl:table-cell dark:text-dark-on-surface-variant">
                            {getMrpWarehouseLabel(po) ?? '—'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                            <bdi dir="ltr">{po.quantity} {po.unit}</bdi>
                          </td>
                          <td className="hidden whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums lg:table-cell">
                            <bdi dir="ltr">{fmtCurrency(po.unitCost)}</bdi>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md font-semibold tabular-nums">
                            <bdi dir="ltr">{fmtCurrency(po.totalCost)}</bdi>
                          </td>
                          <td className="hidden whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums md:table-cell">
                            <bdi dir="ltr">{po.leadTimeDays} يوم</bdi>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                            {arDate(po.requiredByDate.seconds * 1000)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <StatusBadge status={po.status} className={PLANNED_STATUS_PILL[po.status] ?? ''} />
                          </td>
                          <td className="px-3 py-3">
                            {po.prNumber && po.purchaseRequisitionId ? (
                              <Link
                                to={`/procurement/requisitions?search=${encodeURIComponent(po.prNumber)}`}
                                className="font-warm-mono text-warm-mono-md text-light-primary hover:underline dark:text-dark-primary"
                                dir="ltr"
                              >
                                {po.prNumber}
                              </Link>
                            ) : (
                              <span className="font-warm-mono text-warm-mono-md text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
                            )}
                          </td>
                          <td className="sticky left-0 whitespace-nowrap border-r border-light-outline-variant bg-light-surface-container-lowest px-3 py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                            {/* E11: three inline buttons ≈246px in one cell made
                                the actions column the widest thing in the table.
                                `flex-wrap` lets them reflow into the pinned
                                actions column instead of widening the whole
                                table; `whitespace-nowrap` keeps each Arabic label
                                intact. */}
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {po.status === 'pending' && canProcure && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setConfirm({ kind: 'approve', order: po })}
                                    disabled={approveMutation.isPending}
                                    className={cn(rowActionBase, rowActionOutline)}
                                  >
                                    موافقة
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirm({ kind: 'convert', order: po })}
                                    disabled={convertMutation.isPending}
                                    className={cn(rowActionBase, rowActionPrimary)}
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
                              {po.status === 'pending' && canProcure && (
                                <button
                                  type="button"
                                  onClick={() => setConfirm({ kind: 'cancel', order: po })}
                                  disabled={cancelMutation.isPending}
                                  className={cn(rowActionBase, rowActionDanger)}
                                >
                                  إلغاء
                                </button>
                              )}
                              {po.status === 'approved' && canProcure && (
                                <button
                                  type="button"
                                  onClick={() => setConfirm({ kind: 'convert', order: po })}
                                  disabled={convertMutation.isPending}
                                  className={cn(rowActionBase, rowActionPrimary)}
                                >
                                  تحويل إلى طلب شراء
                                </button>
                              )}
                              {!hasActions && canProcure && (
                                <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  مغلق
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <MrpEmptyState icon={ShoppingBag} message="لا توجد أوامر مخططة لهذا التشغيل." />
            )}
          </section>
        </div>
      )}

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
          <dl className={dialogPanel}>
            {plannedTargetRows(confirm.order).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className={dialogDt}>{label}</dt>
                <dd className={dialogDd}>
                  <bdi dir="ltr">{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </ConfirmDialog>
      )}
    </div>
  );
}
