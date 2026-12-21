import { useNavigate } from 'react-router-dom';
import { ClipboardList, Hourglass, PackageOpen, Truck } from 'lucide-react';
import type { ProcurementDashboardSummary } from '../../../services/ProcurementService';

interface ProcurementSummaryCardsProps {
  summary: ProcurementDashboardSummary | undefined;
  isLoading: boolean;
  /**
   * The summary read failed. A failed read must never render as a measured
   * zero, so every figure shows an explicit placeholder instead of `0`.
   */
  hasError?: boolean;
}

type SummaryKey = keyof ProcurementDashboardSummary;

interface SummaryCardDef {
  key: SummaryKey;
  label: string;
  /** Honest caption: says what the figure counts, never a made-up breakdown. */
  caption: string;
  to: string;
  Icon: typeof ClipboardList;
  valueClass: string;
  iconClass: string;
}

const CARD_CLASS =
  'flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg text-start text-light-on-surface transition-colors hover:border-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:border-dark-primary dark:focus-visible:ring-dark-primary';

export function ProcurementSummaryCards({ summary, isLoading, hasError = false }: ProcurementSummaryCardsProps) {
  const navigate = useNavigate();

  const cards: SummaryCardDef[] = [
    {
      key: 'openRequisitions',
      label: 'طلبات مفتوحة',
      caption: 'طلبات شراء لم تُغلق بعد',
      to: '/procurement/requisitions',
      Icon: ClipboardList,
      valueClass: 'text-light-primary dark:text-dark-primary',
      iconClass: 'text-light-primary dark:text-dark-primary',
    },
    {
      key: 'pendingApprovals',
      label: 'موافقات معلقة',
      caption: 'طلبات بانتظار قرار الاعتماد',
      to: '/procurement/requisitions',
      Icon: Hourglass,
      valueClass: 'text-light-warning dark:text-dark-warning',
      iconClass: 'text-light-warning dark:text-dark-warning',
    },
    {
      key: 'openPurchaseOrders',
      label: 'أوامر شراء معلقة',
      caption: 'أوامر شراء قيد التوريد',
      to: '/procurement/purchase-orders',
      Icon: Truck,
      valueClass: 'text-light-info dark:text-dark-info',
      iconClass: 'text-light-info dark:text-dark-info',
    },
    {
      key: 'pendingReceipts',
      label: 'استلامات معلقة',
      caption: 'شحنات بانتظار الاستلام',
      to: '/procurement/goods-receipts',
      Icon: PackageOpen,
      valueClass: 'text-light-secondary dark:text-dark-secondary',
      iconClass: 'text-light-secondary dark:text-dark-secondary',
    },
  ];

  // Nothing to show yet and nothing to apologise for: keep the previous
  // "render nothing" behavior for the idle/empty case.
  if (!summary && !isLoading && !hasError) return null;

  return (
    <section
      aria-label="ملخص العمليات"
      aria-busy={isLoading || undefined}
      className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 xl:grid-cols-4"
    >
      {cards.map((card) => {
        const value = summary?.[card.key];
        return (
          <button
            key={card.key}
            type="button"
            onClick={() => navigate(card.to)}
            title={`عرض ${card.label}`}
            className={CARD_CLASS}
          >
            <span className="flex items-center justify-between gap-gutter-sm">
              <span className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {card.label}
              </span>
              <card.Icon className={`h-[22px] w-[22px] shrink-0 ${card.iconClass}`} aria-hidden />
            </span>
            {hasError ? (
              <span className={`font-warm-headline text-warm-headline-lg font-warm-mono ${card.valueClass}`} title="تعذّر تحميل القيمة">
                …
              </span>
            ) : isLoading || value === undefined ? (
              <span
                aria-hidden
                className="my-1 h-7 w-12 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high"
              />
            ) : (
              <span className={`font-warm-headline text-warm-headline-lg font-warm-mono tabular-nums ${card.valueClass}`} dir="ltr">
                {value}
              </span>
            )}
            <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {hasError ? 'تعذّر تحميل القيمة' : card.caption}
            </span>
          </button>
        );
      })}
    </section>
  );
}
