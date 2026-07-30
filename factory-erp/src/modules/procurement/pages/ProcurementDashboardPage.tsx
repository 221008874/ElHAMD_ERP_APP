import { useAuthStore } from '../../../stores/authStore';
import { useProcurementDashboard } from '../hooks/useProcurement';
import { ProcurementSummaryCards } from '../components/ProcurementSummaryCards';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { useNavigate } from 'react-router-dom';

export default function ProcurementDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: summary, isLoading } = useProcurementDashboard();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');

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
      </div>
    </EntityPageLayout>
  );
}
