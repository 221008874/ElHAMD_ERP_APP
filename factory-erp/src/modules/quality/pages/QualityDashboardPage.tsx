import { useNavigate } from 'react-router-dom';
import { useQualityDashboard } from '../hooks/useQuality';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { useAuthStore } from '../../../stores/authStore';

export default function QualityDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: summary, isLoading, error: summaryError, refetch: refetchSummary } = useQualityDashboard();
  const loadError = summaryError ?? null;
  const canWrite = hasPermission('quality:write');

  const cards = summary
    ? [
        { label: 'تقارير عدم مطابقة مفتوحة', value: summary.openNcrs, color: 'text-amber-700 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950', to: '/quality/ncrs' },
        { label: 'تقارير عدم مطابقة حرجة', value: summary.criticalNcrs, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950', to: '/quality/ncrs?severity=critical' },
        { label: 'إجراءات تصحيحية مفتوحة', value: summary.openCapas, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950', to: '/quality/capas' },
        { label: 'إجراءات تصحيحية متأخرة', value: summary.overdueCapas, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950', to: '/quality/capas' },
        { label: 'فحوصات معلقة', value: summary.pendingInspections, color: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-50 dark:bg-purple-950', to: '/quality/inspections?status=in_progress' },
        // Period per QualityDashboardSummary docs ("scheduled this week").
        { label: 'مجدولة هذا الأسبوع', value: summary.scheduledThisWeek, color: 'text-emerald-700 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950', hint: 'الأسبوع الحالي', to: '/quality/inspections?status=scheduled' },
        // Period per QualityDashboardSummary docs ("current month"); denominator is the additive summary field.
        { label: 'نسبة المرور الأول', value: `${summary.currentYield}%`, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950', hint: summary.yieldDenominator != null && summary.yieldDenominator > 0 ? `الشهر الحالي · من ${summary.yieldDenominator} فحص` : 'الشهر الحالي', to: '/quality/inspections?status=completed' },
      ]
    : [];

  return (
    <EntityPageLayout
      title="لوحة الجودة"
      description="مراقبة الجودة وتتبع عدم المطابقة والإجراءات التصحيحية"
      actions={
        canWrite && (
          /* B29: three buttons ≈ 210px in `PageHeader`'s action slot — the row
             this page builds inside that slot had no `flex-wrap`. */
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => navigate('/quality/inspections')}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              الفحوصات
            </button>
            <button
              onClick={() => navigate('/quality/ncrs')}
              className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
            >
              NCRs
            </button>
            <button
              onClick={() => navigate('/quality/capas')}
              className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
            >
              CAPAs
            </button>
          </div>
        )
      }
    >
      <div className="space-y-6">
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <span>تعذّر تحميل بيانات لوحة الجودة. الأرقام أدناه غير محدّثة.</span>
          <button type="button" onClick={() => void refetchSummary()} className="rounded-md border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent">
            إعادة المحاولة
          </button>
        </div>
      )}
        {/* Summary Cards */}
        {isLoading ? (
          <LoadingState />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {/* 7 cards: `lg:grid-cols-4` gives 4+3 and `sm:grid-cols-3` gives
                3+3+1. Seven divides evenly by no column count a card grid can
                use (1 and 7 only), so the last row is partial at every
                breakpoint by arithmetic, not by choice. `grid-cols-1` at base
                keeps the `text-2xl` figures off a 120px card at 320px — the
                B34 defect — without adding or removing content. */}
            {cards.map((card) => (
              <button
                key={card.label}
                type="button"
                onClick={() => navigate(card.to)}
                className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:border-primary/50"
              >
                <p className="text-sm text-muted-foreground">{card.label}</p>
                <p className={`mt-1 text-2xl font-bold ${card.color}`}>
                  {card.value}
                </p>
                {'hint' in card && card.hint && (
                  <p className="mt-0.5 text-xs text-muted-foreground">{card.hint}</p>
                )}
              </button>
            ))}
          </div>
        )}

        {/* NCR Trend */}
        {summary && summary.ncrTrend.length > 0 && (
          <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
            <h3 className="mb-4 text-lg font-semibold">اتجاه تقارير عدم المطابقة (آخر 6 أشهر)</h3>
            <div className="flex items-end gap-2" style={{ height: 120 }}>
              {summary.ncrTrend.map((point) => {
                const maxCount = Math.max(...summary.ncrTrend.map((p) => p.count), 1);
                const heightPct = (point.count / maxCount) * 100;
                return (
                  <div key={point.period} className="flex flex-1 flex-col items-center gap-1">
                    <span className="text-xs text-muted-foreground">{point.count}</span>
                    <div
                      className="w-full rounded-t bg-primary/20"
                      style={{ height: `${Math.max(heightPct, 4)}%` }}
                    />
                    <span className="text-[10px] text-muted-foreground">{point.period.slice(5)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Quick Links */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <button
            onClick={() => navigate('/quality/inspections')}
            className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors"
          >
            <h4 className="text-lg font-semibold">فحوصات الجودة</h4>
            <p className="mt-1 text-sm text-muted-foreground">
              جدولة وإجراء وتتبع فحوصات الجودة للمواد والمنتجات قيد المعالجة والنهائية.
            </p>
          </button>
          <button
            onClick={() => navigate('/quality/ncrs')}
            className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors"
          >
            <h4 className="text-lg font-semibold">تقارير عدم المطابقة</h4>
            <p className="mt-1 text-sm text-muted-foreground">
              توثيق وتتبع انحرافات الجودة، والتحقيق في الأسباب الجذرية، وإدارة الإجراءات.
            </p>
          </button>
          <button
            onClick={() => navigate('/quality/capas')}
            className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors"
          >
            <h4 className="text-lg font-semibold">الإجراءات التصحيحية والوقائية</h4>
            <p className="mt-1 text-sm text-muted-foreground">
              تتبع تحليل الأسباب الجذرية، وبنود الإجراءات، والتحقق من فعالية تحسينات الجودة.
            </p>
          </button>
        </div>

        <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
          <h3 className="mb-3 text-sm font-semibold text-muted-foreground">روابط سريعة</h3>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => navigate('/production/orders')} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">أوامر الإنتاج</button>
            <button onClick={() => navigate('/assets/list')} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">الأصول</button>
            <button onClick={() => navigate('/assets/work-orders')} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">أوامر الصيانة</button>
            <button onClick={() => navigate('/inventory/lots')} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">الlotات</button>
          </div>
        </div>
      </div>
    </EntityPageLayout>
  );
}
