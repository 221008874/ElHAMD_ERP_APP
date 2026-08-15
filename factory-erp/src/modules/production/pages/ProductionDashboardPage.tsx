import { useAuthStore } from '../../../stores/authStore';
import { useProductionDashboard, useOrdersByStatus } from '../hooks/useProduction';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useNavigate } from 'react-router-dom';
import type { ProductionOrder } from '../../../types/firebase/production_orders';

export default function ProductionDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: summary, isLoading } = useProductionDashboard();
  const { data: recentOrders, isLoading: ordersLoading } = useOrdersByStatus('processing');
  const canWrite = hasPermission('production:write');

  const cards = [
    { label: 'قوائم مواد نشطة', value: summary?.activeBoms ?? 0, color: 'text-blue-600 dark:text-blue-400' },
    { label: 'أوامر معلقة', value: summary?.pendingOrders ?? 0, color: 'text-amber-700 dark:text-amber-400' },
    { label: 'قيد التنفيذ', value: summary?.processingOrders ?? 0, color: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'مكتمل اليوم', value: summary?.completedToday ?? 0, color: 'text-purple-600 dark:text-purple-400' },
  ];

  return (
    <EntityPageLayout
      title="لوحة التحكم - الإنتاج"
      description="نظرة عامة على قوائم المواد والأوامر ومراكز العمل"
      actions={
        canWrite && (
          <div className="flex gap-2">
            <button
              onClick={() => navigate('/production/boms')}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              عرض قوائم المواد
            </button>
            <button
              onClick={() => navigate('/production/orders')}
              className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
            >
              عرض الأوامر
            </button>
            <button
              onClick={() => navigate('/production/work-centers')}
              className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
            >
              مراكز العمل
            </button>
            <button
              onClick={() => navigate('/production/routings')}
              className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
            >
              المسارات
            </button>
            <button
              onClick={() => navigate('/production/mrp')}
              className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
            >
              تخطيط المتطلبات
            </button>
          </div>
        )
      }
    >
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {cards.map((card) => (
            <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">{card.label}</p>
              <p className={`mt-1 text-2xl font-bold ${card.color}`}>
                {isLoading ? '-' : card.value}
              </p>
            </div>
          ))}
        </div>

        <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
          <h3 className="mb-3 text-sm font-semibold text-muted-foreground">روابط سريعة</h3>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => navigate('/quality/inspections')} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">فحص الجودة</button>
            <button onClick={() => navigate('/quality/ncrs')} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">NCRs</button>
            <button onClick={() => navigate('/production/mrp')} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">MRP</button>
            <button onClick={() => navigate('/assets/work-orders')} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">أوامر الصيانة</button>
            <button onClick={() => navigate('/inventory/stock-levels')} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent">مستويات المخزون</button>
          </div>
        </div>

        <div>
          <h3 className="mb-3 text-lg font-semibold">الأوامر قيد التنفيذ</h3>
          {ordersLoading ? (
            <LoadingState />
          ) : recentOrders && recentOrders.length > 0 ? (
            <div className="rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">رقم الأمر</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">الكمية</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {recentOrders.map((order: ProductionOrder) => (
                    <tr key={order.id} className="border-b hover:bg-muted/50">
                      <td className="px-4 py-2">{order.orderNumber}</td>
                      <td className="px-4 py-2">
                        <StatusBadge status={order.status} />
                      </td>
                      <td className="px-4 py-2">{order.producedQuantity} / {order.quantity}</td>
                      <td className="px-4 py-2">
                        <button
                          onClick={() => navigate('/production/orders')}
                          className="text-xs text-blue-600 hover:underline"
                        >
                        عرض
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">لا توجد أوامر قيد التنفيذ حالياً.</p>
          )}
        </div>
      </div>
    </EntityPageLayout>
  );
}
