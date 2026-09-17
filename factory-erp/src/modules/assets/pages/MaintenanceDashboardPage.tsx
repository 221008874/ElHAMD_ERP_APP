import { useNavigate } from 'react-router-dom';
import { useMaintenanceMetrics } from '../hooks/useMaintenance';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { useAuthStore } from '../../../stores/authStore';

export default function MaintenanceDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: metrics, isLoading } = useMaintenanceMetrics();
  const canWrite = hasPermission('assets:write');

  const cards = metrics
    ? [
        { label: 'أصول نشطة', value: metrics.activeAssets, color: 'text-emerald-700 dark:text-emerald-400', hint: `من إجمالي ${metrics.totalAssets}` },
        { label: 'أصول قيد الصيانة', value: metrics.assetsInMaintenance, color: 'text-amber-700 dark:text-amber-400', hint: `من إجمالي ${metrics.totalAssets}` },
        { label: 'أصول متوقفة', value: metrics.assetsDown, color: 'text-red-600 dark:text-red-400', hint: `من إجمالي ${metrics.totalAssets}` },
        { label: 'أوامر عمل مفتوحة', value: metrics.openWorkOrders, color: 'text-blue-600 dark:text-blue-400', hint: `منها ${metrics.overdueWorkOrders} متأخرة` },
        { label: 'أوامر عمل متأخرة', value: metrics.overdueWorkOrders, color: 'text-red-600 dark:text-red-400' },
        { label: 'التوفر', value: `${metrics.availability}%`, color: 'text-emerald-700 dark:text-emerald-400' },
        { label: 'MTBF', value: `${metrics.mtbf}h`, color: 'text-blue-600 dark:text-blue-400' },
        { label: 'MTTR', value: `${metrics.mttr}h`, color: 'text-amber-700 dark:text-amber-400' },
        { label: 'نسبة الوقاية', value: `${metrics.preventiveRatio}%`, color: 'text-purple-600 dark:text-purple-400' },
        // Period per MaintenanceMetrics docs ("total maintenance cost this month"); currency is not stored.
        { label: 'التكلفة الشهرية', value: metrics.monthlyCost.toLocaleString(), color: 'text-slate-600 dark:text-slate-400', hint: 'هذا الشهر' },
      ]
    : [];

  return (
    <EntityPageLayout
      title="لوحة الصيانة"
      description="إدارة الأصول وتتبع الصيانة"
      actions={
        canWrite && (
          <div className="flex gap-2">
            <button onClick={() => navigate('/assets/list')} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">الأصول</button>
            <button onClick={() => navigate('/assets/work-orders')} className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent">أوامر العمل</button>
            <button onClick={() => navigate('/assets/spare-parts')} className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent">قطع الغيار</button>
          </div>
        )
      }
    >
      <div className="space-y-6">
        {isLoading ? (
          <LoadingState />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
              {cards.map((card) => (
                <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
                  <p className="text-sm text-muted-foreground">{card.label}</p>
                  <p className={`mt-1 text-2xl font-bold ${card.color}`}>{card.value}</p>
                  {'hint' in card && card.hint && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{card.hint}</p>
                  )}
                </div>
              ))}
            </div>

            {/* KPI Row */}
            {metrics && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
                  <h4 className="text-sm font-medium text-muted-foreground">MTBF (متوسط الوقت بين الأعطال)</h4>
                  <p className="mt-2 text-3xl font-bold text-blue-600 dark:text-blue-400">{metrics.mtbf} ساعة</p>
                  <p className="mt-1 text-xs text-muted-foreground">متوسط وقت التشغيل بين الأعطال</p>
                </div>
                <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
                  <h4 className="text-sm font-medium text-muted-foreground">MTTR (متوسط وقت الإصلاح)</h4>
                  <p className="mt-2 text-3xl font-bold text-amber-700 dark:text-amber-400">{metrics.mttr} ساعة</p>
                  <p className="mt-1 text-xs text-muted-foreground">متوسط وقت الاستعادة من العطل</p>
                </div>
                <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
                  <h4 className="text-sm font-medium text-muted-foreground">توفر الأصول</h4>
                  <p className="mt-2 text-3xl font-bold text-emerald-700 dark:text-emerald-400">{metrics.availability}%</p>
                  <p className="mt-1 text-xs text-muted-foreground">MTBF / (MTBF + MTTR) × 100</p>
                </div>
              </div>
            )}

            {/* Quick Links (counts from the loaded metrics only) */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <button onClick={() => navigate('/assets/list')} className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors">
                <h4 className="text-lg font-semibold">سجل الأصول</h4>
                {metrics && <p className="mt-1 text-sm font-medium text-muted-foreground">{metrics.totalAssets} أصل · {metrics.assetsDown} متوقفة</p>}
                <p className="mt-1 text-sm text-muted-foreground">عرض وإدارة جميع معدات ومعدات المصنع.</p>
              </button>
              <button onClick={() => navigate('/assets/work-orders')} className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors">
                <h4 className="text-lg font-semibold">أوامر العمل</h4>
                {metrics && <p className="mt-1 text-sm font-medium text-muted-foreground">{metrics.openWorkOrders} مفتوحة · {metrics.overdueWorkOrders} متأخرة</p>}
                <p className="mt-1 text-sm text-muted-foreground">تتبع مهام الصيانة الوقائية والتصحيحية.</p>
              </button>
              <button onClick={() => navigate('/assets/spare-parts')} className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors">
                <h4 className="text-lg font-semibold">قطع الغيار</h4>
                <p className="mt-1 text-sm text-muted-foreground">إدارة مخزون قطع الغيار وتتبع الاستخدام.</p>
              </button>
            </div>
          </>
        )}
      </div>
    </EntityPageLayout>
  );
}
