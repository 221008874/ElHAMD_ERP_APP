import { Link, useNavigate } from 'react-router-dom';
import { useMaintenanceMetrics } from '../hooks/useMaintenance';
import { useAuthStore } from '../../../stores/authStore';
import { fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

// C15 — every numeric/date render in this module goes through the shared
// Arabic-locale formatter, so a figure can never print Latin digits here and
// Arabic-Indic in `DepreciationSchedulePage` (or vice versa). The earlier
// module-local copies called `toLocaleString()` with no locale argument, so
// they followed the browser default.
const arNumber = (value: number) => fmtNum(value);

// Build a pre-filtered list URL: the list pages read `?search=` (space-separated
// tokens, OR-matched) into their search state — navigation/display only. The
// identity lists are bounded slices of the metrics, so a card whose slice is
// shorter than its count says so on the card rather than linking to a search
// that quietly covers fewer orders than the number beside it.
function searchFor(base: string, tokens: string[]): string {
  const picked = tokens.filter(Boolean);
  if (picked.length === 0) return base;
  return `${base}?search=${encodeURIComponent(picked.join(' '))}`;
}

function sliceHint(shown: number, total: number): string | undefined {
  return total > shown ? `يعرض ${shown} من ${total}` : undefined;
}

function formatScheduledDate(ts: unknown): string {
  try {
    const d =
      ts != null && typeof (ts as { toDate?: () => Date }).toDate === 'function'
        ? (ts as { toDate: () => Date }).toDate()
        : new Date(ts as string | number | Date);
    return fmtDateShort(d);
  } catch {
    return '—';
  }
}

// ── Warm design primitives ───────────────────────────────────────────────────

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'primary' | 'secondary';

const valueTone: Record<Tone, string> = {
  neutral: 'text-light-on-surface dark:text-dark-on-surface',
  info: 'text-light-info dark:text-dark-info',
  success: 'text-light-success dark:text-dark-success',
  warning: 'text-light-warning dark:text-dark-warning',
  error: 'text-light-error dark:text-dark-error',
  primary: 'text-light-primary dark:text-dark-primary',
  secondary: 'text-light-secondary dark:text-dark-secondary',
};

const containerTone: Record<Tone, string> = {
  neutral:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  success:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  warning:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  error:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  primary:
    'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
  secondary:
    'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
};

const cardTone: Record<Tone, string> = {
  neutral:
    'border-light-outline-variant bg-light-surface-container-lowest hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:hover:border-dark-primary',
  info: 'border-light-info/40 bg-light-info-container/15 hover:border-light-info dark:border-dark-info/40 dark:bg-dark-info-container/15 dark:hover:border-dark-info',
  success:
    'border-light-success/40 bg-light-success-container/15 hover:border-light-success dark:border-dark-success/40 dark:bg-dark-success-container/15 dark:hover:border-dark-success',
  warning:
    'border-light-warning/40 bg-light-warning-container/20 hover:border-light-warning dark:border-dark-warning/40 dark:bg-dark-warning-container/20 dark:hover:border-dark-warning',
  error:
    'border-light-error/40 bg-light-error-container/20 hover:border-light-error dark:border-dark-error/40 dark:bg-dark-error-container/20 dark:hover:border-dark-error',
  primary:
    'border-light-primary/40 bg-light-primary-container/10 hover:border-light-primary dark:border-dark-primary/40 dark:bg-dark-primary-container/10 dark:hover:border-dark-primary',
  secondary:
    'border-light-secondary/40 bg-light-secondary-container/20 hover:border-light-secondary dark:border-dark-secondary/40 dark:bg-dark-secondary-container/20 dark:hover:border-dark-secondary',
};

function PlusIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function AssetIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function CalendarRepeatIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M8 2v4M16 2v4M3 10h18" />
      <path d="m17 15-3 3-3-3" />
      <path d="M14 18v-6" />
    </svg>
  );
}

function SettingsSuggestIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

function CalculatorIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="2" width="16" height="20" rx="2" />
      <line x1="8" y1="6" x2="16" y2="6" />
      <line x1="8" y1="11" x2="8" y2="11.01" />
      <line x1="12" y1="11" x2="12" y2="11.01" />
      <line x1="16" y1="11" x2="16" y2="11.01" />
      <line x1="8" y1="15" x2="8" y2="15.01" />
      <line x1="12" y1="15" x2="12" y2="15.01" />
      <line x1="16" y1="15" x2="16" y2="15.01" />
      <line x1="8" y1="19" x2="8" y2="19.01" />
      <line x1="12" y1="19" x2="12" y2="19.01" />
      <line x1="16" y1="19" x2="16" y2="19.01" />
    </svg>
  );
}

function ClipboardListIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="8" y="2" width="8" height="4" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M9 12h6M9 16h6" />
    </svg>
  );
}

function ErrorIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-light-error dark:text-dark-error">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

export default function MaintenanceDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: metrics, isLoading, error, refetch } = useMaintenanceMetrics();
  const canWrite = hasPermission('assets:write');

  const downAssets = metrics?.downAssets ?? [];
  const openItems = metrics?.openWorkOrderItems ?? [];
  const overdueItems = metrics?.overdueWorkOrderItems ?? [];
  const overdueIds = new Set(overdueItems.map((w) => w.id));
  const openNonOverdue = openItems.filter((w) => !overdueIds.has(w.id));

  const cards = metrics
    ? [
        { label: 'أصول نشطة', value: metrics.activeAssets, tone: 'success' as Tone, hint: `من إجمالي ${metrics.totalAssets}` },
        { label: 'أصول قيد الصيانة', value: metrics.assetsInMaintenance, tone: 'warning' as Tone, hint: `من إجمالي ${metrics.totalAssets}` },
        { label: 'أصول متوقفة', value: metrics.assetsDown, tone: 'error' as Tone, hint: `من إجمالي ${metrics.totalAssets}`, to: searchFor('/assets/list', downAssets.map((a) => a.assetTag)) },
        {
          label: 'أوامر عمل مفتوحة', value: metrics.openWorkOrders, tone: 'info' as Tone,
          hint: [
            `منها ${metrics.overdueWorkOrders} متأخرة`,
            sliceHint(openItems.length, metrics.openWorkOrders),
          ].filter(Boolean).join(' · '),
          to: searchFor('/assets/work-orders', openItems.map((w) => w.workOrderNumber)),
        },
        {
          label: 'أوامر عمل متأخرة', value: metrics.overdueWorkOrders, tone: 'error' as Tone,
          hint: sliceHint(overdueItems.length, metrics.overdueWorkOrders),
          to: searchFor('/assets/work-orders', overdueItems.map((w) => w.workOrderNumber)),
        },
        { label: 'التوفر', value: `${metrics.availability}%`, tone: 'secondary' as Tone, hint: `ساعات توقف مسجلة ${metrics.downtimeHours}h خلال ${metrics.costPeriod}` },
        { label: 'متوسط الزمن بين الأعطال (MTBF)', value: `${metrics.mtbf}h`, tone: 'info' as Tone, hint: metrics.mtbfSampleSize > 0 ? `من ${metrics.mtbfSampleSize} فترة بين الأعطال` : 'لا توجد أعطال متكررة كافية' },
        { label: 'متوسط زمن الإصلاح (MTTR)', value: `${metrics.mttr}h`, tone: 'warning' as Tone, hint: undefined },
        { label: 'نسبة الوقاية', value: `${metrics.preventiveRatio}%`, tone: 'primary' as Tone, hint: undefined },
        // Period per MaintenanceMetrics docs ("total maintenance cost this month"); currency + period now come with the payload.
        { label: 'التكلفة الشهرية', value: `${arNumber(metrics.monthlyCost)} ${metrics.costCurrency}`, tone: 'neutral' as Tone, hint: `هذا الشهر (${metrics.costPeriod})` },
      ]
    : [];

  const availabilityPct = metrics ? Math.min(100, Math.max(0, metrics.availability)) : 0;

  const quickLinks = [
    { title: 'سجل الأصول', description: 'إدارة المعدات وحالتها.', to: '/assets/list', Icon: AssetIcon, tone: 'primary' as Tone },
    { title: 'خطط الصيانة الوقائية', description: 'الجداول الزمنية والعدادات.', to: '/assets/maintenance-plans', Icon: CalendarRepeatIcon, tone: 'secondary' as Tone },
    { title: 'قطع الغيار', description: 'مراقبة الحد الأدنى وإعادة الطلب.', to: '/assets/spare-parts', Icon: SettingsSuggestIcon, tone: 'warning' as Tone },
    { title: 'جدول الإهلاك', description: 'ترحيل وعكس قيود الإهلاك.', to: '/assets/depreciation', Icon: CalculatorIcon, tone: 'info' as Tone },
  ];

  return (
    <div
      dir="rtl"
      className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface"
    >
      {/* Error banner with retry */}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-error/50 bg-light-error-container/35 p-gutter-md dark:border-dark-error/50 dark:bg-dark-error-container/25"
        >
          <div className="flex items-start gap-gutter-sm">
            <ErrorIcon />
            <div>
              <div className="font-warm-label text-warm-label-md text-light-on-error-container dark:text-dark-on-error-container">خطأ في تحميل مؤشرات الصيانة</div>
              <div className="font-warm-body text-warm-body-sm text-light-on-error-container/85 dark:text-dark-on-error-container/85">
                {toUserMessage(error, { fallback: 'تعذّر تحميل لوحة الصيانة.' })}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { void refetch(); }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-sm text-light-on-error transition-colors hover:bg-light-error/90 dark:bg-dark-error dark:text-dark-on-error dark:hover:bg-dark-error/90"
          >
            حاول مرة أخرى
          </button>
        </div>
      )}

      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">ملخص الأصول والصيانة</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">مؤشرات التوفر، الاعتمادية (MTBF/MTTR)، خطط الوقاية وأوامر العمل الجارية</p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => navigate('/assets/list')}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              <PlusIcon />
              <span>سجل الأصول</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/assets/work-orders')}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
            >
              أوامر العمل
            </button>
            <button
              type="button"
              onClick={() => navigate('/assets/spare-parts')}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
            >
              قطع الغيار
            </button>
          </div>
        )}
      </div>

      {isLoading ? (
        <section aria-busy="true" aria-label="جارٍ تحميل مؤشرات الصيانة" className="grid grid-cols-2 gap-gutter-md sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="h-3 w-20 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              <div className="h-6 w-12 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
            </div>
          ))}
        </section>
      ) : !metrics ? (
        error ? null : (
          <p className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
            لا توجد مؤشرات صيانة لعرضها.
          </p>
        )
      ) : (
        <>
          {/* 10 KPI cards. Grid rhythm: 2 and 5 both divide 10 evenly, so there
              is no orphan card at any breakpoint. */}
          <section aria-label="مؤشرات الأصول والصيانة" className="grid grid-cols-2 gap-gutter-md sm:grid-cols-3 lg:grid-cols-5">
            {cards.map((card) => {
              const body = (
                <>
                  <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{card.label}</span>
                  <span className={cn('font-warm-mono text-warm-headline-md tabular-nums', valueTone[card.tone])}>
                    <bdi dir="ltr">{card.value}</bdi>
                  </span>
                  {card.hint && (
                    <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{card.hint}</span>
                  )}
                </>
              );
              const shared = cn(
                'flex min-h-[44px] flex-col gap-1 rounded-warm-md border p-gutter-md text-start transition-colors',
                cardTone[card.tone],
              );
              return 'to' in card && card.to ? (
                <button
                  key={card.label}
                  type="button"
                  onClick={() => navigate(card.to as string)}
                  className={shared}
                  title="عرض القائمة المصفاة"
                >
                  {body}
                </button>
              ) : (
                <div key={card.label} className={shared}>
                  {body}
                </div>
              );
            })}
          </section>

          {/* 3 reliability panels (MTBF, MTTR, Availability) */}
          <section aria-label="مؤشرات الاعتمادية" className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
            <div className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="flex items-center justify-between gap-2">
                <h2 className="min-w-0 truncate font-warm-headline text-warm-title-md">متوسط الوقت بين الأعطال (MTBF)</h2>
                <span className={cn('shrink-0 rounded-full px-2 py-0.5 font-warm-mono text-warm-mono-sm', containerTone.info)}>
                  {metrics.mtbfSampleSize > 0 ? <><bdi dir="ltr">{metrics.mtbfSampleSize}</bdi> فترة</> : 'لا عينات'}
                </span>
              </div>
              <div className="font-warm-mono text-warm-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface" dir="ltr">{metrics.mtbf} hrs</div>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                متوسط الفارق الزمني بين الأعطال التصحيحية المتتالية لنفس الأصل
                {metrics.mtbfSampleSize > 0 ? ` (${metrics.mtbfSampleSize} فترة)` : ' — لا توجد فترات كافية بعد'}.
              </p>
            </div>

            <div className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="flex items-center justify-between gap-2">
                <h2 className="min-w-0 truncate font-warm-headline text-warm-title-md">متوسط زمن الإصلاح (MTTR)</h2>
                <span className={cn('shrink-0 rounded-full px-2 py-0.5 font-warm-mono text-warm-mono-sm', containerTone.warning)}>
                  <bdi dir="ltr">{metrics.costPeriod}</bdi>
                </span>
              </div>
              <div className="font-warm-mono text-warm-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface" dir="ltr">{metrics.mttr} hrs</div>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">متوسط ساعات التوقف المسجلة لأوامر العمل التصحيحية خلال {metrics.costPeriod}.</p>
            </div>

            <div className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="flex items-center justify-between gap-2">
                <h2 className="min-w-0 truncate font-warm-headline text-warm-title-md">جاهزية المعدات (Availability)</h2>
                <span className={cn('shrink-0 rounded-full px-2 py-0.5 font-warm-mono text-warm-mono-sm', containerTone.secondary)}>
                  <bdi dir="ltr">{metrics.availability}%</bdi>
                </span>
              </div>
              <div className="font-warm-mono text-warm-headline-lg tabular-nums text-light-secondary dark:text-dark-secondary" dir="ltr">{metrics.availability}%</div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high">
                <div className="h-full bg-light-secondary transition-all dark:bg-dark-secondary" style={{ width: `${availabilityPct}%` }} aria-hidden="true" />
              </div>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                ساعات التوقف المسجلة ({metrics.downtimeHours}) مطروحة من ساعات الأسطول القابل للتشغيل خلال {metrics.costPeriod}.
              </p>
            </div>
          </section>

          {/* 3 drill-down lists */}
          <section aria-label="قوائم التفصيل" className="grid grid-cols-1 gap-gutter-md lg:grid-cols-3">
            {/* Down assets */}
            <div className="flex flex-col gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-surface-container-lowest p-gutter-md dark:border-dark-error/40 dark:bg-dark-surface-container-low">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">أصول متوقفة</h3>
                <span className={cn('rounded-full px-2 py-0.5 font-warm-mono text-warm-mono-sm', containerTone.error)}>
                  <bdi dir="ltr">عرض {downAssets.length} من {metrics.assetsDown}</bdi>
                </span>
              </div>
              {downAssets.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {downAssets.map((a) => (
                    <li key={a.id}>
                      <Link
                        to={`/assets/list?search=${encodeURIComponent(a.assetTag)}`}
                        className="flex items-center justify-between gap-2 rounded-warm border border-light-outline-variant/60 p-2.5 transition-colors hover:bg-light-surface-container-low dark:border-dark-outline-variant/60 dark:hover:bg-dark-surface-container"
                        title={`عرض ${a.assetTag} في سجل الأصول`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-warm-body text-warm-body-sm font-semibold text-light-on-surface dark:text-dark-on-surface" title={a.name}>{a.name}</span>
                          <span className="block font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">{a.assetTag}</span>
                        </span>
                        <span className="shrink-0 font-warm-label text-warm-label-sm text-light-error dark:text-dark-error">متوقف</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد أصول متوقفة.</p>
              )}
            </div>

            {/* Overdue work orders */}
            <div className="flex flex-col gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-surface-container-lowest p-gutter-md dark:border-dark-warning/40 dark:bg-dark-surface-container-low">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-warm-headline text-warm-title-md text-light-warning dark:text-dark-warning">أوامر صيانة متأخرة</h3>
                <span className={cn('rounded-full px-2 py-0.5 font-warm-mono text-warm-mono-sm', containerTone.warning)}>
                  <bdi dir="ltr">عرض {overdueItems.length} من {metrics.overdueWorkOrders}</bdi>
                </span>
              </div>
              {overdueItems.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {overdueItems.map((w) => (
                    <li key={w.id}>
                      <Link
                        to={`/assets/work-orders?search=${encodeURIComponent(w.workOrderNumber)}`}
                        className="flex items-center justify-between gap-2 rounded-warm border border-light-outline-variant/60 p-2.5 transition-colors hover:bg-light-surface-container-low dark:border-dark-outline-variant/60 dark:hover:bg-dark-surface-container"
                        title={`عرض ${w.workOrderNumber} في أوامر العمل`}
                      >
                        <span className="min-w-0">
                          <span className="block font-warm-mono text-warm-label-md text-light-on-surface dark:text-dark-on-surface" dir="ltr">{w.workOrderNumber}</span>
                          <span className="block truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={w.title}>{w.title}</span>
                        </span>
                        <span className="shrink-0 whitespace-nowrap font-warm-mono text-warm-mono-sm text-light-warning dark:text-dark-warning" dir="ltr">{formatScheduledDate(w.scheduledDate)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد أوامر عمل متأخرة.</p>
              )}
            </div>

            {/* Open (non-overdue) work orders */}
            <div className="flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">أوامر مفتوحة</h3>
                <span className={cn('rounded-full px-2 py-0.5 font-warm-mono text-warm-mono-sm', containerTone.info)}>
                  <bdi dir="ltr">عرض {openNonOverdue.length} من {metrics.openWorkOrders}</bdi>
                </span>
              </div>
              {openNonOverdue.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {openNonOverdue.map((w) => (
                    <li key={w.id}>
                      <Link
                        to={`/assets/work-orders?search=${encodeURIComponent(w.workOrderNumber)}`}
                        className="flex items-center justify-between gap-2 rounded-warm border border-light-outline-variant/60 p-2.5 transition-colors hover:bg-light-surface-container-low dark:border-dark-outline-variant/60 dark:hover:bg-dark-surface-container"
                        title={`عرض ${w.workOrderNumber} في أوامر العمل`}
                      >
                        <span className="min-w-0">
                          <span className="block font-warm-mono text-warm-label-md text-light-on-surface dark:text-dark-on-surface" dir="ltr">{w.workOrderNumber}</span>
                          <span className="block truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={w.title}>{w.title}</span>
                          <span className="block font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{w.assetName} ({w.assetTag})</span>
                        </span>
                        <span className={cn('shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-warm-label text-warm-label-sm', w.status === 'in_progress' ? containerTone.primary : containerTone.info)}>
                          {w.status === 'in_progress' ? 'قيد التنفيذ' : 'مجدول'}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد أوامر عمل مفتوحة غير متأخرة.</p>
              )}
            </div>
          </section>

          {/* Quick links (counts from the loaded metrics only) */}
          <section aria-label="روابط سريعة" className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-5">
            {quickLinks.map(({ title, description, to, Icon, tone }) => (
              <button
                key={to}
                type="button"
                onClick={() => navigate(to)}
                className={cn('flex min-h-[44px] items-center gap-3 rounded-warm-md border p-gutter-md text-start transition-colors', cardTone[tone])}
              >
                <span className={cn('inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-warm-md', containerTone[tone])} aria-hidden="true">
                  <Icon />
                </span>
                <span className="min-w-0">
                  <span className="block font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">{title}</span>
                  <span className="block font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {title === 'سجل الأصول' ? `${metrics.totalAssets} أصل · ${metrics.assetsDown} متوقفة` : description}
                  </span>
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => navigate('/assets/work-orders')}
              className={cn('flex min-h-[44px] items-center gap-3 rounded-warm-md border p-gutter-md text-start transition-colors', cardTone.neutral)}
            >
              <span className={cn('inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-warm-md', containerTone.neutral)} aria-hidden="true">
                <ClipboardListIcon />
              </span>
              <span className="min-w-0">
                <span className="block font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">أوامر العمل</span>
                <span className="block font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {metrics.openWorkOrders} مفتوحة · {metrics.overdueWorkOrders} متأخرة
                </span>
              </span>
            </button>
          </section>
        </>
      )}
    </div>
  );
}
