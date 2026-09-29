import type { InventorySummary } from '../../../services/InventoryService';
import { LoadingState } from '../../../components/feedback/LoadingState';

interface InventorySummaryCardsProps {
  summary: InventorySummary | undefined;
  isLoading: boolean;
}

export function InventorySummaryCards({ summary, isLoading }: InventorySummaryCardsProps) {
  if (isLoading) return <LoadingState />;
  if (!summary) return null;

  // `unknown` renders an em dash with a muted style and a title explaining
  // why. Previously these were coerced to 0 upstream, so a denied or failed
  // read displayed "مخزون سالب: 0" — a clean bill of health on the one check
  // whose whole purpose is to catch a data fault.
  const KNOWN = (v: number | null | undefined) =>
    v === null || v === undefined ? '—' : typeof v === 'number' ? v.toLocaleString() : String(v);

  const cards = [
    { label: 'إجمالي المنتجات', value: KNOWN(summary.totalProducts), color: 'text-blue-600 dark:text-blue-400' },
    { label: 'إجمالي العناصر', value: KNOWN(summary.totalItems), color: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'مخزون منخفض', value: KNOWN(summary.lowStockCount), color: 'text-amber-700 dark:text-amber-400' },
    {
      label: 'مخزون سالب',
      value: KNOWN(summary.negativeStockCount),
      color: summary.negativeStockCount ? 'text-red-600 dark:text-red-400' : 'text-red-600 dark:text-red-400',
      title: summary.negativeStockCount === null ? 'تعذّر حساب المخزون السالب' : undefined,
      muted: summary.negativeStockCount === null,
    },
    {
      label: 'جرد دوري مستحق',
      value: summary.cycleCountsAvailable ? KNOWN(summary.cycleDueCount) : '—',
      color: 'text-sky-700 dark:text-sky-400',
      title: summary.cycleCountsAvailable ? undefined : 'تعذّر حساب الجرد الدوري',
      muted: !summary.cycleCountsAvailable,
    },
    {
      label: 'جرد متأخر',
      value: summary.cycleCountsAvailable ? KNOWN(summary.cycleOverdueCount) : '—',
      color: 'text-orange-700 dark:text-orange-400',
      title: summary.cycleCountsAvailable ? undefined : 'تعذّر حساب الجرد المتأخر',
      muted: !summary.cycleCountsAvailable,
    },
  ];

  return (
    // `sm:grid-cols-3 lg:grid-cols-6`, not `sm:grid-cols-6`. At the 640px
    // `sm` breakpoint six cards left roughly 95px each, so the Arabic labels
    // ("جرد دوري مستحق", "إجمالي المنتجات") wrapped to three and four lines
    // while every sibling dashboard showed two or three cards. The six-across
    // layout is kept from `lg` up, where the width actually supports it.
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
      {cards.map((card) => (
        <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm" title={card.title}>
          <p className="text-sm text-muted-foreground">{card.label}</p>
          <p
            className={`mt-1 text-2xl font-bold ${card.color} ${card.muted ? 'opacity-50' : ''}`}
          >
            {card.value}
          </p>
        </div>
      ))}
    </div>
  );
}
