import { useStockSummary, useLowStock, useNegativeStock, useExpiringLots } from '../hooks/useInventory';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useExpiryAlertDays } from '../../../hooks/useGeneralSettings';
import { InventorySummaryCards } from '../components/InventorySummaryCards';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { toDateSafe } from '../../../lib/arLocale';
import { Link } from 'react-router-dom';
import { cn } from '../../../lib/utils';

export default function InventoryDashboardPage() {
  const { data: summary, isLoading: summaryLoading } = useStockSummary();
  const { data: lowStock, error: lowStockError } = useLowStock();
  const { data: negativeStock, error: negativeStockError } = useNegativeStock();
  // Near-expiry window comes from General Settings (expiryAlertDays), so the
  // dashboard warning honors the configured grace period instead of a constant.
  const expiryAlertDays = useExpiryAlertDays();
  const { data: expiringLots, error: expiringLotsError } = useExpiringLots(expiryAlertDays);
  // A failed read must never claim the warehouse is healthy: each panel below
  // branches on its own query error instead of rendering the empty-state copy.
  const { productsMap, warehousesMap } = useReferenceData();

  return (
    <EntityPageLayout
      title="لوحة التحكم - المخزون"
      description="نظرة عامة على مستويات المخزون والتحويلات"
    >
      <div className="space-y-6">
        <InventorySummaryCards summary={summary} isLoading={summaryLoading} />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
            <h3 className="mb-3 text-sm font-medium">منتجات منخفضة المخزون</h3>
            {lowStockError ? (
              <p role="alert" className="text-sm text-destructive">تعذّر تحميل المنتجات منخفضة المخزون.</p>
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
              <p role="alert" className="text-sm text-destructive">تعذّر تحميل الأصناف سالبة المخزون.</p>
            ) : !negativeStock || negativeStock.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا يوجد مخزون سالب</p>
            ) : (
              <div className="space-y-2">
                {negativeStock.slice(0, 5).map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <Link
                        to="/inventory/stock-levels"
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
                  <Link to="/inventory/stock-levels" className="block text-xs text-primary hover:underline">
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
              <p role="alert" className="text-sm text-destructive">تعذّر تحميل الدفعات قاربت على الانتهاء.</p>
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
