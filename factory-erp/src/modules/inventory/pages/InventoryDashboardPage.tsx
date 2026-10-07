import { useStockSummary, useLowStock, useNegativeStock, useExpiringLots } from '../hooks/useInventory';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useExpiryAlertDays } from '../../../hooks/useGeneralSettings';
import { InventorySummaryCards } from '../components/InventorySummaryCards';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { toDateSafe } from '../../../lib/arLocale';
import { Link } from 'react-router-dom';
import { cn } from '../../../lib/utils';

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
    <EntityPageLayout
      title="لوحة التحكم - المخزون"
      description="نظرة عامة على مستويات المخزون والتحويلات"
    >
      <div className="space-y-6">
        {summaryError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
            <span className="text-destructive">تعذّر تحميل ملخص المخزون — الأرقام الرئيسية غير متاحة.</span>
            <button onClick={() => { void refetchSummary(); }} className="text-primary hover:underline">حاول مرة أخرى</button>
          </div>
        ) : (
          <InventorySummaryCards summary={summary} isLoading={summaryLoading} />
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
            <h3 className="mb-3 text-sm font-medium">منتجات منخفضة المخزون</h3>
            {lowStockError ? (
              <div role="alert" className="space-y-1 text-sm">
                <p className="text-destructive">تعذّر تحميل المنتجات منخفضة المخزون.</p>
                <button onClick={() => { void refetchLowStock(); }} className="text-primary hover:underline">حاول مرة أخرى</button>
              </div>
            ) : lowStockLoading ? (
              <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>
            ) : !lowStock || lowStock.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا توجد منتجات منخفضة المخزون</p>
            ) : (
              <div className="space-y-2">
                {lowStock.slice(0, 5).map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <Link
                        to="/inventory/stock-levels?lowStock=true"
                        className="block truncate font-medium text-primary hover:underline"
                        title={item.productName || productsMap.get(item.productId) || item.productCode || item.productId}
                      >
                        {item.productName || productsMap.get(item.productId) || item.productCode || item.productId}
                      </Link>
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.productCode ? `${item.productCode} • ` : ''}{warehousesMap.get(item.warehouseId)?.name ?? '—'}
                      </span>
                    </div>
                    <span className={cn(
                      'shrink-0 whitespace-nowrap font-medium tabular-nums',
                      item.quantity <= 0 ? 'text-red-600' : 'text-amber-700 dark:text-amber-400',
                    )}>
                      {/* C3: the `/` and both figures are ONE LTR isolate, so the
                          neutral slash cannot migrate and the pair cannot break
                          mid-number. */}
                      <bdi dir="ltr">{item.quantity} / {item.minimumStockLevel}</bdi>
                    </span>
                  </div>
                ))}
                {lowStock.length > 5 && (
                  <Link to="/inventory/stock-levels?lowStock=true" className="block text-xs text-primary hover:underline">
                    عرض كل {lowStock.length} منتج
                  </Link>
                )}
              </div>
            )}
          </div>

          <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
            <h3 className="mb-3 text-sm font-medium">مخزون سالب</h3>
            {negativeStockError ? (
              <div role="alert" className="space-y-1 text-sm">
                <p className="text-destructive">تعذّر تحميل الأصناف سالبة المخزون.</p>
                <button onClick={() => { void refetchNegativeStock(); }} className="text-primary hover:underline">حاول مرة أخرى</button>
              </div>
            ) : negativeStockLoading ? (
              <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>
            ) : !negativeStock || negativeStock.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا يوجد مخزون سالب</p>
            ) : (
              <div className="space-y-2">
                {negativeStock.slice(0, 5).map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <Link
                        to="/inventory/stock-levels?lowStock=true"
                        className="block truncate font-medium text-primary hover:underline"
                        title={item.productName || productsMap.get(item.productId) || item.productCode || item.productId}
                      >
                        {item.productName || productsMap.get(item.productId) || item.productCode || item.productId}
                      </Link>
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.productCode ? `${item.productCode} • ` : ''}{warehousesMap.get(item.warehouseId)?.name ?? '—'}
                      </span>
                    </div>
                    <span className="shrink-0 whitespace-nowrap font-medium tabular-nums text-red-600">
                      <bdi dir="ltr">{item.quantity}</bdi>
                    </span>
                  </div>
                ))}
                {negativeStock.length > 5 && (
                  // The negative-stock drill-down linked to the UNFILTERED list,
                  // so the five rows just shown could not be isolated. The page
                  // now honours ?lowStock=true, which covers the negative tail.
                  <Link to="/inventory/stock-levels?lowStock=true" className="block text-xs text-primary hover:underline">
                    عرض كل {negativeStock.length} منتج
                  </Link>
                )}
              </div>
            )}
          </div>

          <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
            <h3 className="mb-3 text-sm font-medium">دفعات قاربت على الانتهاء</h3>
            <p className="mb-2 text-xs text-muted-foreground">خلال {expiryAlertDays} يوماً حسب الإعدادات العامة</p>
            {expiringLotsError ? (
              <div role="alert" className="space-y-1 text-sm">
                <p className="text-destructive">تعذّر تحميل الدفعات قاربت على الانتهاء.</p>
                <button onClick={() => { void refetchExpiringLots(); }} className="text-primary hover:underline">حاول مرة أخرى</button>
              </div>
            ) : expiringLotsLoading ? (
              <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>
            ) : !expiringLots || expiringLots.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا توجد دفعات قاربت على الانتهاء</p>
            ) : (
              <div className="space-y-2">
                {expiringLots.slice(0, 5).map((lot) => (
                  <div key={lot.id} className="flex items-center justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <Link
                        to="/inventory/lots"
                        className="block truncate font-medium text-primary hover:underline"
                        title={lot.lotNumber}
                      >
                        {lot.lotNumber}
                      </Link>
                      <span className="block truncate text-xs text-muted-foreground">
                        {lot.productName || productsMap.get(lot.productId) || lot.productId}
                        {' • '}
                        {warehousesMap.get(lot.warehouseId)?.name ?? '—'}
                      </span>
                    </div>
                    <span className="shrink-0 whitespace-nowrap font-medium tabular-nums text-amber-700 dark:text-amber-400">
                      <bdi dir="ltr">{toDateSafe(lot.expiryDate)?.toLocaleDateString('ar-EG') ?? '—'}</bdi>
                    </span>
                  </div>
                ))}
                {expiringLots.length > 5 && (
                  <Link to="/inventory/lots" className="block text-xs text-primary hover:underline">
                    عرض كل {expiringLots.length} دفعة
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>

        {/*
          B30 — six `inline-flex h-9 px-4` navigation links ≈745px in a `flex
          gap-4` row with no wrap: at a 320px viewport only the first one fit and
          the rest were pushed off-screen. `flex-wrap` + the tighter `gap-2` let
          them reflow onto as many rows as the width needs.
        */}
        <div className="flex flex-wrap gap-2">
          <Link
            to="/inventory/stock-levels"
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            عرض مستويات المخزون
          </Link>
          <Link
            to="/inventory/movements"
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground"
          >
            عرض الحركات
          </Link>
          <Link
            to="/inventory/transfers"
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground"
          >
            عرض التحويلات
          </Link>
          <Link
            to="/inventory/lots"
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground"
          >
            تتبع الدفعات
          </Link>
          <Link
            to="/inventory/serial-numbers"
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground"
          >
            الأرقام التسلسلية
          </Link>
          <Link
            to="/inventory/warehouse-layout"
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground"
          >
            تخطيط المستودع
          </Link>
        </div>
      </div>
    </EntityPageLayout>
  );
}
