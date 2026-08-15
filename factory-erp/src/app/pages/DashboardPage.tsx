import { useAuthStore } from '../../stores/authStore';
import { useFactoryKpis } from '../../hooks/useAnalytics';
import { useNavigate } from 'react-router-dom';
import { DashboardSkeleton } from '../../components/feedback/Skeleton';
import { PageTransition } from '../../components/motion/PageTransition';

interface ModuleLink {
  label: string;
  description: string;
  to: string;
  permission?: string;
  color: string;
}

const MODULE_LINKS: ModuleLink[] = [
  { label: 'المخزون', description: 'مستويات المخزون والحركات والتحويلات', to: '/inventory/dashboard', permission: 'inventory:read', color: 'bg-linear-to-br from-blue-500 to-blue-600' },
  { label: 'المشتريات', description: 'طلبات الشراء وأوامر الشراء والبضائع', to: '/procurement/dashboard', permission: 'procurement:read', color: 'bg-linear-to-br from-emerald-500 to-emerald-600' },
  { label: 'الإنتاج', description: 'قوائم المواد وأوامر الإنتاج', to: '/production/dashboard', permission: 'production:read', color: 'bg-linear-to-br from-amber-500 to-orange-500' },
  { label: 'الجودة', description: 'الفحوصات وتقارير عدم المطابقة والإجراءات التصحيحية', to: '/quality/dashboard', permission: 'quality:read', color: 'bg-linear-to-br from-violet-500 to-purple-600' },
  { label: 'الأصول والصيانة', description: 'الأصول وأوامر الصيانة وقطع الغيار', to: '/assets/dashboard', permission: 'assets:read', color: 'bg-linear-to-br from-rose-500 to-red-600' },
  { label: 'المبيعات', description: 'الطلبات والفواتير', to: '/sales', permission: 'sales:read', color: 'bg-linear-to-br from-cyan-500 to-sky-600' },
];

export default function DashboardPage() {
  const { user, hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: kpis, isLoading } = useFactoryKpis();

  const kpiCards = kpis
    ? [
        { label: 'إجمالي المنتجات', value: kpis.inventory.totalProducts, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950' },
        { label: 'عناصر المخزون', value: kpis.inventory.totalItems.toLocaleString(), color: 'text-emerald-700 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950' },
        { label: 'مخزون منخفض', value: kpis.inventory.lowStockCount, color: 'text-amber-700 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950', alert: kpis.inventory.lowStockCount > 0 },
        { label: 'مخزون سالب', value: kpis.inventory.negativeStockCount, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950', alert: kpis.inventory.negativeStockCount > 0 },
        { label: 'أوامر الإنتاج قيد التنفيذ', value: kpis.production.processingOrders, color: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-50 dark:bg-purple-950' },
        { label: 'أوامر إنتاج معلقة', value: kpis.production.pendingOrders, color: 'text-amber-700 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950' },
        { label: 'طلبات شراء مفتوحة', value: kpis.procurement.openRequisitions, color: 'text-cyan-600 dark:text-cyan-400', bg: 'bg-cyan-50 dark:bg-cyan-950' },
        { label: 'NCRs مفتوحة', value: kpis.quality.openNcrs, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950', alert: kpis.quality.openNcrs > 0 },
        { label: 'CAPAs متأخرة', value: kpis.quality.overdueCapas, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950', alert: kpis.quality.overdueCapas > 0 },
        { label: 'أوامر صيانة متأخرة', value: kpis.maintenance.overdueWorkOrders, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950', alert: kpis.maintenance.overdueWorkOrders > 0 },
        { label: 'معدل التوفر', value: kpis.maintenance.availability > 0 ? `${kpis.maintenance.availability}%` : '--', color: 'text-emerald-700 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950' },
        { label: 'عناصر مخططة (MRP)', value: kpis.mrp.pendingPlannedOrders, color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-950' },
      ]
    : [];

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="dashboard-header rounded-lg p-6">
          <h1 className="text-3xl font-bold tracking-tight">لوحة التحكم</h1>
          <p className="mt-1 text-muted-foreground">
            مرحباً بعودتك، {user?.displayName ?? 'المستخدم'}
          </p>
        </div>

        {isLoading ? (
          <DashboardSkeleton />
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              {kpiCards.map((card) => (
                <div
                  key={card.label}
                  className={`rounded-xl border bg-card p-5 shadow-sm transition-all hover:shadow-md hover:-translate-y-0.5 ${card.alert ? 'border-destructive/30 bg-destructive/5' : ''}`}
                >
                  <p className="text-sm font-medium text-muted-foreground">{card.label}</p>
                  <p className={`mt-2 text-3xl font-bold tracking-tight ${card.color}`}>
                    {card.value}
                  </p>
                </div>
              ))}
            </div>

            <div>
              <h2 className="mb-4 text-lg font-semibold">الوحدات</h2>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {MODULE_LINKS.filter((m) => !m.permission || hasPermission(m.permission as never)).map((mod) => (
                  <button
                    key={mod.to}
                    onClick={() => navigate(mod.to)}
                    className="group flex items-start gap-4 rounded-xl border bg-card p-5 text-start shadow-sm transition-all hover:border-primary/50 hover:shadow-md hover:-translate-y-0.5"
                  >
                    <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${mod.color} text-white shadow-md transition-transform group-hover:scale-110`}>
                      <span className="text-sm font-bold">{mod.label.charAt(0)}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold group-hover:text-primary transition-colors">{mod.label}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">{mod.description}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {kpis && (
          <p className="text-xs text-muted-foreground">
            آخر تحديث: {kpis.generatedAt.toLocaleTimeString('ar-EG')}
          </p>
        )}
      </div>
    </PageTransition>
  );
}
