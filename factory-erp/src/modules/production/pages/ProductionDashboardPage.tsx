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
    { label: 'Active BOMs', value: summary?.activeBoms ?? 0, color: 'text-blue-600 dark:text-blue-400' },
    { label: 'Pending Orders', value: summary?.pendingOrders ?? 0, color: 'text-amber-600 dark:text-amber-400' },
    { label: 'In Progress', value: summary?.processingOrders ?? 0, color: 'text-emerald-600 dark:text-emerald-400' },
    { label: 'Completed Today', value: summary?.completedToday ?? 0, color: 'text-purple-600 dark:text-purple-400' },
  ];

  return (
    <EntityPageLayout
      title="Production Dashboard"
      description="Overview of production activities"
      actions={
        canWrite && (
          <div className="flex gap-2">
            <button
              onClick={() => navigate('/production/boms')}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              View BOMs
            </button>
            <button
              onClick={() => navigate('/production/orders')}
              className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
            >
              View Orders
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

        <div>
          <h3 className="mb-3 text-lg font-semibold">Orders In Progress</h3>
          {ordersLoading ? (
            <LoadingState />
          ) : recentOrders && recentOrders.length > 0 ? (
            <div className="rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground">Order #</th>
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground">Quantity</th>
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground">Actions</th>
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
                          View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No orders currently in progress.</p>
          )}
        </div>
      </div>
    </EntityPageLayout>
  );
}
