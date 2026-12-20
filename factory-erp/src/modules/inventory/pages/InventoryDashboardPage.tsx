import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  Barcode,
  Boxes,
  CalendarX,
  FileWarning,
  LayoutGrid,
  QrCode,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useStockSummary, useLowStock, useNegativeStock, useExpiringLots } from '../hooks/useInventory';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useExpiryAlertDays } from '../../../hooks/useGeneralSettings';
import { InventorySummaryCards } from '../components/InventorySummaryCards';
import { toDateSafe, fmtNum as arNum } from '../../../lib/arLocale';
import { cn } from '../../../lib/utils';

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The panel shell, skeleton and alert line are shared by the three lists below
 * so each one keeps its OWN independent loading / error / empty state while
 * looking the same. Nothing here holds state or data.
 * ------------------------------------------------------------------------- */

type PanelTone = 'warning' | 'error';

const TONE_ICON: Record<PanelTone, string> = {
  warning: 'text-light-warning dark:text-dark-warning',
  error: 'text-light-error dark:text-dark-error',
};

const TONE_BADGE: Record<PanelTone, string> = {
  warning:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  error:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

interface InventoryPanelProps {
  title: string;
  icon: LucideIcon;
  tone: PanelTone;
  /** Real count/claim; omitted while the panel is loading or failed. */
  badge?: ReactNode;
  badgeTitle?: string;
  isLoading: boolean;
  error: unknown;
  errorMessage: string;
  onRetry: () => void;
  isEmpty: boolean;
  emptyMessage: string;
  footer?: ReactNode;
  children: ReactNode;
}

function InventoryPanel({
  title,
  icon: Icon,
  tone,
  badge,
  badgeTitle,
  isLoading,
  error,
  errorMessage,
  onRetry,
  isEmpty,
  emptyMessage,
  footer,
  children,
}: InventoryPanelProps) {
  return (
    <article className="flex flex-col justify-between overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
      <div>
        <header className="flex items-center justify-between gap-2 border-b border-light-outline-variant bg-light-surface-container-low/60 px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container/60">
          <div className="flex min-w-0 items-center gap-gutter-xs">
            <Icon className={cn('h-5 w-5 shrink-0', TONE_ICON[tone])} aria-hidden />
            <h2 className="truncate font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
              {title}
            </h2>
          </div>
          {badge && (
            <span
              title={badgeTitle}
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-warm-label text-warm-label-sm',
                TONE_BADGE[tone],
              )}
            >
              {badge}
            </span>
          )}
        </header>

        {error ? (
          // A failed read must never claim the warehouse is healthy: the error
          // branch comes before the empty-state copy.
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-gutter-sm bg-light-error-container/40 px-gutter-lg py-gutter-md dark:bg-dark-error-container/40"
          >
            <span className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{errorMessage}</span>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-[44px] shrink-0 items-center rounded-warm border border-light-error px-gutter-md font-warm-label text-warm-label-sm text-light-error transition-colors hover:bg-light-error/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:border-dark-error dark:text-dark-error dark:hover:bg-dark-error/10 dark:focus-visible:ring-dark-error"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : isLoading ? (
          <div className="flex animate-pulse flex-col gap-3 p-gutter-lg" aria-busy="true" aria-label={`جارٍ تحميل ${title}`}>
            {Array.from({ length: 3 }).map((_, index) => (
              <div
                key={index}
                className="h-10 rounded bg-light-surface-container-high dark:bg-dark-surface-container-high"
              />
            ))}
          </div>
        ) : isEmpty ? (
          <div className="p-gutter-xl text-center">
            <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {emptyMessage}
            </p>
          </div>
        ) : (
          children
        )}
      </div>

      {footer && (
        <footer className="border-t border-light-outline-variant bg-light-surface-container-low/40 px-gutter-lg py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container/40">
          {footer}
        </footer>
      )}
    </article>
  );
}

const listRowClass =
  'flex items-center justify-between gap-gutter-sm px-gutter-lg py-3 transition-colors hover:bg-light-surface-container-low/50 dark:hover:bg-dark-surface-container/40';
const listClass = 'divide-y divide-light-outline-variant dark:divide-dark-outline-variant';
const itemLinkClass =
  'block truncate font-warm-label text-warm-label-md text-light-primary hover:underline dark:text-dark-primary';
const itemMetaClass =
  'block truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
const footerLinkClass =
  'inline-flex items-center gap-1 font-warm-label text-warm-label-md text-light-primary hover:underline dark:text-dark-primary';

const NAV_SHORTCUTS: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/inventory/stock-levels', label: 'عرض مستويات المخزون', icon: Boxes },
  { to: '/inventory/movements', label: 'عرض الحركات', icon: ArrowLeftRight },
  { to: '/inventory/transfers', label: 'عرض التحويلات', icon: ArrowLeftRight },
  { to: '/inventory/lots', label: 'تتبع الدفعات', icon: QrCode },
  { to: '/inventory/serial-numbers', label: 'الأرقام التسلسلية', icon: Barcode },
  { to: '/inventory/warehouse-layout', label: 'تخطيط المستودع', icon: LayoutGrid },
];

export default function InventoryDashboardPage() {
  // `error` was discarded on the summary and no panel carried a loading flag.
  // A failed summary read rendered as an absent KPI row, and during load each
  // panel announced its "all clear" copy before repainting — the exact failure
  // this file's own comment at the useReferenceData line warns about.
  const { data: summary, isLoading: summaryLoading, error: summaryError, refetch: refetchSummary } = useStockSummary();
  const { data: lowStock, isLoading: lowStockLoading, error: lowStockError, refetch: refetchLowStock } = useLowStock();
  const { data: negativeStock, isLoading: negativeStockLoading, error: negativeStockError, refetch: refetchNegativeStock } = useNegativeStock();
  // Near-expiry window comes from General Settings (expiryAlertDays), so the
  // dashboard warning honors the configured grace period instead of a constant.
  const expiryAlertDays = useExpiryAlertDays();
  const { data: expiringLots, isLoading: expiringLotsLoading, error: expiringLotsError, refetch: refetchExpiringLots } = useExpiringLots(expiryAlertDays);
  // A failed read must never claim the warehouse is healthy: each panel below
  // branches on its own query error instead of rendering the empty-state copy.
  const { productsMap, warehousesMap } = useReferenceData();

  return (
    <div className="stitch-warm flex flex-col gap-gutter-xl bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            لوحة التحكم - المخزون
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            نظرة عامة على مستويات المخزون والتحويلات
          </p>
        </div>
      </header>

      {/* Six headline KPI cards */}
      <section aria-label="مؤشرات المخزون الرئيسية" className="flex flex-col gap-gutter-md">
        {summaryError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
          >
            <div className="flex items-center gap-gutter-sm">
              <TriangleAlert className="h-5 w-5 shrink-0" aria-hidden />
              <span className="font-warm-label text-warm-label-md">تعذّر تحميل ملخص المخزون — الأرقام الرئيسية غير متاحة.</span>
            </div>
            <button
              type="button"
              onClick={() => { void refetchSummary(); }}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-warm border border-light-error bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-error transition-colors hover:bg-light-error/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:border-dark-error dark:bg-dark-surface-container dark:text-dark-error dark:hover:bg-dark-error/10 dark:focus-visible:ring-dark-error"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : (
          <InventorySummaryCards summary={summary} isLoading={summaryLoading} />
        )}
      </section>

      {/* Three side-by-side action panels */}
      <section aria-label="العناصر التي تتطلب إجراءً فورياً" className="grid grid-cols-1 gap-gutter-md lg:grid-cols-3">
        <InventoryPanel
          title="منتجات منخفضة المخزون"
          icon={TriangleAlert}
          tone="warning"
          badge={
            lowStock && lowStock.length > 0 ? (
              <>
                <span className="font-warm-mono tabular-nums">{arNum(lowStock.length)}</span>
                <span>تحت الحد</span>
              </>
            ) : undefined
          }
          isLoading={lowStockLoading}
          error={lowStockError}
          errorMessage="تعذّر تحميل المنتجات منخفضة المخزون."
          onRetry={() => { void refetchLowStock(); }}
          isEmpty={!lowStock || lowStock.length === 0}
          emptyMessage="لا توجد منتجات منخفضة المخزون"
          footer={
            lowStock && lowStock.length > 5 ? (
              <Link to="/inventory/stock-levels?lowStock=true" className={footerLinkClass}>
                <span>عرض كل {arNum(lowStock.length)} منتج</span>
                <ArrowLeft className="h-[18px] w-[18px]" aria-hidden />
              </Link>
            ) : undefined
          }
        >
          <ul className={listClass}>
            {lowStock?.slice(0, 5).map((item) => (
              <li key={item.id} className={listRowClass}>
                <div className="min-w-0">
                  <Link
                    to="/inventory/stock-levels?lowStock=true"
                    className={itemLinkClass}
                    title={item.productName || productsMap.get(item.productId) || item.productCode || item.productId}
                  >
                    {item.productName || productsMap.get(item.productId) || item.productCode || item.productId}
                  </Link>
                  <span className={itemMetaClass}>
                    {item.productCode ? <><bdi dir="ltr">{item.productCode}</bdi> • </> : ''}
                    {warehousesMap.get(item.warehouseId)?.name ?? '—'}
                  </span>
                </div>
                <div className="shrink-0">
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full px-2 py-0.5 font-warm-mono text-warm-mono-sm tabular-nums',
                      item.quantity <= 0
                        ? 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container'
                        : 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
                    )}
                  >
                    {/* C3: the `/` and both figures are ONE LTR isolate, so the
                        neutral slash cannot migrate and the pair cannot break
                        mid-number. */}
                    <bdi dir="ltr">{item.quantity} / {item.minimumStockLevel}</bdi>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </InventoryPanel>

        <InventoryPanel
          title="مخزون سالب"
          icon={FileWarning}
          tone="error"
          badge={
            negativeStock && negativeStock.length > 0 ? (
              <>
                <span className="font-warm-mono tabular-nums">{arNum(negativeStock.length)}</span>
                <span>يتطلب تسوية</span>
              </>
            ) : undefined
          }
          isLoading={negativeStockLoading}
          error={negativeStockError}
          errorMessage="تعذّر تحميل عناصر المخزون السالب."
          onRetry={() => { void refetchNegativeStock(); }}
          isEmpty={!negativeStock || negativeStock.length === 0}
          emptyMessage="لا يوجد مخزون سالب"
          footer={
            negativeStock && negativeStock.length > 5 ? (
              // The negative-stock drill-down linked to the UNFILTERED list,
              // so the five rows just shown could not be isolated. The page
              // now honours ?lowStock=true, which covers the negative tail.
              <Link to="/inventory/stock-levels?lowStock=true" className={footerLinkClass}>
                <span>عرض كل {arNum(negativeStock.length)} منتج</span>
                <ArrowLeft className="h-[18px] w-[18px]" aria-hidden />
              </Link>
            ) : undefined
          }
        >
          <ul className={listClass}>
            {negativeStock?.slice(0, 5).map((item) => (
              <li key={item.id} className={listRowClass}>
                <div className="min-w-0">
                  <Link
                    to="/inventory/stock-levels?lowStock=true"
                    className={itemLinkClass}
                    title={item.productName || productsMap.get(item.productId) || item.productCode || item.productId}
                  >
                    {item.productName || productsMap.get(item.productId) || item.productCode || item.productId}
                  </Link>
                  <span className={itemMetaClass}>
                    {item.productCode ? <><bdi dir="ltr">{item.productCode}</bdi> • </> : ''}
                    {warehousesMap.get(item.warehouseId)?.name ?? '—'}
                  </span>
                </div>
                <div className="shrink-0">
                  <span className="inline-flex items-center rounded-full bg-light-error-container px-2 py-0.5 font-warm-mono text-warm-mono-sm font-semibold tabular-nums text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
                    <bdi dir="ltr">{item.quantity}</bdi>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </InventoryPanel>

        <InventoryPanel
          title="دفعات قاربت على الانتهاء"
          icon={CalendarX}
          tone="warning"
          badge={
            <>
              <span>خلال</span>
              <span className="font-warm-mono tabular-nums">{arNum(expiryAlertDays)}</span>
              <span>يوم</span>
            </>
          }
          badgeTitle="نافذة التنبيه مأخوذة من الإعدادات العامة"
          isLoading={expiringLotsLoading}
          error={expiringLotsError}
          errorMessage="تعذّر تحميل الدفعات القريبة من الانتهاء."
          onRetry={() => { void refetchExpiringLots(); }}
          isEmpty={!expiringLots || expiringLots.length === 0}
          emptyMessage="لا توجد دفعات قاربت على الانتهاء"
          footer={
            expiringLots && expiringLots.length > 5 ? (
              <Link to="/inventory/lots" className={footerLinkClass}>
                <span>عرض كل {arNum(expiringLots.length)} دفعة</span>
                <ArrowLeft className="h-[18px] w-[18px]" aria-hidden />
              </Link>
            ) : undefined
          }
        >
          <ul className={listClass}>
            {expiringLots?.slice(0, 5).map((lot) => (
              <li key={lot.id} className={listRowClass}>
                <div className="min-w-0">
                  <Link to="/inventory/lots" className={itemLinkClass} title={lot.lotNumber}>
                    <bdi dir="ltr" className="font-warm-mono">{lot.lotNumber}</bdi>
                  </Link>
                  <span className={itemMetaClass}>
                    {lot.productName || productsMap.get(lot.productId) || lot.productId}
                    {' • '}
                    {warehousesMap.get(lot.warehouseId)?.name ?? '—'}
                  </span>
                </div>
                <div className="shrink-0">
                  <span className="inline-flex items-center rounded-full bg-light-warning-container px-2 py-0.5 font-warm-mono text-warm-mono-sm tabular-nums text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                    <bdi dir="ltr">{toDateSafe(lot.expiryDate)?.toLocaleDateString('ar-EG') ?? '—'}</bdi>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </InventoryPanel>
      </section>

      {/* Six secondary navigation shortcut buttons */}
      <section
        aria-label="روابط سريعة لشاشات المخزون"
        className="flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          الانتقال السريع إلى شاشات المخزون
        </div>
        {/*
          B30 — six `inline-flex h-9 px-4` navigation links ≈745px in a `flex
          gap-4` row with no wrap: at a 320px viewport only the first one fit and
          the rest were pushed off-screen. `flex-wrap` + the tighter `gap-2` let
          them reflow onto as many rows as the width needs, and the mockup's
          44px minimum height keeps the touch target honest.
        */}
        <div className="flex flex-wrap items-center gap-gutter-sm">
          {NAV_SHORTCUTS.map((shortcut, index) => {
            const Icon = shortcut.icon;
            const primary = index === 0;
            return (
              <Link
                key={shortcut.to}
                to={shortcut.to}
                className={cn(
                  'inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm px-gutter-lg font-warm-label text-warm-label-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
                  primary
                    ? 'bg-light-primary text-light-on-primary hover:bg-light-primary/95 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary/95'
                    : 'border border-light-outline-variant bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high',
                )}
              >
                <Icon
                  className={cn(
                    'h-5 w-5 shrink-0',
                    !primary && 'text-light-on-surface-variant dark:text-dark-on-surface-variant',
                  )}
                  aria-hidden
                />
                <span>{shortcut.label}</span>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
