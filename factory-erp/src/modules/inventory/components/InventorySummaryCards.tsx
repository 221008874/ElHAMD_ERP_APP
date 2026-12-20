import { Boxes, ClipboardCheck, Clock, FileWarning, Package, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { InventorySummary } from '../../../services/InventoryService';
import { fmtNum as arNum } from '../../../lib/arLocale';

interface InventorySummaryCardsProps {
  summary: InventorySummary | undefined;
  isLoading: boolean;
}

type Tone = 'primary' | 'secondary' | 'warning' | 'error' | 'info';

/** Warm KPI accents: a 3px top rule, the icon and (where meaningful) the value. */
const TONE: Record<Tone, { top: string; icon: string; value: string }> = {
  primary: {
    top: 'border-t-light-primary dark:border-t-dark-primary',
    icon: 'text-light-primary dark:text-dark-primary',
    value: 'text-light-on-surface dark:text-dark-on-surface',
  },
  secondary: {
    top: 'border-t-light-secondary dark:border-t-dark-secondary',
    icon: 'text-light-secondary dark:text-dark-secondary',
    value: 'text-light-on-surface dark:text-dark-on-surface',
  },
  warning: {
    top: 'border-t-light-warning dark:border-t-dark-warning',
    icon: 'text-light-warning dark:text-dark-warning',
    value: 'text-light-warning dark:text-dark-warning',
  },
  error: {
    top: 'border-t-light-error dark:border-t-dark-error',
    icon: 'text-light-error dark:text-dark-error',
    value: 'text-light-error dark:text-dark-error',
  },
  info: {
    top: 'border-t-light-info dark:border-t-dark-info',
    icon: 'text-light-info dark:text-dark-info',
    value: 'text-light-info dark:text-dark-info',
  },
};

const BADGE: Record<'warning' | 'error', string> = {
  warning:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  error:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

interface KpiCard {
  label: string;
  value: string;
  icon: LucideIcon;
  tone: Tone;
  badge?: { label: string; tone: 'warning' | 'error' };
  title?: string;
  muted: boolean;
}

export function InventorySummaryCards({ summary, isLoading }: InventorySummaryCardsProps) {
  // Warm skeleton grid (the mockup's loading state). Same accessible contract
  // as the previous spinner: the region announces itself as busy.
  if (isLoading) {
    return (
      <div
        className="grid grid-cols-2 gap-gutter-md md:grid-cols-3 xl:grid-cols-6"
        aria-busy="true"
        aria-label="جاري تحميل المؤشرات"
      >
        {Array.from({ length: 6 }).map((_, index) => (
          <div
            key={index}
            className="flex animate-pulse flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
          >
            <div className="h-3.5 w-24 rounded bg-light-surface-container-high dark:bg-dark-surface-container-high" />
            <div className="h-8 w-20 rounded bg-light-surface-container-high dark:bg-dark-surface-container-high" />
          </div>
        ))}
      </div>
    );
  }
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

  const negativeKnown = typeof summary.negativeStockCount === 'number';

  const cards: KpiCard[] = [
    { label: 'إجمالي المنتجات', value: KNOWN(summary.totalProducts), icon: Package, tone: 'primary', title: partialTitle, muted: false },
    { label: 'إجمالي العناصر', value: KNOWN(summary.totalItems), icon: Boxes, tone: 'secondary', title: partialTitle, muted: false },
    {
      label: 'مخزون منخفض',
      value: KNOWN(summary.lowStockCount),
      icon: TriangleAlert,
      tone: 'warning',
      // A badge is a claim, so it only appears for a real, known positive
      // count — never next to the "—" unknown placeholder.
      badge: summary.lowStockCount > 0 ? { label: 'تنبيه', tone: 'warning' } : undefined,
      title: partialTitle,
      muted: false,
    },
    {
      label: 'مخزون سالب',
      value: KNOWN(summary.negativeStockCount),
      icon: FileWarning,
      tone: 'error',
      badge: negativeKnown && (summary.negativeStockCount ?? 0) > 0 ? { label: 'حرج', tone: 'error' } : undefined,
      title: summary.negativeStockCount === null ? 'تعذّر حساب المخزون السالب' : undefined,
      muted: summary.negativeStockCount === null,
    },
    {
      label: 'جرد دوري مستحق',
      value: summary.cycleCountsAvailable ? KNOWN(summary.cycleDueCount) : '—',
      icon: ClipboardCheck,
      tone: 'info',
      title: summary.cycleCountsAvailable ? undefined : 'تعذّر حساب الجرد الدوري',
      muted: !summary.cycleCountsAvailable,
    },
    {
      label: 'جرد متأخر',
      value: summary.cycleCountsAvailable ? KNOWN(summary.cycleOverdueCount) : '—',
      icon: Clock,
      tone: 'error',
      title: summary.cycleCountsAvailable ? undefined : 'تعذّر حساب الجرد المتأخر',
      muted: !summary.cycleCountsAvailable,
    },
  ];

  return (
    <div className="flex flex-col gap-gutter-md">
      {summary.levelsTruncated && (
        // Said out loud, once, rather than hidden in three tooltips: these
        // figures come from a capped scan, and an inventory manager acting on
        // "low stock: 12" has to know it is not the whole company.
        <p className="rounded-warm-md border border-light-warning/40 bg-light-warning-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container">
          الأرقام أدناه محسوبة على أول {arNum(summary.levelsScanned)} مستوى مخزون فقط، وقد تجاوزت الحد المسموح للقراءة في
          المرة الواحدة — راجع المستودع للتأكد من اكتمال الجرد.
        </p>
      )}
      {/* `sm:grid-cols-3 xl:grid-cols-6`, not six-across earlier. At the 640px
          `sm` breakpoint six cards left roughly 95px each, so the Arabic labels
          ("جرد دوري مستحق", "إجمالي المنتجات") wrapped to three and four lines.
          The mockup's ladder is 2 / 3 / 6. */}
      <div className="grid grid-cols-2 gap-gutter-md md:grid-cols-3 xl:grid-cols-6">
        {cards.map((card) => {
          const tone = TONE[card.tone];
          const Icon = card.icon;
          return (
            <article
              key={card.label}
              title={card.title}
              className={`flex flex-col justify-between gap-gutter-sm rounded-warm-md border border-t-[3px] border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low ${tone.top}`}
            >
              <header className="flex items-start justify-between gap-2">
                <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {card.label}
                </span>
                <Icon className={`h-[18px] w-[18px] shrink-0 ${tone.icon}`} aria-hidden />
              </header>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                {/*
                  `text-warm-headline-lg` is 28px: the `grid-cols-2` track is
                  ~128px at a 320px viewport, so the value also wraps
                  (`break-words`) rather than running through the card border.
                  `tabular-nums` keeps the six cards' digits aligned.
                */}
                <p
                  className={`break-words font-warm-mono text-warm-headline-lg font-bold tabular-nums ${tone.value} ${card.muted ? 'opacity-50' : ''}`}
                >
                  <bdi dir="ltr">{card.value}</bdi>
                </p>
                {card.badge && (
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 font-warm-label text-warm-label-sm ${BADGE[card.badge.tone]}`}
                  >
                    {card.badge.label}
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
