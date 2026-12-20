import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  Factory,
  Package,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { useQualityDashboard } from '../hooks/useQuality';
import { useAuthStore } from '../../../stores/authStore';
import { cn } from '../../../lib/utils';

/** `2026-08` → Arabic short month name; falls back to the raw period. */
function monthLabel(period: string): string {
  const d = new Date(`${period}-01T00:00:00`);
  if (Number.isNaN(d.getTime())) return period;
  try {
    return d.toLocaleDateString('ar-EG', { month: 'short' });
  } catch {
    return period;
  }
}

export default function QualityDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: summary, isLoading, error: summaryError, refetch: refetchSummary } = useQualityDashboard();
  const loadError = summaryError ?? null;
  const canWrite = hasPermission('quality:write');

  const cards: Array<{ label: string; value: string | number; tone: string; to: string; hint?: string }> = summary
    ? [
        { label: 'تقارير عدم مطابقة مفتوحة', value: summary.openNcrs, tone: 'warning', to: '/quality/ncrs' },
        { label: 'تقارير عدم مطابقة حرجة', value: summary.criticalNcrs, tone: 'error', to: '/quality/ncrs?severity=critical' },
        { label: 'إجراءات تصحيحية مفتوحة', value: summary.openCapas, tone: 'info', to: '/quality/capas' },
        { label: 'إجراءات تصحيحية متأخرة', value: summary.overdueCapas, tone: 'error', to: '/quality/capas' },
        { label: 'فحوصات معلقة', value: summary.pendingInspections, tone: 'primary', to: '/quality/inspections?status=in_progress' },
        // Period per QualityDashboardSummary docs ("scheduled this week").
        { label: 'مجدولة هذا الأسبوع', value: summary.scheduledThisWeek, tone: 'neutral', to: '/quality/inspections?status=scheduled', hint: 'الأسبوع الحالي' },
        // Period per QualityDashboardSummary docs ("current month"); denominator is the additive summary field.
        {
          label: 'نسبة المرور الأول',
          value: `${summary.currentYield}%`,
          tone: 'secondary',
          to: '/quality/inspections?status=completed',
          hint: summary.yieldDenominator != null && summary.yieldDenominator > 0 ? `الشهر الحالي · من ${summary.yieldDenominator} فحص` : 'الشهر الحالي',
        },
      ]
    : [];

  const valueTone: Record<string, string> = {
    warning: 'text-light-warning dark:text-dark-warning',
    error: 'text-light-error dark:text-dark-error',
    info: 'text-light-info dark:text-dark-info',
    primary: 'text-light-primary dark:text-dark-primary',
    secondary: 'text-light-secondary dark:text-dark-secondary',
    neutral: 'text-light-on-surface dark:text-dark-on-surface',
  };
  const cardTone: Record<string, string> = {
    error: 'border-light-error/40 bg-light-error-container/20 hover:border-light-error dark:border-dark-error/40 dark:bg-dark-error-container/20 dark:hover:border-dark-error',
    secondary: 'border-light-secondary/40 bg-light-secondary-container/25 hover:border-light-secondary dark:border-dark-secondary/40 dark:bg-dark-secondary-container/20 dark:hover:border-dark-secondary',
  };
  const defaultCard = 'border-light-outline-variant bg-light-surface-container-lowest hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:hover:border-dark-primary';

  const trend = summary?.ncrTrend ?? [];
  const trendMax = Math.max(...trend.map((p) => p.count), 1);

  const quickLinkCards = [
    {
      title: 'فحوصات الجودة',
      description: 'جدولة وإجراء وتتبع فحوصات الجودة للمواد والمنتجات قيد المعالجة والنهائية.',
      to: '/quality/inspections',
      Icon: ClipboardCheck,
      iconTone: 'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
      hover: 'hover:border-light-primary dark:hover:border-dark-primary',
    },
    {
      title: 'تقارير عدم المطابقة',
      description: 'توثيق وتتبع انحرافات الجودة، والتحقيق في الأسباب الجذرية، وإدارة الإجراءات.',
      to: '/quality/ncrs',
      Icon: TriangleAlert,
      iconTone: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
      hover: 'hover:border-light-primary dark:hover:border-dark-primary',
    },
    {
      title: 'الإجراءات التصحيحية والوقائية',
      description: 'تتبع تحليل الأسباب الجذرية، وبنود الإجراءات، والتحقق من فعالية تحسينات الجودة.',
      to: '/quality/capas',
      Icon: ClipboardList,
      iconTone: 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
      hover: 'hover:border-light-secondary dark:hover:border-dark-secondary',
    },
  ];

  const quickLinks = [
    { label: 'أوامر الإنتاج', to: '/production/orders', Icon: Factory },
    { label: 'الأصول', to: '/assets/list', Icon: Package },
    { label: 'أوامر الصيانة', to: '/assets/work-orders', Icon: Wrench },
    { label: 'الlotات', to: '/inventory/lots', Icon: Boxes },
  ];

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Error banner with retry */}
      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-error/50 bg-light-error-container/40 p-gutter-md dark:border-dark-error/50 dark:bg-dark-error-container/25"
        >
          <div className="flex items-start gap-gutter-sm">
            <TriangleAlert className="mt-0.5 h-[22px] w-[22px] shrink-0 text-light-error dark:text-dark-error" aria-hidden="true" />
            <div>
              <div className="font-warm-label text-warm-label-md text-light-on-error-container dark:text-dark-on-error-container">تعذّر تحديث مؤشرات الجودة من الخادم</div>
              <div className="font-warm-body text-warm-body-sm text-light-on-error-container/85 dark:text-dark-on-error-container/85">تعذّر تحميل بيانات لوحة الجودة. الأرقام أدناه غير محدّثة.</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetchSummary()}
            className="min-h-[44px] rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-sm text-light-on-error transition-colors hover:bg-light-error/90 dark:bg-dark-error dark:text-dark-on-error dark:hover:bg-dark-error/90"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Page header + quick-link chips */}
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg">ملخص الجودة</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            مراقبة الجودة وتتبع عدم المطابقة والإجراءات التصحيحية
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <button
              type="button"
              onClick={() => navigate('/quality/inspections')}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-light-primary/40 bg-light-primary/10 px-gutter-md font-warm-label text-warm-label-sm text-light-primary transition-colors hover:bg-light-primary/20 dark:border-dark-primary/40 dark:bg-dark-primary/10 dark:text-dark-primary dark:hover:bg-dark-primary/20"
            >
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
              الفحوصات
            </button>
            <button
              type="button"
              onClick={() => navigate('/quality/ncrs')}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm transition-colors hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:hover:border-dark-primary"
            >
              <TriangleAlert className="h-4 w-4" aria-hidden="true" />
              NCRs
            </button>
            <button
              type="button"
              onClick={() => navigate('/quality/capas')}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm transition-colors hover:border-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:hover:border-dark-primary"
            >
              <ClipboardList className="h-4 w-4" aria-hidden="true" />
              CAPAs
            </button>
          </div>
        )}
      </div>

      {/* Summary KPIs */}
      {isLoading ? (
        <section aria-busy="true" aria-label="جارٍ تحميل مؤشرات الجودة" className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="h-3 w-20 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              <div className="h-6 w-12 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              <div className="h-3 w-16 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
            </div>
          ))}
        </section>
      ) : (
        <section
          aria-label="مؤشرات الجودة الرئيسية"
          /* 7 cards: `lg:grid-cols-4` gives 4+3 and `sm:grid-cols-2` gives
             2+2+2+1. Seven divides evenly by no column count a card grid can
             use (1 and 7 only), so the last row is partial at some breakpoints
             by arithmetic, not by choice. */
          className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7"
        >
          {cards.map((card) => (
            <button
              key={card.label}
              type="button"
              onClick={() => navigate(card.to)}
              className={cn(
                'flex min-h-[44px] flex-col gap-1 rounded-warm-md border p-gutter-md text-start transition-colors',
                cardTone[card.tone] ?? defaultCard,
              )}
            >
              <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{card.label}</span>
              <span className={cn('font-warm-mono text-warm-headline-md tabular-nums', valueTone[card.tone])}>
                <bdi dir="ltr">{card.value}</bdi>
              </span>
              {card.hint ? (
                <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{card.hint}</span>
              ) : (
                <ArrowLeft className="h-4 w-4 text-light-on-surface-variant/70 dark:text-dark-on-surface-variant/70" aria-hidden="true" />
              )}
            </button>
          ))}
        </section>
      )}

      {/* 6-month NCR chart + quick-link cards */}
      <div className="grid grid-cols-1 gap-gutter-lg lg:grid-cols-3">
        {trend.length > 0 && (
          <section className="flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg lg:col-span-2 dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-warm-headline text-warm-title-lg">تقارير عدم المطابقة (آخر 6 أشهر)</h2>
                <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">توزيع حالات عدم المطابقة المسجلة شهرياً</p>
              </div>
              <div className="flex items-center gap-4 font-warm-label text-warm-label-sm">
                <span className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-warm-sm bg-light-primary dark:bg-dark-primary" aria-hidden="true" />
                  إجمالي NCR
                </span>
              </div>
            </div>

            <ul
              aria-label="عدد تقارير عدم المطابقة لكل شهر"
              className="grid h-56 grid-cols-6 items-end gap-3 border-b border-light-outline-variant pb-2 pt-6 dark:border-dark-outline-variant"
            >
              {trend.map((point) => {
                const heightPct = (point.count / trendMax) * 100;
                return (
                  <li key={point.period} className="flex h-full flex-col items-center justify-end gap-1">
                    <span className="font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                      <bdi dir="ltr">{point.count}</bdi>
                    </span>
                    <div className="flex h-40 w-full max-w-[44px] items-end">
                      <div
                        className="w-full rounded-t bg-light-primary transition-all dark:bg-dark-primary"
                        style={{ height: `${Math.max(heightPct, 4)}%` }}
                        aria-hidden="true"
                      />
                    </div>
                    <span
                      className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      title={point.period}
                    >
                      {monthLabel(point.period)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Quick-link cards */}
        <section className={cn('flex flex-col gap-gutter-md', trend.length === 0 && 'lg:col-span-3 lg:grid lg:grid-cols-3')}>
          {quickLinkCards.map(({ title, description, to, Icon, iconTone, hover }) => (
            <button
              key={title}
              type="button"
              onClick={() => navigate(to)}
              className={cn(
                'flex min-h-[44px] items-start gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md text-start transition-colors dark:border-dark-outline-variant dark:bg-dark-surface-container-low',
                hover,
              )}
            >
              <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-warm', iconTone)}>
                <Icon className="h-[22px] w-[22px]" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-warm-headline text-warm-title-sm">{title}</h3>
                <p className="mt-0.5 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{description}</p>
              </div>
            </button>
          ))}
        </section>
      </div>

      {/* Extra quick links */}
      <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <h3 className="mb-gutter-sm font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">روابط سريعة</h3>
        <div className="flex flex-wrap gap-gutter-sm">
          {quickLinks.map(({ label, to, Icon }) => (
            <button
              key={to}
              type="button"
              onClick={() => navigate(to)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-sm transition-colors hover:border-light-primary hover:bg-light-surface-container dark:border-dark-outline-variant dark:hover:border-dark-primary dark:hover:bg-dark-surface-container"
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

    </div>
  );
}
