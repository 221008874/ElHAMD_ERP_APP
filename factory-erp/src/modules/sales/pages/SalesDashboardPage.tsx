import { useMemo, type ComponentType, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  CircleCheck,
  Clock,
  FilePenLine,
  Hourglass,
  PackageX,
  Plus,
  ReceiptText,
  RefreshCw,
  ShoppingCart,
  Truck,
} from 'lucide-react';
import { useSalesDashboard, useSalesQuotations, useSalesOrders } from '../hooks/useSales';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';

/* ── Warm control classes (mirrors the other redesigned screens) ─────────── */
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const headerButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface-variant transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';

const cardShell =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

type IconComponent = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;

interface KpiCard {
  key: string;
  label: string;
  value: string | number;
  hint: ReactNode;
  Icon: IconComponent;
  iconClass: string;
  valueClass: string;
}

interface AlertTile {
  key: string;
  label: string;
  value: number;
  description: string;
  cta: string;
  target: string;
  Icon: IconComponent;
  cardClass: string;
  pillClass: string;
  accentClass: string;
  ringClass: string;
}

interface NavCard {
  key: string;
  title: string;
  description: string;
  cta: string;
  path: string;
  target: string;
  Icon: IconComponent;
  iconClass: string;
  ctaClass: string;
  hoverClass: string;
}

export default function SalesDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: summary, isLoading, error: summaryError, refetch: refetchSummary } = useSalesDashboard();
  const loadError = summaryError ?? null;
  const { data: quotations } = useSalesQuotations();
  const { data: orders } = useSalesOrders();
  const canWrite = hasPermission('sales:write');
  const fmtCurrency = useFormatCurrency();

  // Display-only value of the draft quotations (same collection the summary
  // counts), so the KPI hint shows a real figure instead of a mock number.
  const draftQuotationsValue = useMemo(
    () => (quotations ?? []).filter((q) => q.status === 'draft').reduce((sum, q) => sum + (q.total ?? 0), 0),
    [quotations],
  );

  const kpiCards: KpiCard[] = summary
    ? [
        {
          key: 'draftQuotations',
          label: 'عروض مسودة',
          value: summary.draftQuotations,
          hint: (
            <>
              بقيمة{' '}
              <bdi className="font-warm-mono tabular-nums">{fmtCurrency(draftQuotationsValue)}</bdi>
            </>
          ),
          Icon: FilePenLine,
          iconClass: 'text-light-on-surface-variant dark:text-dark-on-surface-variant',
          valueClass: 'text-light-on-surface dark:text-dark-on-surface',
        },
        {
          key: 'pendingOrders',
          label: 'أوامر معلقة',
          value: summary.pendingOrders,
          hint: 'بانتظار الاعتماد',
          Icon: Hourglass,
          iconClass: 'text-light-warning dark:text-dark-warning',
          valueClass: 'text-light-warning dark:text-dark-warning',
        },
        {
          key: 'processingOrders',
          label: 'قيد التنفيذ',
          value: summary.processingOrders,
          hint: 'جاري التجهيز والشحن',
          Icon: RefreshCw,
          iconClass: 'text-light-info dark:text-dark-info',
          valueClass: 'text-light-info dark:text-dark-info',
        },
        {
          key: 'completedOrders',
          label: 'مكتملة',
          value: summary.completedOrders,
          hint: 'أوامر مكتملة ومسلَّمة',
          Icon: CircleCheck,
          iconClass: 'text-light-success dark:text-dark-success',
          valueClass: 'text-light-success dark:text-dark-success',
        },
        {
          key: 'pendingDeliveries',
          label: 'توصيلات معلقة',
          value: summary.pendingDeliveries,
          hint: 'جاهزة للالتقاط والتغليف',
          Icon: Truck,
          iconClass: 'text-light-primary dark:text-dark-primary',
          valueClass: 'text-light-primary dark:text-dark-primary',
        },
        {
          key: 'totalRevenue',
          label: 'إجمالي الإيرادات',
          value: fmtCurrency(summary.totalRevenue),
          hint: 'مجموع أوامر البيع المكتملة (كل الفترات) بالعملة الحالية',
          Icon: Banknote,
          iconClass: 'text-light-secondary dark:text-dark-secondary',
          valueClass: 'text-light-secondary dark:text-dark-secondary',
        },
      ]
    : [];

  // Display-only operational alerts computed from already-loaded quotes/orders.
  const alerts = useMemo<AlertTile[]>(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const start = startOfToday.getTime();
    const daysLeftOf = (t: number) => Math.ceil((t - start) / 86_400_000);
    const expiredDrafts = (quotations ?? []).filter(
      (q) => q.status === 'draft' && (q.validUntil?.toDate?.()?.getTime() ?? Number.POSITIVE_INFINITY) < start,
    ).length;
    const expiringDrafts = (quotations ?? []).filter((q) => {
      if (q.status !== 'draft') return false;
      const d = daysLeftOf(q.validUntil?.toDate?.()?.getTime() ?? Number.POSITIVE_INFINITY);
      return d >= 0 && d <= 7;
    }).length;
    const overdueOrders = (orders ?? []).filter(
      (o) => o.status !== 'completed' && o.status !== 'cancelled' && (o.deliveryDate?.toDate?.()?.getTime() ?? Number.POSITIVE_INFINITY) < start,
    ).length;
    return [
      {
        key: 'expired',
        label: 'عروض منتهية',
        value: expiredDrafts,
        description: 'عروض أسعار تجاوزت تاريخ الصلاحية وتحتاج لتجديد التسعير أو الإغلاق.',
        cta: 'عرض العروض المنتهية',
        target: '/sales/quotations',
        Icon: PackageX,
        cardClass:
          'border-light-error/40 bg-light-error-container/25 hover:bg-light-error-container/40 dark:border-dark-error/40 dark:bg-dark-error-container/20 dark:hover:bg-dark-error-container/30',
        pillClass:
          'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
        accentClass: 'text-light-error dark:text-dark-error',
        ringClass: 'focus-visible:ring-light-error dark:focus-visible:ring-dark-error',
      },
      {
        key: 'expiring',
        label: 'تنتهي خلال 7 أيام',
        value: expiringDrafts,
        description: 'عروض أسعار نشطة تنتهي صلاحيتها هذا الأسبوع — يُنصح بمتابعة العملاء.',
        cta: 'مراجعة العروض القريبة',
        target: '/sales/quotations',
        Icon: Clock,
        cardClass:
          'border-light-warning/40 bg-light-warning-container/30 hover:bg-light-warning-container/45 dark:border-dark-warning/40 dark:bg-dark-warning-container/20 dark:hover:bg-dark-warning-container/30',
        pillClass:
          'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
        accentClass: 'text-light-warning dark:text-dark-warning',
        ringClass: 'focus-visible:ring-light-warning dark:focus-visible:ring-dark-warning',
      },
      {
        key: 'overdue',
        label: 'طلبات تجاوزت التسليم',
        value: overdueOrders,
        description: 'أوامر بيع تخطت تاريخ التسليم المتفق عليه وبانتظار الالتقاط أو الشحن.',
        cta: 'متابعة الطلبات المتأخرة',
        target: '/sales/orders',
        Icon: AlertTriangle,
        cardClass:
          'border-light-primary/40 bg-light-surface-container-lowest hover:bg-light-surface-container dark:border-dark-primary/40 dark:bg-dark-surface-container-low dark:hover:bg-dark-surface-container',
        pillClass:
          'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
        accentClass: 'text-light-primary dark:text-dark-primary',
        ringClass: 'focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
      },
    ];
  }, [quotations, orders]);

  // Every card below navigates to a page the app already has; nothing is
  // invented from the mockup's sample customers/amounts.
  const navCards: NavCard[] = [
    {
      key: 'quotations',
      title: 'عروض الأسعار',
      description: 'إنشاء عروض متعددة البنود، التحقق من قوائم الأسعار والمخزون، والتحويل لأوامر بيع.',
      cta: 'فتح عروض الأسعار',
      path: '/sales/quotations',
      target: '/sales/quotations',
      Icon: ReceiptText,
      iconClass:
        'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
      ctaClass: 'text-light-primary dark:text-dark-primary',
      hoverClass: 'hover:border-light-primary dark:hover:border-dark-primary',
    },
    {
      key: 'orders',
      title: 'أوامر البيع',
      description: 'إدارة ومتابعة أوامر البيع، تأكيدها، وإصدار التوصيلات منها.',
      cta: 'فتح أوامر البيع',
      path: '/sales/orders',
      target: '/sales/orders',
      Icon: ShoppingCart,
      iconClass:
        'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
      ctaClass: 'text-light-secondary dark:text-dark-secondary',
      hoverClass: 'hover:border-light-secondary dark:hover:border-dark-secondary',
    },
    {
      key: 'deliveries',
      title: 'التوصيلات',
      description: 'متابعة توصيل الطلبات للعملاء، الالتقاط والتغليف، وتأكيد التسليم.',
      cta: 'فتح التوصيلات',
      path: '/sales/deliveries',
      target: '/sales/deliveries',
      Icon: Truck,
      iconClass:
        'bg-light-surface-container-high text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface',
      ctaClass: 'text-light-primary dark:text-dark-primary',
      hoverClass: 'hover:border-light-primary dark:hover:border-dark-primary',
    },
  ];

  return (
    <div className="stitch-warm flex flex-col gap-gutter-xl bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            ملخص المبيعات
          </h1>
          <p className="mt-gutter-xs max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            متابعة عروض الأسعار، أوامر البيع، التوصيلات المعلقة والإيرادات الشهرية
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button type="button" onClick={() => navigate('/sales/quotations')} className={headerPrimary}>
              <Plus className="h-5 w-5" aria-hidden />
              <span>عروض الأسعار</span>
            </button>
            <button type="button" onClick={() => navigate('/sales/orders')} className={headerButton}>
              <ReceiptText className="h-5 w-5" aria-hidden />
              <span>أوامر البيع</span>
            </button>
            <button type="button" onClick={() => navigate('/sales/deliveries')} className={headerButton}>
              <Truck className="h-5 w-5" aria-hidden />
              <span>التوصيلات</span>
            </button>
          </div>
        )}
      </header>

      {/* Error banner with retry */}
      {loadError && (
        <section
          role="alert"
          aria-label="خطأ في تحميل لوحة المبيعات"
          className="flex flex-col items-start justify-between gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/35 p-gutter-lg sm:flex-row sm:items-center dark:border-dark-error dark:bg-dark-error-container/35"
        >
          <div className="flex items-start gap-gutter-md">
            <AlertTriangle className="h-7 w-7 shrink-0 text-light-error dark:text-dark-error" aria-hidden />
            <div>
              <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
                تعذّر تحميل بيانات لوحة المبيعات
              </h2>
              <p className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
                الأرقام أدناه غير محدّثة. تحقق من اتصال الشبكة أو أعد المحاولة.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetchSummary()}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            إعادة المحاولة
          </button>
        </section>
      )}

      {/* Six KPI cards */}
      <section
        aria-label="مؤشرات المبيعات الرئيسية"
        aria-busy={isLoading || undefined}
        className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
      >
        {isLoading
          ? Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className={`${cardShell} flex h-[118px] animate-pulse flex-col gap-2 p-gutter-md`}>
                <div className="h-4 w-2/3 rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-7 w-1/2 rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-3 w-full rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))
          : kpiCards.map((card) => {
              const Icon = card.Icon;
              return (
                <article key={card.key} className={`${cardShell} flex flex-col gap-1 p-gutter-md`}>
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {card.label}
                    </span>
                    <Icon className={`h-5 w-5 shrink-0 ${card.iconClass}`} aria-hidden />
                  </div>
                  <div className={`font-warm-mono text-warm-headline-md font-semibold tabular-nums ${card.valueClass}`}>
                    <bdi>{card.value}</bdi>
                  </div>
                  <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {card.hint}
                  </div>
                </article>
              );
            })}
      </section>

      {/* Operational alerts */}
      <section className="flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <h2 className="flex items-center gap-gutter-xs font-warm-headline text-warm-title-lg">
            <AlertTriangle className="h-[22px] w-[22px] text-light-warning dark:text-dark-warning" aria-hidden />
            <span>تنبيهات تشغيلية</span>
          </h2>
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            اضغط على أي تنبيه لعرض القائمة المرتبطة
          </span>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className={`${cardShell} h-[150px] animate-pulse`} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
            {alerts.map((alert) => {
              const Icon = alert.Icon;
              return (
                <button
                  key={alert.key}
                  type="button"
                  onClick={() => navigate(alert.target)}
                  aria-label={`${alert.label}: ${alert.value}`}
                  className={`flex min-h-[44px] flex-col gap-gutter-sm rounded-warm-md border p-gutter-lg text-start transition-colors duration-100 focus:outline-none focus-visible:ring-2 ${alert.cardClass} ${alert.ringClass}`}
                >
                  <div className="flex w-full items-center justify-between gap-gutter-sm">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-warm-label text-warm-label-sm ${alert.pillClass}`}
                    >
                      <Icon className="h-4 w-4" aria-hidden />
                      <span>{alert.label}</span>
                    </span>
                    <span
                      className={`font-warm-mono text-warm-headline-md font-semibold tabular-nums ${
                        alert.value > 0 ? alert.accentClass : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                      }`}
                      dir="ltr"
                    >
                      {alert.value}
                    </span>
                  </div>
                  <p className="font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
                    {alert.description}
                  </p>
                  <div className={`mt-auto flex items-center gap-1 font-warm-label text-warm-label-sm ${alert.accentClass}`}>
                    <span>{alert.cta}</span>
                    <ArrowLeft className="h-4 w-4" aria-hidden />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Quick navigation */}
      <section className="flex flex-col gap-gutter-md">
        <h2 className="font-warm-headline text-warm-title-lg">التنقل السريع</h2>
        <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
          {navCards.map((card) => {
            const Icon = card.Icon;
            return (
              <button
                key={card.key}
                type="button"
                onClick={() => navigate(card.target)}
                className={`flex flex-col justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg text-start transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:focus-visible:ring-dark-primary ${card.hoverClass}`}
              >
                <div className="flex w-full items-start justify-between gap-gutter-sm">
                  <span className={`flex h-11 w-11 items-center justify-center rounded-warm-md ${card.iconClass}`}>
                    <Icon className="h-6 w-6" aria-hidden />
                  </span>
                  <span
                    className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    dir="ltr"
                  >
                    {card.path}
                  </span>
                </div>
                <div>
                  <h3 className="font-warm-headline text-warm-title-md">{card.title}</h3>
                  <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {card.description}
                  </p>
                </div>
                <div className={`flex items-center gap-1 font-warm-label text-warm-label-md ${card.ctaClass}`}>
                  <span>{card.cta}</span>
                  <ArrowLeft className="h-[18px] w-[18px]" aria-hidden />
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
