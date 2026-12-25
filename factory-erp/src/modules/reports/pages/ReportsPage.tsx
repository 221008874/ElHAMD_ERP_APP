import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { inventoryService } from '../../../services/InventoryService';
import { productionService } from '../../../services/ProductionService';
import { qualityService } from '../../../services/QualityService';
import { procurementService } from '../../../services/ProcurementService';
import { useFactoryKpis } from '../../../hooks/useAnalytics';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useUsersMap, userNameOf } from '../../../hooks/useUsers';
import { toGovernedReportData } from '../services/reportExport';
import { useAuthStore } from '../../../stores/authStore';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { CompanyIdentityHeader } from '../../../components/layout/CompanyIdentityHeader';
import { AccountingReportsTab, ReportExportButton } from '../components/AccountingReportComponents';
import { SearchInput, SummaryTile } from '../components/ReportWidgets';
import { summarizeProductionOrders, summarizePurchaseOrders, summarizeQuality, summarizeStockLevels } from '../services/reportAggregates';
import type { Permission } from '../../../constants/permissions';
// C15/D22: one numeral system for the whole module — the two bare
// `toLocaleString()` calls here rendered Latin digits while every accounting
// report rendered Arabic-Indic.
import { fmtCurrency, fmtNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { toDateInputValue } from '../../../services/dateCompatibility';
import { collectAllPages } from '../../../services/BaseService';

type ReportTab = 'overview' | 'stock' | 'production' | 'quality' | 'procurement' | 'accounting';

const PAGE_SIZE = 100;
const SMALL_PAGE_SIZE = 50;

const TABS: { key: ReportTab; label: string; permission: Permission | null }[] = [
  { key: 'overview', label: 'نظرة عامة', permission: null },
  { key: 'stock', label: 'المخزون', permission: 'inventory:read' },
  { key: 'production', label: 'الإنتاج', permission: 'production:read' },
  { key: 'quality', label: 'الجودة', permission: 'quality:read' },
  { key: 'procurement', label: 'المشتريات', permission: 'procurement:read' },
  { key: 'accounting', label: 'المحاسبة', permission: 'accounting:read' },
];

function TabError({ message }: { message: string }) {
  return (
    <p role="alert" className="rounded-warm border border-destructive/40 bg-destructive/5 p-4 text-sm text-light-error dark:text-dark-error">
      تعذّر تحميل بيانات هذا التقرير: {message}
    </p>
  );
}

function TabBody({ isLoading, error, children }: { isLoading: boolean; error: unknown; children: React.ReactNode }) {
  if (isLoading) return <LoadingState />;
  if (error) return <TabError message={toUserMessage(error)} />;
  return <>{children}</>;
}

function TabPagerRow({
  page,
  hasMore,
  onPageChange,
  note,
}: {
  page: number;
  hasMore: boolean;
  onPageChange: (n: number) => void;
  note: string;
}) {
  if (!hasMore) return null;
  return (
    <div className="mt-2 flex items-center justify-between gap-2">
      <button
        type="button"
        onClick={() => onPageChange(page - 1)}
        disabled={page === 0}
        className="rounded-warm border px-3 py-1.5 text-sm disabled:opacity-50"
      >
        السابق
      </button>
      <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{note}</span>
      <button
        type="button"
        onClick={() => onPageChange(page + 1)}
        className="rounded-warm border px-3 py-1.5 text-sm"
      >
        التالي
      </button>
    </div>
  );
}

export default function ReportsPage() {
  const [activeTab, setActiveTab] = useState<ReportTab>('overview');
  const { data: kpis, isLoading: kpisLoading, error: kpisError } = useFactoryKpis();
  const { hasPermission } = useAuthStore();
  const canExport = hasPermission('reports:export');

  const allowed = TABS.map((t) => ({ ...t, allowed: !t.permission || hasPermission(t.permission) }));
  const active = allowed.find((t) => t.key === activeTab);
  const activeAllowed = active?.allowed ?? false;

  return (
    <div className="space-y-6">
      {/* Company letterhead from General Settings — prints with the report. */}
      <CompanyIdentityHeader bordered={false} />
      <section className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">مركز التقارير والتحليلات</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            استعراض وتصدير تقارير الأداء التشغيلي والمالي عبر جميع وحدات المصنع.
          </p>
        </div>
      </section>

      {/* Underline tab bar (Stitch): the same buttons as before, restyled. They
          stay plain buttons rather than ARIA tabs because each one swaps a whole
          report section and none owns a single aria-controls panel. */}
      <div className="stitch-warm flex flex-wrap gap-1 border-b border-light-outline-variant pb-0 dark:border-dark-outline-variant">
        {allowed.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            disabled={!tab.allowed}
            title={tab.allowed ? undefined : 'لا تملك صلاحية قراءة هذا القسم'}
            aria-disabled={!tab.allowed}
            aria-pressed={activeTab === tab.key}
            className={`-mb-px min-h-[44px] border-b-2 px-4 font-warm-label text-warm-label-lg transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-40 ${
              activeTab === tab.key
                ? 'border-light-primary text-light-primary dark:border-dark-primary dark:text-dark-primary'
                : 'border-transparent text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface'
            }`}
          >
            {tab.label}
            {!tab.allowed && <span className="ms-1 text-[10px]">(غير مصرّح)</span>}
          </button>
        ))}
      </div>

      {!activeAllowed ? (
        <p role="alert" className="rounded-warm border border-destructive/40 bg-destructive/5 p-4 text-sm text-light-error dark:text-dark-error">
          لا تملك صلاحية قراءة هذا التقرير. راجع مدير النظام لمنح صلاحية القراءة الخاصة به.
        </p>
      ) : (
        <>
          {activeTab === 'overview' && (
            <TabBody isLoading={kpisLoading} error={kpisError}>
              <OverviewTab kpis={kpis} canExport={canExport} allowedTabs={allowed.filter((t) => t.allowed).map((t) => t.key)} onOpenTab={setActiveTab} />
            </TabBody>
          )}
          {activeTab === 'stock' && <StockTab canExport={canExport} />}
          {activeTab === 'production' && <ProductionTab canExport={canExport} />}
          {activeTab === 'quality' && <QualityTab canExport={canExport} />}
          {activeTab === 'procurement' && <ProcurementTab canExport={canExport} />}
          {activeTab === 'accounting' && <AccountingReportsTab canExport={canExport} />}
        </>
      )}
    </div>
  );
}

function OverviewTab({
  kpis,
  canExport,
  allowedTabs,
  onOpenTab,
}: {
  kpis: ReturnType<typeof useFactoryKpis>['data'];
  canExport: boolean;
  allowedTabs: ReportTab[];
  onOpenTab: (tab: ReportTab) => void;
}) {
  if (!kpis) return null;

  // Domains the account cannot read arrive as null (see AnalyticsService);
  // their sections are omitted rather than rendered as misleading zeros.
  // `tab` links a section to the report tab holding its detail (null when no
  // tab covers the domain). An individual metric may also be null when the
  // domain was readable but the figure was not computable; it renders as '—'
  // rather than as a misleading zero.
  const sections: Array<{ title: string; tab: ReportTab | null; items: Array<{ label: string; value: string | number | null }> }> = [
    ...(kpis.inventory
      ? [{
          title: 'المخزون',
          tab: 'stock' as ReportTab | null,
          items: [
            { label: 'إجمالي المنتجات', value: kpis.inventory.totalProducts },
            { label: 'عناصر المخزون', value: fmtNum(kpis.inventory.totalItems) },
            { label: 'مخزون منخفض', value: kpis.inventory.lowStockCount },
            { label: 'مخزون سالب', value: kpis.inventory.negativeStockCount },
          ],
        }]
      : []),
    ...(kpis.production
      ? [{
          title: 'الإنتاج',
          tab: 'production' as ReportTab | null,
          items: [
            { label: 'قوائم مواد نشطة', value: kpis.production.activeBoms },
            { label: 'أوامر معلقة', value: kpis.production.pendingOrders },
            { label: 'قيد التنفيذ', value: kpis.production.processingOrders },
            { label: 'مكتملة اليوم', value: kpis.production.completedToday },
          ],
        }]
      : []),
    ...(kpis.procurement
      ? [{
          title: 'المشتريات',
          tab: 'procurement' as ReportTab | null,
          items: [
            { label: 'طلبات مفتوحة', value: kpis.procurement.openRequisitions },
            { label: 'بانتظار الموافقة', value: kpis.procurement.pendingApprovals },
            { label: 'أوامر شراء مفتوحة', value: kpis.procurement.openPurchaseOrders },
            { label: 'بانتظار الاستلام', value: kpis.procurement.pendingReceipts },
          ],
        }]
      : []),
    ...(kpis.quality
      ? [{
          title: 'الجودة',
          tab: 'quality' as ReportTab | null,
          items: [
            { label: 'تقارير عدم مطابقة مفتوحة', value: kpis.quality.openNcrs },
            { label: 'تقارير عدم مطابقة حرجة', value: kpis.quality.criticalNcrs },
            { label: 'إجراءات تصحيحية مفتوحة', value: kpis.quality.openCapas },
            { label: 'إجراءات تصحيحية متأخرة', value: kpis.quality.overdueCapas },
            { label: 'معدل المرور الأول', value: `${kpis.quality.currentYield}%` },
          ],
        }]
      : []),
    ...(kpis.maintenance
      ? [{
          title: 'الصيانة',
          tab: null,
          items: [
            { label: 'أوامر صيانة مفتوحة', value: kpis.maintenance.openWorkOrders },
            { label: 'أوامر متأخرة', value: kpis.maintenance.overdueWorkOrders },
            { label: 'معدل التوفر', value: `${kpis.maintenance.availability}%` },
            { label: 'نسبة الوقاية', value: `${kpis.maintenance.preventiveRatio}%` },
          ],
        }]
      : []),
    ...(kpis.mrp
      ? [{
          title: 'تخطيط المتطلبات',
          tab: null,
          items: [
            { label: 'عدد تشغيلات تخطيط المواد', value: kpis.mrp.totalRuns },
            { label: 'أوامر مخططة معلقة', value: kpis.mrp.pendingPlannedOrders },
            { label: 'عناصر مخزون منخفضة', value: kpis.mrp.lowStockItems },
          ],
        }]
      : []),
  ];

  const exportRows = sections.flatMap((section) =>
    section.items.map((item) => ({ section: section.title, metric: item.label, value: item.value })),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-warm-headline text-warm-headline-sm">مؤشرات الأداء الحالية</h2>
        <ReportExportButton
          canExport={canExport}
          getData={() =>
            toGovernedReportData(
              exportRows,
              [
                { key: 'section', label: 'القسم' },
                { key: 'metric', label: 'المؤشر' },
                { key: 'value', label: 'القيمة' },
              ],
              'factory-overview-report',
              {
                reportName: 'نظرة عامة على المصنع',
                meta: { 'وقت التوليد': kpis.generatedAt.toLocaleString('ar-EG') },
              },
            )
          }
        />
      </div>
      {sections.map((section) => (
        <div key={section.title}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-semibold">{section.title}</h3>
            {section.tab && allowedTabs.includes(section.tab) && (
              <button
                type="button"
                onClick={() => onOpenTab(section.tab as ReportTab)}
                className="text-xs text-light-primary hover:underline dark:text-dark-primary"
              >
                فتح تقرير {section.title} ←
              </button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {section.items.map((item) => (
              <div key={item.label} className="rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container p-3">
                <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{item.label}</p>
                <p className="mt-1 text-xl font-bold">{item.value ?? '—'}</p>
              </div>
            ))}
          </div>
        </div>
      ))}
      {sections.length === 0 && (
        <p className="rounded-warm bg-muted/50 p-6 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          لا توجد أقسام متاحة لصلاحياتك الحالية.
        </p>
      )}
      <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
        آخر تحديث: {kpis.generatedAt.toLocaleTimeString('ar-EG')}
      </p>
    </div>
  );
}

function StockTab({ canExport }: { canExport: boolean }) {
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState<unknown[]>([]);
  const query = useQuery({
    queryKey: ['report-stock-levels', page],
    queryFn: () => inventoryService.listStockLevels({ pageSize: PAGE_SIZE, cursor: cursors[page] }),
    placeholderData: (prev) => prev,
  });
  const { productName, warehouseName } = useReferenceData();
  const levels = query.data?.data;
  const [search, setSearch] = useState('');
  // One pass over the loaded page feeds both the tiles and the table filter:
  // the numbers on the tiles always describe exactly the rows the search shows.
  const summary = useMemo(() => summarizeStockLevels(levels ?? []), [levels]);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return levels ?? [];
    return (levels ?? []).filter((l) =>
      [productName(l.productId), warehouseName(l.warehouseId), l.batchNumber, l.lotNumber, l.locationBin, l.serialNumber]
        .some((value) => (value ?? '').toLowerCase().includes(term)),
    );
  }, [levels, search, productName, warehouseName]);

  const goToPage = (next: number) => {
    if (next < 0) return;
    if (next > page && !query.data?.hasMore) return;
    setCursors((prev) => {
      const carried = prev.slice(0, page + 1);
      if (query.data?.lastCursor) carried[page + 1] = query.data.lastCursor;
      return carried;
    });
    setPage(next);
  };

  return (
    <TabBody isLoading={query.isLoading} error={query.error}>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-semibold">مستويات المخزون</h2>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={search} onChange={setSearch} placeholder="بحث بالمنتج أو المستودع أو الدفعة" label="بحث في مستويات المخزون" />
          <ReportExportButton
            canExport={canExport}
            getData={async () => {
              // Export the whole filtered set, not the page on screen: page
              // cursors are a browsing device, and a file that silently stops at
              // row 100 is a wrong report rather than a smaller one.
              const { rows, complete } = await collectAllPages((cursor) =>
                inventoryService.listStockLevels({ pageSize: PAGE_SIZE, cursor }),
              );
              const term = search.trim().toLowerCase();
              const filtered = term
                ? rows.filter((l) =>
                    [productName(l.productId), warehouseName(l.warehouseId), l.batchNumber, l.lotNumber, l.locationBin, l.serialNumber]
                      .some((value) => (value ?? '').toLowerCase().includes(term)),
                  )
                : rows;
              return toGovernedReportData(
                filtered.map((l) => ({
                   // The id is not a name: resolve exactly what the table shows.
                   product: productName(l.productId),
                   warehouse: warehouseName(l.warehouseId),
                   locationBin: l.locationBin ?? '',
                   quantity: l.quantity,
                   minimumStockLevel: l.minimumStockLevel,
                   batchNumber: l.batchNumber ?? '',
                   lotNumber: l.lotNumber ?? '',
                   // Stored dates come back as Firestore Timestamps: format
                   // through the shared codec instead of exporting the object.
                   expiryDate: toDateInputValue(l.expiryDate),
                 })),
                [
                  { key: 'product', label: 'المنتج' },
                  { key: 'warehouse', label: 'المستودع' },
                  { key: 'locationBin', label: 'الموقع' },
                  { key: 'quantity', label: 'الكمية' },
                  { key: 'minimumStockLevel', label: 'الحد الأدنى' },
                  { key: 'batchNumber', label: 'الدفعة' },
                  { key: 'lotNumber', label: 'اللوت' },
                  { key: 'expiryDate', label: 'الانتهاء' },
                ],
                'stock-levels-report',
                {
                  reportName: 'تقرير مستويات المخزون',
                  meta: {
                    'عدد الصفوف': filtered.length,
                    ...(term ? { 'البحث': search.trim() } : {}),
                    ...(complete ? {} : { 'تنبيه': `تم تصدير أول ${filtered.length} صف فقط (حد القراءة)` }),
                  },
                },
              );
            }}
          />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <SummaryTile label="إجمالي الكمية" value={fmtNum(summary.totalQuantity)} hint={`${fmtNum(summary.items)} بند مخزون في الصفحة`} tone="primary" />
          <SummaryTile label="مخزون منخفض" value={fmtNum(summary.lowStock)} hint="عند الحد الأدنى أو أقل" tone={summary.lowStock > 0 ? 'warning' : 'success'} />
          <SummaryTile label="مخزون سالب" value={fmtNum(summary.negative)} hint="يتطلب جردًا وتسوية" tone={summary.negative > 0 ? 'error' : 'success'} />
          <SummaryTile label="منتهي الصلاحية" value={fmtNum(summary.expired)} hint="تاريخ الانتهاء مضى" tone={summary.expired > 0 ? 'error' : 'success'} />
          <SummaryTile label="ينتهي خلال ٣٠ يومًا" value={fmtNum(summary.expiringSoon)} hint="جدّد أو استهلك أولًا" tone={summary.expiringSoon > 0 ? 'warning' : 'success'} />
        </div>
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المستودع</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الكمية</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الحد الأدنى</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الدفعة/اللوت</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((l) => (
                <tr key={l.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2">{productName(l.productId)}</td>
                  <td className="px-3 py-2">{warehouseName(l.warehouseId)}</td>
                  <td className={`px-3 py-2 font-medium ${l.quantity < 0 ? 'text-red-600' : l.quantity <= l.minimumStockLevel ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                    {l.quantity}
                  </td>
                  <td className="px-3 py-2">{l.minimumStockLevel}</td>
                  <td className="px-3 py-2 text-light-on-surface-variant dark:text-dark-on-surface-variant">{l.batchNumber || l.lotNumber || '-'}</td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    لا توجد بنود مطابقة في هذه الصفحة.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <TabPagerRow
          page={page}
          hasMore={!!query.data?.hasMore}
          onPageChange={goToPage}
          note={`عرض ${visible.length} من ${levels?.length ?? 0} عنصر في الصفحة — حد ${PAGE_SIZE} لكل صفحة`}
        />
      </div>
    </TabBody>
  );
}

/** Rows shown in the planned-vs-actual comparison (the table below lists them all). */
const COMPARISON_ROWS = 6;

function PlannedVsActualBar({
  orderNumber,
  productLabel,
  planned,
  actual,
}: {
  orderNumber: string;
  productLabel: string;
  planned: number;
  actual: number;
}) {
  const ratioPct = planned > 0 ? (actual / planned) * 100 : null;
  const fillPct = ratioPct === null ? 0 : Math.max(0, Math.min(100, ratioPct));
  return (
    <div className="flex min-w-0 flex-col gap-gutter-sm">
      <div className="flex items-baseline justify-between gap-gutter-sm">
        <span
          className="min-w-0 truncate font-warm-title text-warm-title-sm text-light-on-surface dark:text-dark-on-surface"
          title={`${orderNumber} — ${productLabel}`}
        >
          {orderNumber}
        </span>
        <bdi dir="ltr" className="shrink-0 whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {fmtNum(actual)} / {fmtNum(planned)}
        </bdi>
      </div>
      <div className="h-[10px] overflow-hidden rounded-full bg-light-surface-container-highest dark:bg-dark-surface-container-highest" aria-hidden="true">
        <div className="h-full rounded-full bg-light-primary dark:bg-dark-primary" style={{ width: `${fillPct}%` }} />
      </div>
      <p className="truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {productLabel} — {ratioPct === null ? 'نسبة الإنجاز غير متاحة' : `نسبة الإنجاز ${fmtNum(ratioPct, { maximumFractionDigits: 0 })}%`}
      </p>
    </div>
  );
}

function ProductionTab({ canExport }: { canExport: boolean }) {
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState<unknown[]>([]);
  const query = useQuery({
    queryKey: ['report-production-orders', page],
    queryFn: () => productionService.listProductionOrders({ pageSize: PAGE_SIZE, cursor: cursors[page] }),
    placeholderData: (prev) => prev,
  });
  const { productName } = useReferenceData();
  const orders = query.data?.data;
  const [search, setSearch] = useState('');
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return orders ?? [];
    return (orders ?? []).filter((o) =>
      [o.orderNumber, productName(o.productId), o.status].some((value) => (value ?? '').toLowerCase().includes(term)),
    );
  }, [orders, search, productName]);

  // Real figures only: the summary aggregates the loaded page of orders, and
  // the comparison pairs each order's planned `quantity` with its cumulative
  // `producedQuantity`.
  const summary = summarizeProductionOrders(visible);
  const comparison = visible.slice(0, COMPARISON_ROWS);
  const varianceLabel =
    summary.varianceOrders > 0
      ? `${summary.totalVariance > 0 ? '+' : summary.totalVariance < 0 ? '-' : ''}${fmtCurrency(Math.abs(summary.totalVariance))}`
      : '—';

  const goToPage = (next: number) => {
    if (next < 0) return;
    if (next > page && !query.data?.hasMore) return;
    setCursors((prev) => {
      const carried = prev.slice(0, page + 1);
      if (query.data?.lastCursor) carried[page + 1] = query.data.lastCursor;
      return carried;
    });
    setPage(next);
  };

  return (
    <TabBody isLoading={query.isLoading} error={query.error}>
      <div className="stitch-warm space-y-gutter-xl text-light-on-surface dark:text-dark-on-surface">
        <section aria-labelledby="production-summary-heading" className="space-y-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <h2 id="production-summary-heading" className="font-warm-headline text-warm-headline-sm">ملخص كفاءة الإنتاج</h2>
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput value={search} onChange={setSearch} placeholder="بحث برقم الأمر أو المنتج أو الحالة" label="بحث في أوامر الإنتاج" />
              <button
                type="button"
                onClick={() => query.refetch()}
                disabled={query.isFetching}
                className="inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container-high disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
              >
                تحديث التقرير
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-gutter-lg sm:grid-cols-2 xl:grid-cols-4">
            <SummaryTile
              label="إجمالي الوحدات المنتجة"
              value={fmtNum(summary.producedUnits)}
              hint={`من ${fmtNum(summary.plannedUnits)} وحدة مخططة`}
              tone="primary"
            />
            <SummaryTile
              label="إجمالي قيمة الإنتاج"
              value={summary.costedOrders > 0 ? fmtCurrency(summary.totalProductionCost) : '—'}
              hint={summary.costedOrders > 0 ? `من ${fmtNum(summary.costedOrders)} أمر بتكلفة محتسبة` : 'لا توجد أوامر بتكلفة محتسبة بعد'}
              tone="primary"
            />
            <SummaryTile
              label="نسبة الهدر والفاقد"
              value={summary.scrapRatePct === null ? '—' : `${fmtNum(summary.scrapRatePct, { maximumFractionDigits: 1 })}%`}
              hint={`وحدات الهدر: ${fmtNum(summary.scrappedUnits)}`}
              tone={summary.scrapRatePct === null ? 'neutral' : summary.scrapRatePct <= 5 ? 'success' : 'warning'}
            />
            <SummaryTile
              label="انحراف التكلفة المعيارية"
              value={varianceLabel}
              hint="الفرق بين التكلفة الفعلية والمعيارية"
              tone={summary.totalVariance > 0 ? 'error' : summary.totalVariance < 0 ? 'success' : 'neutral'}
            />
          </div>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تُحسب المؤشرات من {search.trim() ? 'الأوامر المطابقة للبحث' : 'أوامر الإنتاج'} في الصفحة الحالية (حتى {PAGE_SIZE} أمر).
          </p>
        </section>

        <section
          aria-labelledby="production-comparison-heading"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <h2 id="production-comparison-heading" className="font-warm-headline text-warm-headline-sm">
              مقارنة الإنتاج المخطط مقابل الفعلي (بالوحدة)
            </h2>
            <div className="flex items-center gap-gutter-lg font-warm-label text-warm-label-sm">
              <span className="inline-flex items-center gap-gutter-xs">
                <span aria-hidden="true" className="inline-block h-[12px] w-[12px] rounded-warm-sm bg-light-surface-container-highest dark:bg-dark-surface-container-highest" />
                المخطط
              </span>
              <span className="inline-flex items-center gap-gutter-xs">
                <span aria-hidden="true" className="inline-block h-[12px] w-[12px] rounded-warm-sm bg-light-primary dark:bg-dark-primary" />
                الفعلي
              </span>
            </div>
          </div>
          {comparison.length === 0 ? (
            <p className="pt-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              لا توجد أوامر إنتاج في هذه الصفحة لعرض المقارنة.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-gutter-xl pt-gutter-sm md:grid-cols-3">
                {comparison.map((o) => (
                  <PlannedVsActualBar
                    key={o.id}
                    orderNumber={o.orderNumber}
                    productLabel={productName(o.productId)}
                    planned={o.quantity}
                    actual={o.producedQuantity}
                  />
                ))}
              </div>
              {visible.length > COMPARISON_ROWS && (
                <p className="pt-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  تُعرض أول {COMPARISON_ROWS} أوامر — بقية الأوامر في الجدول أدناه.
                </p>
              )}
            </>
          )}
        </section>

        <div className="flex items-center justify-between">
          <h2 className="font-warm-headline text-warm-headline-sm">أوامر الإنتاج</h2>
          <ReportExportButton
            canExport={canExport}
            getData={async () => {
              // Whole result set (with the same search filter as the table),
              // not the visible page.
              const { rows, complete } = await collectAllPages((cursor) =>
                productionService.listProductionOrders({ pageSize: PAGE_SIZE, cursor }),
              );
              const term = search.trim().toLowerCase();
              const filtered = term
                ? rows.filter((o) =>
                    [o.orderNumber, productName(o.productId), o.status].some((value) => (value ?? '').toLowerCase().includes(term)),
                  )
                : rows;
              return toGovernedReportData(
                filtered.map((o) => ({
                  orderNumber: o.orderNumber,
                  product: productName(o.productId),
                  status: o.status,
                  quantity: o.quantity,
                  producedQuantity: o.producedQuantity,
                  unitCost: o.unitCost ?? '',
                  totalMaterialCost: o.totalMaterialCost ?? '',
                  totalLaborCost: o.totalLaborCost ?? '',
                  totalOverheadCost: o.totalOverheadCost ?? '',
                  totalProductionCost: o.totalProductionCost ?? '',
                  productionVariance: o.productionVariance ?? '',
                  startDate: o.startDate ?? '',
                  endDate: o.endDate ?? '',
                  createdBy: o.createdBy,
                })),
                [
                  { key: 'orderNumber', label: 'رقم الأمر' },
                  { key: 'product', label: 'المنتج' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'quantity', label: 'الكمية' },
                  { key: 'producedQuantity', label: 'المنتج الفعلي' },
                  { key: 'unitCost', label: 'تكلفة الوحدة' },
                  { key: 'totalMaterialCost', label: 'تكلفة المواد' },
                  { key: 'totalLaborCost', label: 'تكلفة الأجور' },
                  { key: 'totalOverheadCost', label: 'النفقات العامة' },
                  { key: 'totalProductionCost', label: 'إجمالي التكلفة' },
                  { key: 'productionVariance', label: 'الانحراف' },
                  { key: 'startDate', label: 'البداية' },
                  { key: 'endDate', label: 'النهاية' },
                  { key: 'createdBy', label: 'أنشئ بواسطة' },
                ],
                'production-orders-report',
                {
                  reportName: 'تقرير أوامر الإنتاج',
                  meta: {
                    'عدد الصفوف': filtered.length,
                    ...(term ? { 'البحث': search.trim() } : {}),
                    ...(complete ? {} : { 'تنبيه': `تم تصدير أول ${filtered.length} أمر فقط (حد القراءة)` }),
                  },
                },
              );
            }}
          />
        </div>
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الأمر</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الحالة</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الكمية</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج الفعلي</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">تكلفة الوحدة</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">إجمالي التكلفة</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الانحراف</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((o) => (
                <tr key={o.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-medium">{o.orderNumber}</td>
                  <td className="px-3 py-2">{productName(o.productId)}</td>
                  <td className="px-3 py-2"><StatusBadge status={o.status} /></td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{o.quantity}</td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{o.producedQuantity}</td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{o.unitCost != null ? o.unitCost.toLocaleString('ar-EG', { minimumFractionDigits: 2 }) : '-'}</td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{o.totalProductionCost != null ? o.totalProductionCost.toLocaleString('ar-EG', { minimumFractionDigits: 2 }) : '-'}</td>
                  <td className="px-3 py-2 text-end">
                    {o.productionVariance != null ? (
                      /* The sign belongs INSIDE the isolate with the digits: as a
                         leading text node it was a bidi-neutral character in
                         front of a digit run, so it rendered on the wrong side
                         of the figure. */
                      <bdi dir="ltr" className={`font-mono text-xs font-medium tabular-nums whitespace-nowrap ${o.productionVariance < 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>
                        {o.productionVariance < 0 ? '-' : '+'}{fmtNum(Math.abs(o.productionVariance), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </bdi>
                    ) : '—'}
                  </td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    لا توجد أوامر مطابقة في هذه الصفحة.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <TabPagerRow
          page={page}
          hasMore={!!query.data?.hasMore}
          onPageChange={goToPage}
          note={`عرض ${visible.length} من ${orders?.length ?? 0} أمر في الصفحة — حد ${PAGE_SIZE} لكل صفحة`}
        />
      </div>
    </TabBody>
  );
}

function QualityTab({ canExport }: { canExport: boolean }) {
  const { productName } = useReferenceData();
  // `users` requires users:read; without it this display-only lookup raised a
  // permission-denied toast for roles that never needed the users collection.
  const { hasPermission } = useAuthStore();
  const usersMap = useUsersMap(!!hasPermission('users:read'));
  const [inspectionsPage, setInspectionsPage] = useState(0);
  const [inspectionCursors, setInspectionCursors] = useState<unknown[]>([]);
  const [ncrsPage, setNcrsPage] = useState(0);
  const [ncrCursors, setNcrCursors] = useState<unknown[]>([]);

  const inspectionsQuery = useQuery({
    queryKey: ['report-quality-inspections', inspectionsPage],
    queryFn: () => qualityService.listInspectionsPage({ pageSize: SMALL_PAGE_SIZE, cursor: inspectionCursors[inspectionsPage] }),
    placeholderData: (prev) => prev,
  });
  const ncrsQuery = useQuery({
    queryKey: ['report-quality-ncrs', ncrsPage],
    queryFn: () => qualityService.listNcrsPage({ pageSize: SMALL_PAGE_SIZE, cursor: ncrCursors[ncrsPage] }),
    placeholderData: (prev) => prev,
  });

  const inspections = inspectionsQuery.data?.data;
  const ncrs = ncrsQuery.data?.data;
  const [inspectionSearch, setInspectionSearch] = useState('');
  const [ncrSearch, setNcrSearch] = useState('');
  const visibleInspections = useMemo(() => {
    const term = inspectionSearch.trim().toLowerCase();
    if (!term) return inspections ?? [];
    return (inspections ?? []).filter((i) =>
      [i.inspectionNumber, i.inspectionType, i.status, i.result, userNameOf(usersMap, i.inspectorId)]
        .some((value) => (value ?? '').toLowerCase().includes(term)),
    );
  }, [inspections, inspectionSearch, usersMap]);
  const visibleNcrs = useMemo(() => {
    const term = ncrSearch.trim().toLowerCase();
    if (!term) return ncrs ?? [];
    return (ncrs ?? []).filter((n) =>
      [n.ncrNumber, n.title, n.severity, n.status, n.source, n.productId ? productName(String(n.productId)) : '']
        .some((value) => (value ?? '').toLowerCase().includes(term)),
    );
  }, [ncrs, ncrSearch, productName]);
  // The tiles describe exactly the rows the searches leave visible.
  const qualitySummary = useMemo(
    () => summarizeQuality(visibleInspections, visibleNcrs),
    [visibleInspections, visibleNcrs],
  );

  const goInspections = (next: number) => {
    if (next < 0) return;
    if (next > inspectionsPage && !inspectionsQuery.data?.hasMore) return;
    setInspectionCursors((prev) => {
      const carried = prev.slice(0, inspectionsPage + 1);
      if (inspectionsQuery.data?.lastCursor) carried[inspectionsPage + 1] = inspectionsQuery.data.lastCursor;
      return carried;
    });
    setInspectionsPage(next);
  };
  const goNcrs = (next: number) => {
    if (next < 0) return;
    if (next > ncrsPage && !ncrsQuery.data?.hasMore) return;
    setNcrCursors((prev) => {
      const carried = prev.slice(0, ncrsPage + 1);
      if (ncrsQuery.data?.lastCursor) carried[ncrsPage + 1] = ncrsQuery.data.lastCursor;
      return carried;
    });
    setNcrsPage(next);
  };

  return (
    <TabBody isLoading={inspectionsQuery.isLoading || ncrsQuery.isLoading} error={inspectionsQuery.error ?? ncrsQuery.error}>
      <div className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryTile
            label="الفحوصات"
            value={fmtNum(qualitySummary.inspections)}
            hint={`مقبول ${fmtNum(qualitySummary.pass)} · مرفوض ${fmtNum(qualitySummary.fail)} · مشروط ${fmtNum(qualitySummary.conditional)}`}
            tone="primary"
          />
          <SummaryTile
            label="فحوصات معلقة"
            value={fmtNum(qualitySummary.pending)}
            hint="بانتظار نتيجة"
            tone={qualitySummary.pending > 0 ? 'warning' : 'success'}
          />
          <SummaryTile
            label="تقارير عدم مطابقة مفتوحة"
            value={fmtNum(qualitySummary.openNcrs)}
            hint={`من أصل ${fmtNum(qualitySummary.ncrs)} تقرير في الصفحة`}
            tone={qualitySummary.openNcrs > 0 ? 'warning' : 'success'}
          />
          <SummaryTile
            label="تقارير حرجة مفتوحة"
            value={fmtNum(qualitySummary.criticalNcrs)}
            hint="تحتاج إجراءً تصحيحيًا فوريًا"
            tone={qualitySummary.criticalNcrs > 0 ? 'error' : 'success'}
          />
        </div>
        <div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-3">
            <h2 className="font-semibold">الفحوصات</h2>
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput value={inspectionSearch} onChange={setInspectionSearch} placeholder="بحث برقم الفحص أو النوع أو النتيجة" label="بحث في الفحوصات" />
            <ReportExportButton
              canExport={canExport}
              getData={async () => {
                // Whole result set (same search filter as the table), not the
                // visible page.
                const { rows, complete } = await collectAllPages((cursor) =>
                  qualityService.listInspectionsPage({ pageSize: SMALL_PAGE_SIZE, cursor }),
                );
                const term = inspectionSearch.trim().toLowerCase();
                const filtered = term
                  ? rows.filter((i) =>
                      [i.inspectionNumber, i.inspectionType, i.status, i.result, userNameOf(usersMap, i.inspectorId)]
                        .some((value) => (value ?? '').toLowerCase().includes(term)),
                    )
                  : rows;
                return toGovernedReportData(
                  (filtered as unknown as Array<Record<string, unknown>>).map((i) => ({
                    inspectionNumber: i.inspectionNumber,
                    type: i.inspectionType,
                    status: i.status,
                    result: i.result ?? '',
                    inspector: userNameOf(usersMap, i.inspectorId as string | undefined),
                    scheduledDate: i.scheduledDate ?? '',
                    performedDate: i.performedDate ?? '',
                  })),
                  [
                    { key: 'inspectionNumber', label: 'رقم الفحص' },
                    { key: 'type', label: 'النوع' },
                    { key: 'status', label: 'الحالة' },
                    { key: 'result', label: 'النتيجة' },
                    { key: 'inspector', label: 'الفاحص' },
                    { key: 'scheduledDate', label: 'المجدول' },
                    { key: 'performedDate', label: 'المكتمل' },
                  ],
                  'quality-inspections-report',
                  {
                    reportName: 'تقرير الفحوصات',
                    meta: {
                      'عدد الصفوف': filtered.length,
                      ...(term ? { 'البحث': inspectionSearch.trim() } : {}),
                      ...(complete ? {} : { 'تنبيه': `تم تصدير أول ${filtered.length} فحص فقط (حد القراءة)` }),
                    },
                  },
                );
              }}
            />
            </div>
          </div>
          <div className="overflow-x-auto rounded-warm-lg border">
            <table className="w-full min-w-[680px] text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الفحص</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">النوع</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الحالة</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الفاحص</th>
                </tr>
              </thead>
              <tbody>
                {visibleInspections.map((i) => (
                  <tr key={i.id} className="border-b hover:bg-muted/30">
                    <td className="px-3 py-2 font-medium">{i.inspectionNumber}</td>
                    <td className="px-3 py-2">{i.inspectionType}</td>
                    <td className="px-3 py-2"><StatusBadge status={i.status} /></td>
                    <td className="px-3 py-2"><StatusBadge status={i.result ?? 'inactive'} /></td>
                    <td className="px-3 py-2 text-light-on-surface-variant dark:text-dark-on-surface-variant">{userNameOf(usersMap, i.inspectorId)}</td>
                  </tr>
                ))}
                {visibleInspections.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      لا توجد فحوصات مطابقة في هذه الصفحة.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <TabPagerRow
            page={inspectionsPage}
            hasMore={!!inspectionsQuery.data?.hasMore}
            onPageChange={goInspections}
            note={`الفحوصات — ${visibleInspections.length} من ${inspections?.length ?? 0} في الصفحة (حد ${SMALL_PAGE_SIZE})`}
          />
        </div>

        <div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-3">
            <h2 className="font-semibold">NCRs</h2>
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput value={ncrSearch} onChange={setNcrSearch} placeholder="بحث برقم التقرير أو العنوان أو الخطورة" label="بحث في تقارير عدم المطابقة" />
            <ReportExportButton
              canExport={canExport}
              getData={async () => {
                // Whole result set (same search filter as the table), not the
                // visible page.
                const { rows, complete } = await collectAllPages((cursor) =>
                  qualityService.listNcrsPage({ pageSize: SMALL_PAGE_SIZE, cursor }),
                );
                const term = ncrSearch.trim().toLowerCase();
                const filtered = term
                  ? rows.filter((n) =>
                      [n.ncrNumber, n.title, n.severity, n.status, n.source, n.productId ? productName(String(n.productId)) : '']
                        .some((value) => (value ?? '').toLowerCase().includes(term)),
                    )
                  : rows;
                return toGovernedReportData(
                  (filtered as unknown as Array<Record<string, unknown>>).map((n) => ({
                    ncrNumber: n.ncrNumber,
                    title: n.title,
                    severity: n.severity,
                    status: n.status,
                    source: n.source,
                    product: n.productId ? productName(String(n.productId)) : '',
                    reportedBy: userNameOf(usersMap, n.reportedBy as string | undefined),
                    reportedDate: n.reportedDate ?? '',
                    disposition: n.disposition ?? '',
                  })),
                  [
                    { key: 'ncrNumber', label: 'رقم التقرير' },
                    { key: 'title', label: 'العنوان' },
                    { key: 'severity', label: 'الخطورة' },
                    { key: 'status', label: 'الحالة' },
                    { key: 'source', label: 'المصدر' },
                    { key: 'product', label: 'المنتج' },
                    { key: 'reportedBy', label: 'المبلِّغ' },
                    { key: 'reportedDate', label: 'التاريخ' },
                    { key: 'disposition', label: 'الإجراء' },
                  ],
                  'quality-ncrs-report',
                  {
                    reportName: 'تقرير حالات عدم المطابقة',
                    meta: {
                      'عدد الصفوف': filtered.length,
                      ...(term ? { 'البحث': ncrSearch.trim() } : {}),
                      ...(complete ? {} : { 'تنبيه': `تم تصدير أول ${filtered.length} تقرير فقط (حد القراءة)` }),
                    },
                  },
                );
              }}
            />
            </div>
          </div>
          <div className="overflow-x-auto rounded-warm-lg border">
            <table className="w-full min-w-[680px] text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم التقرير</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">العنوان</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الخطورة</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الحالة</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المصدر</th>
                </tr>
              </thead>
              <tbody>
                {visibleNcrs.map((n) => (
                  <tr key={n.id} className="border-b hover:bg-muted/30">
                    <td className="px-3 py-2 font-medium">{n.ncrNumber}</td>
                    <td className="px-3 py-2">{n.title}</td>
                    <td className="px-3 py-2"><StatusBadge status={n.severity} /></td>
                    <td className="px-3 py-2"><StatusBadge status={n.status} /></td>
                    <td className="px-3 py-2 text-light-on-surface-variant dark:text-dark-on-surface-variant">{n.source}</td>
                  </tr>
                ))}
                {visibleNcrs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      لا توجد تقارير مطابقة في هذه الصفحة.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <TabPagerRow
            page={ncrsPage}
            hasMore={!!ncrsQuery.data?.hasMore}
            onPageChange={goNcrs}
            note={`تقارير عدم المطابقة — ${visibleNcrs.length} من ${ncrs?.length ?? 0} في الصفحة (حد ${SMALL_PAGE_SIZE})`}
          />
        </div>
      </div>
    </TabBody>
  );
}

function ProcurementTab({ canExport }: { canExport: boolean }) {
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState<unknown[]>([]);
  const query = useQuery({
    queryKey: ['report-purchase-orders', page],
    queryFn: () => procurementService.listPurchaseOrders({ pageSize: PAGE_SIZE, cursor: cursors[page] }),
    placeholderData: (prev) => prev,
  });
  const { supplierName } = useReferenceData();
  const { hasPermission } = useAuthStore();
  const usersMap = useUsersMap(!!hasPermission('users:read'));
  const purchaseOrders = query.data?.data;
  const [search, setSearch] = useState('');
  const summary = useMemo(() => summarizePurchaseOrders(purchaseOrders ?? []), [purchaseOrders]);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return purchaseOrders ?? [];
    return (purchaseOrders ?? []).filter((po) =>
      [po.poNumber, supplierName(po.supplierId), po.status, userNameOf(usersMap, po.orderedBy)]
        .some((value) => (value ?? '').toLowerCase().includes(term)),
    );
  }, [purchaseOrders, search, supplierName, usersMap]);

  const goToPage = (next: number) => {
    if (next < 0) return;
    if (next > page && !query.data?.hasMore) return;
    setCursors((prev) => {
      const carried = prev.slice(0, page + 1);
      if (query.data?.lastCursor) carried[page + 1] = query.data.lastCursor;
      return carried;
    });
    setPage(next);
  };

  return (
    <TabBody isLoading={query.isLoading} error={query.error}>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-semibold">أوامر الشراء</h2>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={search} onChange={setSearch} placeholder="بحث برقم الأمر أو المورد أو الحالة" label="بحث في أوامر الشراء" />
          <ReportExportButton
            canExport={canExport}
            getData={async () => {
              // Whole result set (same search filter as the table), not the
              // visible page.
              const { rows, complete } = await collectAllPages((cursor) =>
                procurementService.listPurchaseOrders({ pageSize: PAGE_SIZE, cursor }),
              );
              const term = search.trim().toLowerCase();
              const filtered = term
                ? rows.filter((po) =>
                    [po.poNumber, supplierName(po.supplierId), po.status, userNameOf(usersMap, po.orderedBy)]
                      .some((value) => (value ?? '').toLowerCase().includes(term)),
                  )
                : rows;
              return toGovernedReportData(
                filtered.map((po) => ({
                  orderNumber: po.poNumber,
                  supplier: supplierName(po.supplierId),
                  status: po.status,
                  total: po.total,
                  expectedDelivery: po.expectedDelivery ?? '',
                  createdBy: userNameOf(usersMap, po.orderedBy),
                })),
                [
                  { key: 'orderNumber', label: 'رقم أمر الشراء' },
                  { key: 'supplier', label: 'المورد' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'total', label: 'المبلغ' },
                  { key: 'expectedDelivery', label: 'التسليم المتوقع' },
                  { key: 'createdBy', label: 'أنشئ بواسطة' },
                ],
                'purchase-orders-report',
                {
                  reportName: 'تقرير أوامر الشراء',
                  meta: {
                    'عدد الصفوف': filtered.length,
                    ...(term ? { 'البحث': search.trim() } : {}),
                    ...(complete ? {} : { 'تنبيه': `تم تصدير أول ${filtered.length} أمر فقط (حد القراءة)` }),
                  },
                },
              );
            }}
          />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryTile label="قيمة أوامر الشراء" value={fmtCurrency(summary.totalValue)} hint={`${fmtNum(summary.orders)} أمر في الصفحة`} tone="primary" />
          <SummaryTile label="أوامر مفتوحة" value={fmtNum(summary.open)} hint="لم تُستلم أو تُغلق بعد" tone={summary.open > 0 ? 'warning' : 'success'} />
          <SummaryTile label="مكتملة" value={fmtNum(summary.completed)} hint="تم استلامها بالكامل" tone="success" />
          <SummaryTile label="متأخرة عن التسليم" value={fmtNum(summary.overdue)} hint="تجاوزت موعد التسليم المتوقع" tone={summary.overdue > 0 ? 'error' : 'success'} />
        </div>
        <div className="overflow-x-auto rounded-warm-lg border">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم أمر الشراء</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المورد</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">الحالة</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المبلغ</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">المتوقع</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((po) => (
                <tr key={po.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-medium">{po.poNumber}</td>
                  <td className="px-3 py-2">{supplierName(po.supplierId)}</td>
                  <td className="px-3 py-2"><StatusBadge status={po.status} /></td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{po.total == null ? '—' : fmtCurrency(po.total)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-light-on-surface-variant dark:text-dark-on-surface-variant"><bdi dir="ltr">{po.expectedDelivery?.toDate().toLocaleDateString('ar-EG') ?? '—'}</bdi></td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    لا توجد أوامر شراء مطابقة في هذه الصفحة.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <TabPagerRow
          page={page}
          hasMore={!!query.data?.hasMore}
          onPageChange={goToPage}
          note={`عرض ${visible.length} من ${purchaseOrders?.length ?? 0} أمر شراء في الصفحة — حد ${PAGE_SIZE} لكل صفحة`}
        />
      </div>
    </TabBody>
  );
}
