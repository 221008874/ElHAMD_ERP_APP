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
          // `text-start` (logical) rather than the physical `text-right`: inside
          // an RTL document the two are identical today, but `text-right` silently
          // flips to the wrong edge the moment the app is ever mirrored. Audit C9.
          className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:bg-accent"
        >
          <p className="text-sm text-muted-foreground">{card.label}</p>
          {/* `text-xl sm:text-2xl tabular-nums break-words`: a `text-2xl` figure
              in a 128px card content box @320px (the `grid-cols-2` track) spills
              straight through the card border, and without `tabular-nums` the
              digits do not line up with the sibling cards. Audit B34/B35. */}
          <p className={`mt-1 break-words text-xl font-bold tabular-nums sm:text-2xl ${card.color}`}>{card.value}</p>
        </button>
      ))}
    </div>
  );
}
