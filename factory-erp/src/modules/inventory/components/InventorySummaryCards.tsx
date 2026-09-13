import type { InventorySummary } from '../../../services/InventoryService';
import { LoadingState } from '../../../components/feedback/LoadingState';

interface InventorySummaryCardsProps {
  summary: InventorySummary | undefined;
  isLoading: boolean;
}

export function InventorySummaryCards({ summary, isLoading }: InventorySummaryCardsProps) {
  if (isLoading) return <LoadingState />;
  if (!summary) return null;

  const cards = [
    { label: 'إجمالي المنتجات', value: summary.totalProducts, color: 'text-blue-600 dark:text-blue-400' },
    { label: 'إجمالي العناصر', value: summary.totalItems, color: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'مخزون منخفض', value: summary.lowStockCount, color: 'text-amber-700 dark:text-amber-400' },
    { label: 'مخزون سالب', value: summary.negativeStockCount, color: 'text-red-600 dark:text-red-400' },
    { label: 'جرد دوري مستحق', value: summary.cycleDueCount, color: 'text-sky-700 dark:text-sky-400' },
    { label: 'جرد متأخر', value: summary.cycleOverdueCount, color: 'text-orange-700 dark:text-orange-400' },
  ];

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-6">
      {cards.map((card) => (
        <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
          <p className="text-sm text-muted-foreground">{card.label}</p>
          <p className={`mt-1 text-2xl font-bold ${card.color}`}>{card.value}</p>
        </div>
      ))}
    </div>
  );
}
