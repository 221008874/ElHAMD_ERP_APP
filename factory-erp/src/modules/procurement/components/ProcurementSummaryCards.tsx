import { LoadingState } from '../../../components/feedback/LoadingState';
import type { ProcurementDashboardSummary } from '../../../services/ProcurementService';

interface ProcurementSummaryCardsProps {
  summary: ProcurementDashboardSummary | undefined;
  isLoading: boolean;
}

export function ProcurementSummaryCards({ summary, isLoading }: ProcurementSummaryCardsProps) {
  if (isLoading) return <LoadingState />;
  if (!summary) return null;

  const cards = [
    { label: 'Open Requisitions', value: summary.openRequisitions, color: 'text-blue-600 dark:text-blue-400' },
    { label: 'Pending Approvals', value: summary.pendingApprovals, color: 'text-amber-600 dark:text-amber-400' },
    { label: 'Open Purchase Orders', value: summary.openPurchaseOrders, color: 'text-emerald-600 dark:text-emerald-400' },
    { label: 'Pending Receipts', value: summary.pendingReceipts, color: 'text-purple-600 dark:text-purple-400' },
  ];

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {cards.map((card) => (
        <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
          <p className="text-sm text-muted-foreground">{card.label}</p>
          <p className={`mt-1 text-2xl font-bold ${card.color}`}>{card.value}</p>
        </div>
      ))}
    </div>
  );
}
