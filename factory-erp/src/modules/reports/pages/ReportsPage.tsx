import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { inventoryService } from '../../../services/InventoryService';
import { productionService } from '../../../services/ProductionService';
import { qualityService } from '../../../services/QualityService';
import { procurementService } from '../../../services/ProcurementService';
import { useFactoryKpis } from '../../../hooks/useAnalytics';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { toGovernedReportData } from '../services/reportExport';
import { useAuthStore } from '../../../stores/authStore';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { CompanyIdentityHeader } from '../../../components/layout/CompanyIdentityHeader';
import { AccountingReportsTab, ExportCsvButton } from '../components/AccountingReportComponents';
import type { Permission } from '../../../constants/permissions';
// C15/D22: one numeral system for the whole module — the two bare
// `toLocaleString()` calls here rendered Latin digits while every accounting
// report rendered Arabic-Indic.
import { fmtCurrency, fmtNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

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
    <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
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
        className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50"
      >
        السابق
      </button>
      <span className="text-xs text-muted-foreground">{note}</span>
      <button
        type="button"
        onClick={() => onPageChange(page + 1)}
        className="rounded-md border px-3 py-1.5 text-sm"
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
          <h1 className="text-headline-lg text-foreground">مركز التقارير والتحليلات</h1>
          <p className="text-body-md text-muted-foreground">
            استعراض وتصدير تقارير الأداء التشغيلي والمالي عبر جميع وحدات المصنع.
          </p>
        </div>
      </section>

      {/* Underline tab bar (Stitch): the same buttons as before, restyled. They
          stay plain buttons rather than ARIA tabs because each one swaps a whole
          report section and none owns a single aria-controls panel. */}
      <div className="flex flex-wrap gap-1 border-b border-outline-variant pb-0">
        {allowed.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            disabled={!tab.allowed}
            title={tab.allowed ? undefined : 'لا تملك صلاحية قراءة هذا القسم'}
            aria-disabled={!tab.allowed}
            aria-pressed={activeTab === tab.key}
            className={`-mb-px min-h-[44px] border-b-2 px-4 text-label-lg transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              activeTab === tab.key
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab.label}
            {!tab.allowed && <span className="ms-1 text-[10px]">(غير مصرّح)</span>}
          </button>
        ))}
      </div>

      {!activeAllowed ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          لا تملك صلاحية قراءة هذا التقرير. راجع مدير النظام لمنح صلاحية القراءة الخاصة به.
        </p>
      ) : (
        <>
          {activeTab === 'overview' && (
            <TabBody isLoading={kpisLoading} error={kpisError}>
              <OverviewTab kpis={kpis} />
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

function OverviewTab({ kpis }: { kpis: ReturnType<typeof useFactoryKpis>['data'] }) {
  if (!kpis) return null;

  // Domains the account cannot read arrive as null (see AnalyticsService);
  // their sections are omitted rather than rendered as misleading zeros.
  const sections = [
    ...(kpis.inventory
      ? [{
          title: 'المخزون',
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
          items: [
            { label: 'عدد تشغيلات تخطيط المواد', value: kpis.mrp.totalRuns },
            { label: 'أوامر مخططة معلقة', value: kpis.mrp.pendingPlannedOrders },
            { label: 'عناصر مخزون منخفضة', value: kpis.mrp.lowStockItems },
          ],
        }]
      : []),
  ];

  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <div key={section.title}>
          <h2 className="mb-3 text-lg font-semibold">{section.title}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {section.items.map((item) => (
              <div key={item.label} className="rounded-lg border bg-card p-3">
                <p className="text-xs text-muted-foreground">{item.label}</p>
                <p className="mt-1 text-xl font-bold">{item.value}</p>
              </div>
            ))}
          </div>
        </div>
      ))}
      {sections.length === 0 && (
        <p className="rounded-md bg-muted/50 p-6 text-center text-sm text-muted-foreground">
          لا توجد أقسام متاحة لصلاحياتك الحالية.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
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
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">مستويات المخزون</h2>
          <ExportCsvButton
            canExport={canExport}
            getData={() =>
              toGovernedReportData(
                (levels ?? []).map((l) => ({
                   productId: l.productId,
                   warehouseId: l.warehouseId,
                   locationBin: l.locationBin ?? '',
                   quantity: l.quantity,
                   minimumStockLevel: l.minimumStockLevel,
                   batchNumber: l.batchNumber ?? '',
                   lotNumber: l.lotNumber ?? '',
                   expiryDate: l.expiryDate ?? '',
                 })),
                [
                  { key: 'productId', label: 'رقم المنتج' },
                  { key: 'warehouseId', label: 'المستودع' },
                  { key: 'locationBin', label: 'الموقع' },
                  { key: 'quantity', label: 'الكمية' },
                  { key: 'minimumStockLevel', label: 'الحد الأدنى' },
                  { key: 'batchNumber', label: 'الدفعة' },
                  { key: 'lotNumber', label: 'اللوت' },
                  { key: 'expiryDate', label: 'الانتهاء' },
                ],
                'stock-levels-report',
                { reportName: 'تقرير مستويات المخزون' },
              )
            }
          />
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المنتج</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المستودع</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الكمية</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحد الأدنى</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الدفعة/اللوت</th>
              </tr>
            </thead>
            <tbody>
              {(levels ?? []).map((l) => (
                <tr key={l.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2">{productName(l.productId)}</td>
                  <td className="px-3 py-2">{warehouseName(l.warehouseId)}</td>
                  <td className={`px-3 py-2 font-medium ${l.quantity < 0 ? 'text-red-600' : l.quantity <= l.minimumStockLevel ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                    {l.quantity}
                  </td>
                  <td className="px-3 py-2">{l.minimumStockLevel}</td>
                  <td className="px-3 py-2 text-muted-foreground">{l.batchNumber || l.lotNumber || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TabPagerRow
          page={page}
          hasMore={!!query.data?.hasMore}
          onPageChange={goToPage}
          note={`عرض ${levels?.length ?? 0} عنصر من_levels_ — حد ${PAGE_SIZE} لكل صفحة`}
        />
      </div>
    </TabBody>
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
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">أوامر الإنتاج</h2>
          <ExportCsvButton
            canExport={canExport}
            getData={() =>
              toGovernedReportData(
                (orders ?? []).map((o) => ({
                  orderNumber: o.orderNumber,
                  productId: o.productId,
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
                  { key: 'productId', label: 'المنتج' },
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
                { reportName: 'تقرير أوامر الإنتاج' },
              )
            }
          />
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم الأمر</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المنتج</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الكمية</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">المنتج الفعلي</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">تكلفة الوحدة</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">إجمالي التكلفة</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الانحراف</th>
              </tr>
            </thead>
            <tbody>
              {(orders ?? []).map((o) => (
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
            </tbody>
          </table>
        </div>
        <TabPagerRow
          page={page}
          hasMore={!!query.data?.hasMore}
          onPageChange={goToPage}
          note={`عرض ${orders?.length ?? 0} أمر — حد ${PAGE_SIZE} لكل صفحة`}
        />
      </div>
    </TabBody>
  );
}

function QualityTab({ canExport }: { canExport: boolean }) {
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
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold">الفحوصات</h2>
            <ExportCsvButton
              canExport={canExport}
              getData={() =>
                toGovernedReportData(
                  ((inspections ?? []) as unknown as Array<Record<string, unknown>>).map((i) => ({
                    inspectionNumber: i.inspectionNumber,
                    type: i.inspectionType,
                    status: i.status,
                    result: i.result ?? '',
                    inspectorId: i.inspectorId,
                    scheduledDate: i.scheduledDate ?? '',
                    performedDate: i.performedDate ?? '',
                  })),
                  [
                    { key: 'inspectionNumber', label: 'رقم الفحص' },
                    { key: 'type', label: 'النوع' },
                    { key: 'status', label: 'الحالة' },
                    { key: 'result', label: 'النتيجة' },
                    { key: 'inspectorId', label: 'الفاحص' },
                    { key: 'scheduledDate', label: 'المجدول' },
                    { key: 'performedDate', label: 'المكتمل' },
                  ],
                  'quality-inspections-report',
                  { reportName: 'تقرير الفحوصات' },
                )
              }
            />
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[680px] text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم الفحص</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">النوع</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">النتيجة</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الفاحص</th>
                </tr>
              </thead>
              <tbody>
                {(inspections ?? []).map((i) => (
                  <tr key={i.id} className="border-b hover:bg-muted/30">
                    <td className="px-3 py-2 font-medium">{i.inspectionNumber}</td>
                    <td className="px-3 py-2">{i.inspectionType}</td>
                    <td className="px-3 py-2"><StatusBadge status={i.status} /></td>
                    <td className="px-3 py-2"><StatusBadge status={i.result ?? 'inactive'} /></td>
                    <td className="px-3 py-2 text-muted-foreground">{i.inspectorId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TabPagerRow
            page={inspectionsPage}
            hasMore={!!inspectionsQuery.data?.hasMore}
            onPageChange={goInspections}
            note={`الفحوصات — حد ${SMALL_PAGE_SIZE} لكل صفحة`}
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold">NCRs</h2>
            <ExportCsvButton
              canExport={canExport}
              getData={() =>
                toGovernedReportData(
                  ((ncrs ?? []) as unknown as Array<Record<string, unknown>>).map((n) => ({
                    ncrNumber: n.ncrNumber,
                    title: n.title,
                    severity: n.severity,
                    status: n.status,
                    source: n.source,
                    productId: n.productId ?? '',
                    reportedBy: n.reportedBy,
                    reportedDate: n.reportedDate ?? '',
                    disposition: n.disposition ?? '',
                  })),
                  [
                    { key: 'ncrNumber', label: 'رقم التقرير' },
                    { key: 'title', label: 'العنوان' },
                    { key: 'severity', label: 'الخطورة' },
                    { key: 'status', label: 'الحالة' },
                    { key: 'source', label: 'المصدر' },
                    { key: 'productId', label: 'المنتج' },
                    { key: 'reportedBy', label: 'المبلِّغ' },
                    { key: 'reportedDate', label: 'التاريخ' },
                    { key: 'disposition', label: 'الإجراء' },
                  ],
                  'quality-ncrs-report',
                  { reportName: 'تقرير حالات عدم المطابقة' },
                )
              }
            />
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[680px] text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم التقرير</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">العنوان</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الخطورة</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المصدر</th>
                </tr>
              </thead>
              <tbody>
                {(ncrs ?? []).map((n) => (
                  <tr key={n.id} className="border-b hover:bg-muted/30">
                    <td className="px-3 py-2 font-medium">{n.ncrNumber}</td>
                    <td className="px-3 py-2">{n.title}</td>
                    <td className="px-3 py-2"><StatusBadge status={n.severity} /></td>
                    <td className="px-3 py-2"><StatusBadge status={n.status} /></td>
                    <td className="px-3 py-2 text-muted-foreground">{n.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TabPagerRow
            page={ncrsPage}
            hasMore={!!ncrsQuery.data?.hasMore}
            onPageChange={goNcrs}
            note={`تقارير عدم المطابقة — حد ${SMALL_PAGE_SIZE} لكل صفحة`}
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
  const purchaseOrders = query.data?.data;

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
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">أوامر الشراء</h2>
          <ExportCsvButton
            canExport={canExport}
            getData={() =>
              toGovernedReportData(
                (purchaseOrders ?? []).map((po) => ({
                  orderNumber: po.poNumber,
                  supplierId: po.supplierId,
                  status: po.status,
                  total: po.total,
                  expectedDelivery: po.expectedDelivery ?? '',
                  createdBy: po.orderedBy,
                })),
                [
                  { key: 'orderNumber', label: 'رقم أمر الشراء' },
                  { key: 'supplierId', label: 'المورد' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'total', label: 'المبلغ' },
                  { key: 'expectedDelivery', label: 'التسليم المتوقع' },
                  { key: 'createdBy', label: 'أنشئ بواسطة' },
                ],
                'purchase-orders-report',
                { reportName: 'تقرير أوامر الشراء' },
              )
            }
          />
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم أمر الشراء</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المورد</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">المبلغ</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المتوقع</th>
              </tr>
            </thead>
            <tbody>
              {(purchaseOrders ?? []).map((po) => (
                <tr key={po.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-medium">{po.poNumber}</td>
                  <td className="px-3 py-2">{supplierName(po.supplierId)}</td>
                  <td className="px-3 py-2"><StatusBadge status={po.status} /></td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{po.total == null ? '—' : fmtCurrency(po.total)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-muted-foreground"><bdi dir="ltr">{po.expectedDelivery?.toDate().toLocaleDateString('ar-EG') ?? '—'}</bdi></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TabPagerRow
          page={page}
          hasMore={!!query.data?.hasMore}
          onPageChange={goToPage}
          note={`عرض ${purchaseOrders?.length ?? 0} أمر شراء — حد ${PAGE_SIZE} لكل صفحة`}
        />
      </div>
    </TabBody>
  );
}
