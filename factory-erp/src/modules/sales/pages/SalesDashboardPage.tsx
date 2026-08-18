import { useNavigate } from 'react-router-dom';
import { useSalesDashboard } from '../hooks/useSales';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';

export default function SalesDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: summary, isLoading } = useSalesDashboard();
  const canWrite = hasPermission('sales:write');
  const fmtCurrency = useFormatCurrency();

  const cards = summary
    ? [
        { label: 'عروض أسعار مسودة', value: summary.draftQuotations, color: 'text-blue-600 dark:text-blue-400' },
        { label: 'أوامر معلقة', value: summary.pendingOrders, color: 'text-amber-700 dark:text-amber-400' },
        { label: 'أوامر قيد التنفيذ', value: summary.processingOrders, color: 'text-purple-600 dark:text-purple-400' },
        { label: 'أوامر مكتملة', value: summary.completedOrders, color: 'text-emerald-700 dark:text-emerald-400' },
        { label: 'توصيلات معلقة', value: summary.pendingDeliveries, color: 'text-cyan-600 dark:text-cyan-400' },
        { label: 'إجمالي الإيرادات', value: fmtCurrency(summary.totalRevenue), color: 'text-emerald-700 dark:text-emerald-400' },
      ]
    : [];

  return (
    <EntityPageLayout
      title="لوحة التحكم - المبيعات"
      description="نظرة عامة على عروض الأسعار والأوامر والتوصيلات"
      actions={
        canWrite && (
          <div className="flex gap-2">
            <button onClick={() => navigate('/sales/quotations')} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">عروض الأسعار</button>
            <button onClick={() => navigate('/sales/orders')} className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent">أوامر البيع</button>
            <button onClick={() => navigate('/sales/deliveries')} className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent">التوصيلات</button>
          </div>
        )
      }
    >
      <div className="space-y-6">
        {isLoading ? (
          <LoadingState />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {cards.map((card) => (
              <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
                <p className="text-sm text-muted-foreground">{card.label}</p>
                <p className={`mt-1 text-2xl font-bold ${card.color}`}>{card.value}</p>
              </div>
            ))}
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
