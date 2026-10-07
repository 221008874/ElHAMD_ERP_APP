import { useProductionDashboard, useOrdersByStatus, useProductionCostSummary } from '../hooks/useProduction';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useProductList } from '../../../hooks/useProducts';
import { useNavigate, Link } from 'react-router-dom';
import type { ProductionOrder } from '../../../types/firebase/production_orders';

export default function ProductionDashboardPage() {
  const navigate = useNavigate();
  const { data: summary, isLoading, error: summaryError, refetch: refetchSummary } = useProductionDashboard();
  const { data: recentOrders, isLoading: ordersLoading, error: ordersError } = useOrdersByStatus('processing');
  const { data: costSummary, isLoading: costLoading, error: costError } = useProductionCostSummary();
  // A failed read must not render as a factory with zero activity: the cost block
  // otherwise tells the user to go and complete a production order.
  const loadError = summaryError ?? ordersError ?? costError ?? null;
  const { data: productsData } = useProductList({ pageSize: 500 });

  const productById = new Map((productsData?.data ?? []).map((p) => [p.id, p] as const));
  const progressPct = (order: ProductionOrder) =>
    order.quantity > 0 ? Math.min(100, Math.round((order.producedQuantity / order.quantity) * 100)) : null;

  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const cards = [
    { label: 'قوائم مواد نشطة', value: summary?.activeBoms ?? 0, color: 'text-blue-600 dark:text-blue-400' },
    { label: 'أوامر معلقة', value: summary?.pendingOrders ?? 0, color: 'text-amber-700 dark:text-amber-400' },
    { label: 'قيد التنفيذ', value: summary?.processingOrders ?? 0, color: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'مكتمل اليوم', value: summary?.completedToday ?? 0, color: 'text-purple-600 dark:text-purple-400' },
  ];

  const costCards = [
    { label: 'إجمالي التكلفة', value: fmt(costSummary?.totalProductionCost ?? 0), color: 'text-blue-600 dark:text-blue-400', sub: `${costSummary?.orderCount ?? 0} أمر مكتمل` },
    { label: 'متوسط تكلفة الوحدة', value: fmt(costSummary?.avgUnitCost ?? 0), color: 'text-emerald-700 dark:text-emerald-400' },
    // D: the unfavourable branch was the only `text-red-600` in this array with
    // no `dark:` pair, so in dark theme it kept the light-theme red while every
    // sibling card switched.
    { label: 'إجمالي الانحراف', value: fmt(costSummary?.totalVariance ?? 0), color: (costSummary?.totalVariance ?? 0) < 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400', sub: (costSummary?.totalVariance ?? 0) < 0 ? 'مواتي' : 'غير مواتي' },
  ];

  return (
    <EntityPageLayout
      title="لوحة التحكم - الإنتاج"
      description="نظرة عامة على قوائم المواد والأوامر ومراكز العمل"
      actions={
        /* Navigation only — every one of these is a `navigate()` call, so it needs
           no permission beyond the `production:read` the route itself already
           requires. Gating them on `production:write` left a read-only user with
           no header navigation at all on the module's own landing page. */
        (
          /* B29: five buttons ≈577px in a 272px row with no `flex-wrap`, so the
             header action row — the widest element on the page — overflowed
             with nothing to scroll. `flex-wrap` is the whole fix. */
          <div className="flex flex-wrap gap-2">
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
        {loadError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <span>تعذّر تحميل بيانات لوحة الإنتاج. الأرقام أدناه غير محدّثة.</span>
            <button
              type="button"
              onClick={() => void refetchSummary()}
              className="rounded-md border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent"
            >
              إعادة المحاولة
            </button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {cards.map((card) => (
            <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">{card.label}</p>
              <p className={`mt-1 text-2xl font-bold tabular-nums break-words ${card.color}`}>
                {isLoading || loadError ? '-' : card.value}
              </p>
            </div>
          ))}
        </div>

        <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
          <h3 className="mb-3 text-sm font-semibold text-muted-foreground">ملخص تكاليف الإنتاج</h3>
          {costError ? (
            <p role="alert" className="text-sm text-destructive">
              تعذّر تحميل بيانات تكاليف الإنتاج.
            </p>
          ) : costLoading ? (
            <LoadingState />
          ) : costSummary && costSummary.orderCount > 0 ? (
            /* B34: `grid-cols-3` with no responsive variant gave 69px columns at
               320px, while `text-lg font-bold` money like `12,345.67` needs
               ~85px — the value spilled outside the card. */
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {costCards.map((card) => (
                <div key={card.label}>
                  <p className="text-xs text-muted-foreground">{card.label}</p>
                  <p className={`mt-1 text-lg font-bold tabular-nums break-words ${card.color}`}>
                    {card.value}
                  </p>
                  {card.sub && <p className="text-xs text-muted-foreground">{card.sub}</p>}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">لا توجد بيانات تكاليف (أكمل أمر إنتاج واحد على الأقل).</p>
          )}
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
            /* Same class of defect as B32 in `MrpDashboardPage`: a hand-rolled
               table with no scroll wrapper and no minimum width. `w-full`
               alone lets the browser COMPRESS seven columns into a 272px
               viewport instead of engaging the horizontal scroller. */
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b">
                    <th scope="col" className="px-4 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">رقم الأمر</th>
                    <th scope="col" className="px-4 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">المنتج</th>
                    <th scope="col" className="px-4 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">الحالة</th>
                    <th scope="col" className="px-4 py-2 text-end font-medium whitespace-nowrap text-muted-foreground">الكمية</th>
                    <th scope="col" className="px-4 py-2 text-end font-medium whitespace-nowrap text-muted-foreground">التقدم</th>
                    <th scope="col" className="px-4 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">تاريخ البدء</th>
                    <th scope="col" className="px-4 py-2 text-start font-medium whitespace-nowrap text-muted-foreground">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {recentOrders.map((order: ProductionOrder) => (
                    <tr key={order.id} className="border-b hover:bg-muted/50">
                      <td className="px-4 py-2">
                        <Link to={`/production/orders/${order.id}`} className="font-medium text-primary hover:underline">{order.orderNumber}</Link>
                      </td>
                      <td className="px-4 py-2" title={order.productId}>
                        {productById.get(order.productId)?.name ?? 'غير معروف'}
                        {productById.get(order.productId) && (
                          <span className="me-2 text-xs text-muted-foreground">{productById.get(order.productId)?.code}</span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <StatusBadge status={order.status} />
                      </td>
                      <td className="px-4 py-2 text-end tabular-nums whitespace-nowrap">{order.producedQuantity} / {order.quantity}</td>
                      <td className="px-4 py-2 text-end tabular-nums whitespace-nowrap">{progressPct(order) != null ? `${progressPct(order)}%` : '-'}</td>
                      <td className="px-4 py-2 whitespace-nowrap">{order.startDate?.toDate().toLocaleDateString('ar-EG') ?? '—'}</td>
                      <td className="px-4 py-2">
                        <Link
                          to={`/production/orders/${order.id}`}
                          className="text-xs text-blue-600 hover:underline"
                        >
                        عرض
                        </Link>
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
