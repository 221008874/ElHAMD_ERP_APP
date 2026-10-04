import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSalesDashboard, useSalesQuotations, useSalesOrders } from '../hooks/useSales';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';

export default function SalesDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: summary, isLoading, error: summaryError, refetch: refetchSummary } = useSalesDashboard();
  const loadError = summaryError ?? null;
  const { data: quotations } = useSalesQuotations();
  const { data: orders } = useSalesOrders();
  const canWrite = hasPermission('sales:write');
  const fmtCurrency = useFormatCurrency();

  const cards: { label: string; value: string | number; color: string; hint?: string }[] = summary
    ? [
        { label: 'عروض أسعار مسودة', value: summary.draftQuotations, color: 'text-blue-600 dark:text-blue-400' },
        { label: 'أوامر معلقة', value: summary.pendingOrders, color: 'text-amber-700 dark:text-amber-400' },
        { label: 'أوامر قيد التنفيذ', value: summary.processingOrders, color: 'text-purple-600 dark:text-purple-400' },
        { label: 'أوامر مكتملة', value: summary.completedOrders, color: 'text-emerald-700 dark:text-emerald-400' },
        { label: 'توصيلات معلقة', value: summary.pendingDeliveries, color: 'text-cyan-600 dark:text-cyan-400' },
        { label: 'إجمالي الإيرادات', value: fmtCurrency(summary.totalRevenue), color: 'text-emerald-700 dark:text-emerald-400', hint: 'مجموع أوامر البيع المكتملة (كل الفترات) بالعملة الحالية' },
      ]
    : [];

  // Display-only operational alerts computed from already-loaded quotes/orders.
  const alerts = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const start = startOfToday.getTime();
    const daysLeftOf = (t: number) => Math.ceil((t - start) / 86_400_000);
    const expiredDrafts = (quotations ?? []).filter(
      (q) => q.status === 'draft' && (q.validUntil?.toDate?.()?.getTime() ?? Number.POSITIVE_INFINITY) < start,
    ).length;
    const expiringDrafts = (quotations ?? []).filter((q) => {
      if (q.status !== 'draft') return false;
      const d = daysLeftOf(q.validUntil?.toDate?.()?.getTime() ?? Number.POSITIVE_INFINITY);
      return d >= 0 && d <= 7;
    }).length;
    const overdueOrders = (orders ?? []).filter(
      (o) => o.status !== 'completed' && o.status !== 'cancelled' && (o.deliveryDate?.toDate?.()?.getTime() ?? Number.POSITIVE_INFINITY) < start,
    ).length;
    return [
      { label: 'عروض منتهية الصلاحية', value: expiredDrafts, target: '/sales/quotations' },
      { label: 'عروض تنتهي خلال ٧ أيام', value: expiringDrafts, target: '/sales/quotations' },
      { label: 'طلبات تجاوزت تاريخ التسليم', value: overdueOrders, target: '/sales/orders' },
    ];
  }, [quotations, orders]);

  return (
    <EntityPageLayout
      title="لوحة التحكم - المبيعات"
      description="نظرة عامة على عروض الأسعار والأوامر والتوصيلات"
      actions={
        canWrite && (
          // `flex-wrap`: three navigation buttons ≈380px had no way to reflow in
          // the header action slot.
          <div className="flex flex-wrap gap-2">
            <button onClick={() => navigate('/sales/quotations')} className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">عروض الأسعار</button>
            <button onClick={() => navigate('/sales/orders')} className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">أوامر البيع</button>
            <button onClick={() => navigate('/sales/deliveries')} className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">التوصيلات</button>
          </div>
        )
      }
    >
      <div className="space-y-6">
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <span>تعذّر تحميل بيانات لوحة المبيعات. الأرقام أدناه غير محدّثة.</span>
          <button type="button" onClick={() => void refetchSummary()} className="rounded-md border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent">
            إعادة المحاولة
          </button>
        </div>
      )}
        {isLoading ? (
          <LoadingState />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {cards.map((card) => (
              <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
                <p className="text-sm text-muted-foreground">{card.label}</p>
                {/* `text-xl sm:text-2xl` + `tabular-nums break-words`: a
                    currency figure at `text-2xl` in a ~140px card overflowed the
                    card border at 320px. */}
                <p className={`mt-1 break-words text-xl font-bold tabular-nums sm:text-2xl ${card.color}`}>{card.value}</p>
                {card.hint && <p className="mt-1 text-xs text-muted-foreground">{card.hint}</p>}
              </div>
            ))}
          </div>
        )}

        {!isLoading && (
          <div>
            <h3 className="mb-2 text-sm font-semibold">تنبيهات تشغيلية</h3>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {alerts.map((alert) => (
                <button
                  key={alert.label}
                  onClick={() => navigate(alert.target)}
                  className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <p className="text-sm text-muted-foreground">{alert.label}</p>
                  <p className={`mt-1 text-xl font-bold tabular-nums sm:text-2xl ${alert.value > 0 ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}>{alert.value}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <button onClick={() => navigate('/sales/quotations')} className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors">
            <h4 className="text-lg font-semibold">عروض الأسعار</h4>
            <p className="mt-1 text-sm text-muted-foreground">إنشاء ومتابعة عروض الأسعار للعملاء.</p>
          </button>
          <button onClick={() => navigate('/sales/orders')} className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors">
            <h4 className="text-lg font-semibold">أوامر البيع</h4>
            <p className="mt-1 text-sm text-muted-foreground">إدارة ومتابعة أوامر البيع والتسليم.</p>
          </button>
          <button onClick={() => navigate('/sales/deliveries')} className="rounded-lg border bg-card p-6 text-start text-card-foreground shadow-sm hover:bg-accent/50 transition-colors">
            <h4 className="text-lg font-semibold">التوصيلات</h4>
            <p className="mt-1 text-sm text-muted-foreground">متابعة توصيل الطلبات للعملاء.</p>
          </button>
        </div>
      </div>
    </EntityPageLayout>
  );
}
