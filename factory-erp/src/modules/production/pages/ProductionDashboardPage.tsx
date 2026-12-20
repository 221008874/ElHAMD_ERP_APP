import { useProductionDashboard, useOrdersByStatus, useProductionCostSummary } from '../hooks/useProduction';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useProductList } from '../../../hooks/useProducts';
import { useNavigate, Link } from 'react-router-dom';
import type { ProductionOrder } from '../../../types/firebase/production_orders';

/* ── Warm control classes (mirrors the other redesigned screens) ─────────── */
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const headerButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface-variant transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';

const cardShell =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

const kpiCard = `${cardShell} flex flex-col gap-2 p-gutter-lg`;

const sectionTitle = 'font-warm-headline text-warm-title-lg';

const thClass =
  'whitespace-nowrap px-4 py-3 text-start font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
const thNumeric =
  'whitespace-nowrap px-4 py-3 text-end font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

const quickLink =
  'flex min-h-[44px] items-center justify-between gap-gutter-sm rounded-warm border border-light-outline-variant p-3 text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

/* ── Warm status pill tones ────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (status is never conveyed by
 * colour alone); these classes only re-tone it into the warm palette.
 */
const ORDER_STATUS_PILL: Record<string, string> = {
  pending:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  approved:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  processing:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  partially_completed:
    'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  completed:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  cancelled:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

/* ── Inline icon set (lucide-style strokes; no icon font) ────────────────── */
const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function LayersIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m12 2 9 5-9 5-9-5 9-5Z" />
      <path d="m3 12 9 5 9-5" />
      <path d="m3 17 9 5 9-5" />
    </svg>
  );
}

function HourglassIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M5 22h14" />
      <path d="M5 2h14" />
      <path d="M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22" />
      <path d="M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2" />
    </svg>
  );
}

function FactoryIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M2 20h20" />
      <path d="M4 20V9l5 3V9l5 3V9l5 3v8" />
      <path d="M9 20v-4h3v4" />
    </svg>
  );
}

function CheckCircleIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="m8 12 3 3 5-6" />
    </svg>
  );
}

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

function ForwardIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export default function ProductionDashboardPage() {
  const navigate = useNavigate();
  const { data: summary, isLoading, error: summaryError, refetch: refetchSummary } = useProductionDashboard();
  const { data: recentOrders, isLoading: ordersLoading, error: ordersError, refetch: refetchOrders } = useOrdersByStatus('processing');
  const { data: costSummary, isLoading: costLoading, error: costError, refetch: refetchCost } = useProductionCostSummary();
  // A failed read must not render as a factory with zero activity: the cost block
  // otherwise tells the user to go and complete a production order.
  const loadError = summaryError ?? ordersError ?? costError ?? null;
  const { data: productsData } = useProductList({ pageSize: 500 });

  const productById = new Map((productsData?.data ?? []).map((p) => [p.id, p] as const));
  const progressPct = (order: ProductionOrder) =>
    order.quantity > 0 ? Math.min(100, Math.round((order.producedQuantity / order.quantity) * 100)) : null;

  const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const cards = [
    {
      label: 'قوائم مواد نشطة',
      value: summary?.activeBoms ?? 0,
      hint: 'معتمدة للتشغيل الفعلي',
      icon: LayersIcon,
      tone: 'text-light-secondary dark:text-dark-secondary',
    },
    {
      label: 'أوامر معلقة',
      value: summary?.pendingOrders ?? 0,
      hint: 'بانتظار الموافقة أو صرف الخامات',
      icon: HourglassIcon,
      tone: 'text-light-warning dark:text-dark-warning',
    },
    {
      label: 'قيد التنفيذ',
      value: summary?.processingOrders ?? 0,
      hint: 'أوامر قيد التنفيذ حالياً',
      icon: FactoryIcon,
      tone: 'text-light-primary dark:text-dark-primary',
    },
    {
      label: 'مكتمل اليوم',
      value: summary?.completedToday ?? 0,
      hint: 'أوامر اكتملت اليوم',
      icon: CheckCircleIcon,
      tone: 'text-light-success dark:text-dark-success',
    },
  ];

  const variance = costSummary?.totalVariance ?? 0;
  const favourable = variance < 0;

  const costCards = [
    {
      label: 'إجمالي التكلفة',
      value: fmt(costSummary?.totalProductionCost ?? 0),
      color: 'text-light-on-surface dark:text-dark-on-surface',
      sub: `${costSummary?.orderCount ?? 0} أمر مكتمل`,
    },
    {
      label: 'متوسط تكلفة الوحدة',
      value: fmt(costSummary?.avgUnitCost ?? 0),
      color: 'text-light-on-surface dark:text-dark-on-surface',
      sub: null,
    },
    {
      label: 'إجمالي الانحراف',
      value: fmt(variance),
      // Favourable = actual below standard. The colour is paired with the text
      // label below so the reading never depends on colour alone.
      color: favourable
        ? 'text-light-success dark:text-dark-success'
        : 'text-light-error dark:text-dark-error',
      sub: favourable ? 'مواتي (توفير)' : 'غير مواتي (تجاوز)',
      pill: favourable
        ? 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
        : 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
    },
  ];

  const quickLinks = [
    { label: 'فحص الجودة', onClick: () => navigate('/quality/inspections') },
    { label: 'NCRs', onClick: () => navigate('/quality/ncrs') },
    { label: 'تخطيط المتطلبات MRP', onClick: () => navigate('/production/mrp') },
    { label: 'أوامر الصيانة', onClick: () => navigate('/assets/work-orders') },
    { label: 'مستويات المخزون', onClick: () => navigate('/inventory/stock-levels') },
  ];

  const retryAll = () => {
    void Promise.all([refetchSummary(), refetchOrders(), refetchCost()]);
  };

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            ملخص الإنتاج
          </h1>
          <p className="mt-gutter-xs max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            متابعة أوامر التصنيع الجارية، وتكاليف الإنتاج، وانحرافات الأداء اليومية
          </p>
        </div>
        {/* Navigation only — every one of these is a `navigate()` call, so it
            needs no permission beyond the `production:read` the route already
            requires. */}
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button type="button" onClick={() => navigate('/production/boms')} className={headerButton}>
            عرض قوائم المواد
          </button>
          <button type="button" onClick={() => navigate('/production/orders')} className={headerPrimary}>
            عرض الأوامر
          </button>
          <button type="button" onClick={() => navigate('/production/work-centers')} className={headerButton}>
            مراكز العمل
          </button>
          <button type="button" onClick={() => navigate('/production/routings')} className={headerButton}>
            المسارات
          </button>
          <button type="button" onClick={() => navigate('/production/mrp')} className={headerButton}>
            تخطيط المتطلبات
          </button>
        </div>
      </header>

      {/* Error banner with retry */}
      {loadError && (
        <section
          role="alert"
          aria-label="خطأ في تحميل لوحة الإنتاج"
          className="flex flex-col items-start justify-between gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/35 p-gutter-lg sm:flex-row sm:items-center dark:border-dark-error dark:bg-dark-error-container/35"
        >
          <div className="flex items-start gap-gutter-md">
            <AlertIcon className="h-7 w-7 shrink-0 text-light-error dark:text-dark-error" />
            <div>
              <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
                تعذّر تحميل بيانات لوحة الإنتاج
              </h2>
              <p className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
                حدث انقطاع أثناء جلب إحصائيات خطوط الإنتاج وتكاليف التصنيع. يرجى إعادة المحاولة.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={retryAll}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            إعادة المحاولة
          </button>
        </section>
      )}

      {/* Four KPI cards */}
      <section aria-label="مؤشرات الإنتاج" className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <article key={card.label} className={kpiCard}>
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {card.label}
                </span>
                <Icon className={`h-[22px] w-[22px] shrink-0 ${card.tone}`} />
              </div>
              <div className={`font-warm-mono text-warm-headline-lg font-semibold tabular-nums ${card.tone}`}>
                <bdi dir="ltr">{isLoading || loadError ? '-' : card.value}</bdi>
              </div>
              <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {card.hint}
              </span>
            </article>
          );
        })}
      </section>

      {/* Production cost summary */}
      <section aria-label="ملخص تكاليف الإنتاج" className={`${cardShell} flex flex-col gap-gutter-md p-gutter-lg`}>
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <h2 className={sectionTitle}>ملخص تكاليف الإنتاج</h2>
          {costSummary && costSummary.orderCount > 0 && (
            <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {costSummary.orderCount} أمر مكتمل
            </span>
          )}
        </div>
        {costError ? (
          <p role="alert" className="font-warm-body text-warm-body-md text-light-error dark:text-dark-error">
            تعذّر تحميل بيانات تكاليف الإنتاج.
          </p>
        ) : costLoading ? (
          <div
            aria-busy="true"
            aria-label="جارٍ تحميل ملخص التكاليف"
            className="grid grid-cols-1 gap-gutter-md md:grid-cols-3"
          >
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-warm bg-light-surface-container-high dark:bg-dark-surface-container-high"
              />
            ))}
          </div>
        ) : costSummary && costSummary.orderCount > 0 ? (
          <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
            {costCards.map((card) => (
              <div
                key={card.label}
                className="rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container"
              >
                <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {card.label}
                </div>
                <div className={`mt-1 font-warm-mono text-warm-headline-md font-semibold tabular-nums ${card.color}`}>
                  <bdi dir="ltr">{card.value}</bdi>
                </div>
                {card.sub &&
                  (card.pill ? (
                    <span className={`mt-2 inline-flex items-center rounded-full px-2 py-0.5 font-warm-label text-warm-label-sm ${card.pill}`}>
                      {card.sub}
                    </span>
                  ) : (
                    <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {card.sub}
                    </div>
                  ))}
              </div>
            ))}
          </div>
        ) : (
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا توجد بيانات تكاليف (أكمل أمر إنتاج واحد على الأقل).
          </p>
        )}
      </section>

      {/* In-progress orders + quick links */}
      <div className="grid grid-cols-1 gap-gutter-lg xl:grid-cols-3">
        <section aria-label="الأوامر قيد التنفيذ" className={`${cardShell} overflow-hidden xl:col-span-2`}>
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant bg-light-surface-container-low px-4 py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <h2 className="font-warm-headline text-warm-title-md">أوامر قيد التنفيذ</h2>
            <Link
              to="/production/orders"
              className="inline-flex items-center gap-1 font-warm-label text-warm-label-sm text-light-primary hover:underline dark:text-dark-primary"
            >
              عرض الكل
              <ForwardIcon className="h-4 w-4 rtl:scale-x-[-1]" />
            </Link>
          </div>
          {ordersLoading ? (
            <div aria-busy="true" aria-label="جارٍ تحميل الأوامر قيد التنفيذ" className="flex flex-col gap-gutter-md p-4">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-10 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high"
                />
              ))}
            </div>
          ) : recentOrders && recentOrders.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-start">
                <caption className="sr-only">أوامر الإنتاج قيد التنفيذ</caption>
                <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  <tr>
                    <th scope="col" className={thClass}>رقم الأمر</th>
                    <th scope="col" className={thClass}>المنتج</th>
                    <th scope="col" className={thClass}>الحالة</th>
                    <th scope="col" className={thNumeric}>الكمية</th>
                    <th scope="col" className={thNumeric}>نسبة الإنجاز</th>
                    <th scope="col" className={thClass}>تاريخ البدء</th>
                    <th scope="col" className={thClass}>إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                  {recentOrders.map((order: ProductionOrder) => {
                    const pct = progressPct(order);
                    const product = productById.get(order.productId);
                    return (
                      <tr
                        key={order.id}
                        className="transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container/60"
                      >
                        <td className="px-4 py-3">
                          <Link
                            to={`/production/orders/${order.id}`}
                            className="font-warm-mono text-warm-mono-md font-semibold text-light-primary hover:underline dark:text-dark-primary"
                          >
                            <bdi dir="ltr">{order.orderNumber}</bdi>
                          </Link>
                        </td>
                        <td className="px-4 py-3" title={order.productId}>
                          <div className="font-warm-label text-warm-label-md">{product?.name ?? 'غير معروف'}</div>
                          {product && (
                            <div className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              <bdi dir="ltr">{product.code}</bdi>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={order.status} className={ORDER_STATUS_PILL[order.status] ?? ''} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-end font-warm-mono text-warm-mono-md tabular-nums">
                          <bdi dir="ltr">
                            {order.producedQuantity} / {order.quantity}
                          </bdi>
                        </td>
                        <td className="px-4 py-3">
                          {pct != null ? (
                            <div className="flex min-w-[110px] items-center gap-2">
                              <div className="h-2 w-20 overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high">
                                <div
                                  className="h-full rounded-full bg-light-primary dark:bg-dark-primary"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">
                                {pct}%
                              </bdi>
                            </div>
                          ) : (
                            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-warm-mono text-warm-mono-sm">
                          <bdi>{order.startDate?.toDate().toLocaleDateString('ar-EG') ?? '—'}</bdi>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            to={`/production/orders/${order.id}`}
                            className="font-warm-label text-warm-label-sm text-light-primary hover:underline dark:text-dark-primary"
                          >
                            عرض
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="p-4 font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              لا توجد أوامر قيد التنفيذ حالياً.
            </p>
          )}
        </section>

        <section aria-label="روابط سريعة" className={`${cardShell} flex flex-col gap-gutter-sm p-gutter-lg`}>
          <h2 className={`mb-1 ${sectionTitle}`}>روابط سريعة</h2>
          {quickLinks.map((link) => (
            <button key={link.label} type="button" onClick={link.onClick} className={quickLink}>
              <span className="font-warm-label text-warm-label-md">{link.label}</span>
              <ForwardIcon className="h-[18px] w-[18px] shrink-0 rtl:scale-x-[-1]" />
            </button>
          ))}
        </section>
      </div>
    </div>
  );
}
