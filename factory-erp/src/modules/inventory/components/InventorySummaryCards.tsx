import type { InventorySummary } from '../../../services/InventoryService';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { fmtNum as arNum } from '../../../lib/arLocale';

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
    // `arNum`, not a bare `v.toLocaleString()` (audit C15): with no locale
    // argument `Intl` falls back to the browser default, so the same figure
    // showed Latin digits on one screen and Arabic-Indic on another.
    v === null || v === undefined ? '—' : arNum(v);

  // The first three cards are computed from the stock-level documents, because
  // Firestore cannot express `quantity <= minimumStockLevel` (a cross-field
  // comparison) or a distinct productId count. The scan behind them is paged
  // and capped, so when it stops early these numbers describe the rows it read —
  // NOT the company. Showing them unqualified would be the same lie as the
  // `negativeStockCount: null` case this component already refuses to tell.
  const partialTitle = summary.levelsTruncated
    ? `محسوب على أول ${arNum(summary.levelsScanned)} مستوى مخزون فقط — النتائج غير كاملة`
    : undefined;

  const cards = [
    { label: 'إجمالي المنتجات', value: KNOWN(summary.totalProducts), color: 'text-blue-600 dark:text-blue-400', title: partialTitle, muted: false },
    { label: 'إجمالي العناصر', value: KNOWN(summary.totalItems), color: 'text-emerald-700 dark:text-emerald-400', title: partialTitle, muted: false },
    { label: 'مخزون منخفض', value: KNOWN(summary.lowStockCount), color: 'text-amber-700 dark:text-amber-400', title: partialTitle, muted: false },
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
    <div>
      {summary.levelsTruncated && (
        // Said out loud, once, rather than hidden in three tooltips: these
        // figures come from a capped scan, and an inventory manager acting on
        // "low stock: 12" has to know it is not the whole company.
        <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          الأرقام أدناه محسوبة على أول {arNum(summary.levelsScanned)} مستوى مخزون فقط، وقد تجاوزت الحد المسموح للقراءة في
          المرة الواحدة — راجع المستودع للتأكد من اكتمال الجرد.
        </p>
      )}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {cards.map((card) => (
          <div key={card.label} className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm" title={card.title}>
            <p className="text-sm text-muted-foreground">{card.label}</p>
            {/*
              `text-xl sm:text-2xl tabular-nums break-words` (audit B34): the
              `grid-cols-2` track is 128px at a 320px viewport, so a `text-2xl`
              six-figure value ran through the card border. `tabular-nums` keeps
              the six cards' digits aligned, `break-words` lets an unusually long
              value wrap rather than overflow.
            */}
            <p
              className={`mt-1 break-words text-xl font-bold tabular-nums sm:text-2xl ${card.color} ${card.muted ? 'opacity-50' : ''}`}
            >
              {card.value}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
