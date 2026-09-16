import { useNavigate } from 'react-router-dom';
import { LoadingState } from '../../../components/feedback/LoadingState';
import type { ProcurementDashboardSummary } from '../../../services/ProcurementService';

interface ProcurementSummaryCardsProps {
  summary: ProcurementDashboardSummary | undefined;
  isLoading: boolean;
}

export function ProcurementSummaryCards({ summary, isLoading }: ProcurementSummaryCardsProps) {
  const navigate = useNavigate();
  if (isLoading) return <LoadingState />;
  if (!summary) return null;

  const cards = [
    { label: 'طلبات مفتوحة', value: summary.openRequisitions, color: 'text-blue-600 dark:text-blue-400', to: '/procurement/requisitions' },
    { label: 'موافقات معلقة', value: summary.pendingApprovals, color: 'text-amber-700 dark:text-amber-400', to: '/procurement/requisitions' },
    { label: 'أوامر شراء معلقة', value: summary.openPurchaseOrders, color: 'text-emerald-700 dark:text-emerald-400', to: '/procurement/purchase-orders' },
    { label: 'استلامات معلقة', value: summary.pendingReceipts, color: 'text-purple-600 dark:text-purple-400', to: '/procurement/goods-receipts' },
  ];

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {cards.map((card) => (
        <button
          key={card.label}
          type="button"
          onClick={() => navigate(card.to)}
          title={`عرض ${card.label}`}
          className="rounded-lg border bg-card p-4 text-right text-card-foreground shadow-sm transition-colors hover:bg-accent"
        >
          <p className="text-sm text-muted-foreground">{card.label}</p>
          <p className={`mt-1 text-2xl font-bold ${card.color}`}>{card.value}</p>
        </button>
      ))}
    </div>
  );
}
