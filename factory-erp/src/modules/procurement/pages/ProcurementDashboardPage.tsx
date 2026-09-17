import { useMemo, useState } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { useProcurementDashboard, usePurchaseOrderList } from '../hooks/useProcurement';
import { ProcurementSummaryCards } from '../components/ProcurementSummaryCards';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useNavigate } from 'react-router-dom';

const OPEN_PO_STATUSES = ['approved', 'sent', 'partially_received'];

export default function ProcurementDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const fmtCurrency = useFormatCurrency();
  const { data: summary, isLoading } = useProcurementDashboard();
  // DISPLAY ONLY: read-only sums over loaded POs (no service/logic change).
  const { data: poData, isLoading: poLoading } = usePurchaseOrderList({ pageSize: 200 });
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');

  const [now] = useState(() => Date.now());
  const amounts = useMemo(() => {
    const open = (poData?.data ?? []).filter((po) => OPEN_PO_STATUSES.includes(po.status));
    const openValue = open.reduce((s, po) => s + (po.total ?? 0), 0);
    const overdue = open.filter((po) => (po.expectedDelivery?.toDate?.()?.getTime() ?? Infinity) < now);
    const overdueValue = overdue.reduce((s, po) => s + (po.total ?? 0), 0);
    return { openValue, overdueCount: overdue.length, overdueValue };
  }, [poData?.data, now]);

  return (
    <EntityPageLayout
      title="لوحة التحكم - المشتريات"
      description="نظرة عامة على طلبات الشراء والأوامر والاستلامات"
      actions={
        canWrite && (
          <div className="flex gap-2">
            <button
              onClick={() => navigate('/procurement/requisitions')}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              عرض الطلبات
            </button>
            {canApprove && (
              <button
                onClick={() => navigate('/procurement/purchase-orders')}
                className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
              >
                عرض أوامر الشراء
              </button>
            )}
          </div>
        )
      }
    >
      <div className="space-y-6">
        <ProcurementSummaryCards summary={summary} isLoading={isLoading} />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => navigate('/procurement/purchase-orders')}
            title="إجمالي قيمة أوامر الشراء المفتوحة (معتمدة/مرسلة/مستلمة جزئياً)"
            className="rounded-lg border bg-card p-4 text-right text-card-foreground shadow-sm transition-colors hover:bg-accent"
          >
            <p className="text-sm text-muted-foreground">قيمة الأوامر المفتوحة</p>
            <p className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-400">
              {poLoading ? '…' : fmtCurrency(amounts.openValue)}
            </p>
          </button>
          <button
            type="button"
            onClick={() => navigate('/procurement/purchase-orders')}
            title="أوامر مفتوحة تجاوزت تاريخ التسليم المتوقع"
            className="rounded-lg border bg-card p-4 text-right text-card-foreground shadow-sm transition-colors hover:bg-accent"
          >
            <p className="text-sm text-muted-foreground">أوامر متأخرة التسليم</p>
            <p className="mt-1 text-2xl font-bold text-red-600 dark:text-red-400">
              {poLoading ? '…' : amounts.overdueCount}
            </p>
          </button>
          <button
            type="button"
            onClick={() => navigate('/procurement/purchase-orders')}
            title="قيمة الأوامر المتأخرة"
            className="rounded-lg border bg-card p-4 text-right text-card-foreground shadow-sm transition-colors hover:bg-accent"
          >
            <p className="text-sm text-muted-foreground">قيمة المتأخرات</p>
            <p className="mt-1 text-2xl font-bold text-amber-700 dark:text-amber-400">
              {poLoading ? '…' : fmtCurrency(amounts.overdueValue)}
            </p>
          </button>
        </div>
      </div>
    </EntityPageLayout>
  );
}
