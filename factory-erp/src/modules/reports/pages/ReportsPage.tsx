import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { inventoryService } from '../../../services/InventoryService';
import { productionService } from '../../../services/ProductionService';
import { qualityService } from '../../../services/QualityService';
import { procurementService } from '../../../services/ProcurementService';
import { useFactoryKpis } from '../../../hooks/useAnalytics';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { exportToCsv } from '../../../lib/exportCsv';
import { useAuthStore } from '../../../stores/authStore';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { CompanyIdentityHeader } from '../../../components/layout/CompanyIdentityHeader';
import { AccountingReportsTab, ExportCsvButton } from '../components/AccountingReportComponents';

type ReportTab = 'overview' | 'stock' | 'production' | 'quality' | 'procurement' | 'accounting';

const TABS: { key: ReportTab; label: string }[] = [
  { key: 'overview', label: 'نظرة عامة' },
  { key: 'stock', label: 'المخزون' },
  { key: 'production', label: 'الإنتاج' },
  { key: 'quality', label: 'الجودة' },
  { key: 'procurement', label: 'المشتريات' },
  { key: 'accounting', label: 'المحاسبة' },
];

export default function ReportsPage() {
  const [activeTab, setActiveTab] = useState<ReportTab>('overview');
  const { data: kpis, isLoading: kpisLoading } = useFactoryKpis();
  const { hasPermission } = useAuthStore();
  const canExport = hasPermission('reports:export');

  return (
    <div className="space-y-6">
      {/* Company letterhead from General Settings — prints with the report. */}
      <CompanyIdentityHeader bordered={false} />
      <div>
        <h1 className="text-2xl font-bold tracking-tight">التقارير</h1>
        <p className="text-muted-foreground">عرض تقارير النظام وتحليلاته.</p>
      </div>

      <div className="flex gap-1 rounded-lg border bg-muted p-1">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              activeTab === tab.key
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && <OverviewTab kpis={kpis} isLoading={kpisLoading} />}
      {activeTab === 'stock' && <StockTab canExport={canExport} />}
      {activeTab === 'production' && <ProductionTab canExport={canExport} />}
      {activeTab === 'quality' && <QualityTab canExport={canExport} />}
      {activeTab === 'procurement' && <ProcurementTab canExport={canExport} />}
      {activeTab === 'accounting' && <AccountingReportsTab canExport={canExport} />}
    </div>
  );
}

function OverviewTab({ kpis, isLoading }: { kpis: ReturnType<typeof useFactoryKpis>['data']; isLoading: boolean }) {
  if (isLoading) return <LoadingState />;
  if (!kpis) return null;

  // Domains the account cannot read arrive as null (see AnalyticsService);
  // their sections are omitted rather than rendered as misleading zeros.
  const sections = [
    ...(kpis.inventory
      ? [{
          title: 'المخزون',
          items: [
            { label: 'إجمالي المنتجات', value: kpis.inventory.totalProducts },
            { label: 'عناصر المخزون', value: kpis.inventory.totalItems.toLocaleString() },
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
            { label: 'NCRs مفتوحة', value: kpis.quality.openNcrs },
            { label: 'NCRs حرجة', value: kpis.quality.criticalNcrs },
            { label: 'CAPAs مفتوحة', value: kpis.quality.openCapas },
            { label: 'CAPAs متأخرة', value: kpis.quality.overdueCapas },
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
            { label: 'عدد تشغيلات MRP', value: kpis.mrp.totalRuns },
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
      <p className="text-xs text-muted-foreground">
        آخر تحديث: {kpis.generatedAt.toLocaleTimeString('ar-EG')}
      </p>
    </div>
  );
}

function StockTab({ canExport }: { canExport: boolean }) {
  const { data: levels, isLoading } = useQuery({
    queryKey: ['report-stock-levels'],
    queryFn: () => inventoryService.stockLevels.getAll(),
  });
  const { productName, warehouseName } = useReferenceData();

  if (isLoading) return <LoadingState />;
  if (!levels) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">مستويات المخزون ({levels.length})</h2>
        <ExportCsvButton
          canExport={canExport}
          onExport={() =>
            exportToCsv(
               levels.map((l) => ({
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
        <table className="w-full text-sm">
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
            {levels.slice(0, 100).map((l) => (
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
      {levels.length > 100 && (
        <p className="text-xs text-muted-foreground">عرض أول 100 من أصل {levels.length} عنصر. تصدير CSV للحصول على الكل.</p>
      )}
    </div>
  );
}

function ProductionTab({ canExport }: { canExport: boolean }) {
  const { data: orders, isLoading } = useQuery({
    queryKey: ['report-production-orders'],
    queryFn: () => productionService.productionOrders.getAll(),
  });
  const { productName } = useReferenceData();

  if (isLoading) return <LoadingState />;
  if (!orders) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">أوامر الإنتاج ({orders.length})</h2>
        <ExportCsvButton
          canExport={canExport}
          onExport={() =>
            exportToCsv(
              orders.map((o) => ({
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
        <table className="w-full text-sm">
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
            {orders.slice(0, 100).map((o) => (
              <tr key={o.id} className="border-b hover:bg-muted/30">
                <td className="px-3 py-2 font-medium">{o.orderNumber}</td>
                <td className="px-3 py-2">{productName(o.productId)}</td>
                <td className="px-3 py-2"><StatusBadge status={o.status} /></td>
                <td className="px-3 py-2 text-end font-mono">{o.quantity}</td>
                <td className="px-3 py-2 text-end font-mono">{o.producedQuantity}</td>
                <td className="px-3 py-2 text-end font-mono">{o.unitCost != null ? o.unitCost.toLocaleString('ar-EG', { minimumFractionDigits: 2 }) : '-'}</td>
                <td className="px-3 py-2 text-end font-mono">{o.totalProductionCost != null ? o.totalProductionCost.toLocaleString('ar-EG', { minimumFractionDigits: 2 }) : '-'}</td>
                <td className="px-3 py-2 text-end">
                  {o.productionVariance != null ? (
                    <span className={`font-mono text-xs font-medium ${o.productionVariance < 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>
                      {o.productionVariance < 0 ? '-' : '+'}{Math.abs(o.productionVariance).toLocaleString('ar-EG', { minimumFractionDigits: 2 })}
                    </span>
                  ) : '-'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {orders.length > 100 && (
        <p className="text-xs text-muted-foreground">عرض أول 100 من أصل {orders.length} أمر. تصدير CSV للحصول على الكل.</p>
      )}
    </div>
  );
}

function QualityTab({ canExport }: { canExport: boolean }) {
  const { data: inspections, isLoading: inspectionsLoading } = useQuery({
    queryKey: ['report-quality-inspections'],
    queryFn: () => qualityService.inspections.getAll(),
  });
  const { data: ncrs, isLoading: ncrsLoading } = useQuery({
    queryKey: ['report-quality-ncrs'],
    queryFn: () => qualityService.ncrs.getAll(),
  });

  if (inspectionsLoading || ncrsLoading) return <LoadingState />;
  if (!inspections || !ncrs) return null;

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold">الفحوصات ({inspections.length})</h2>
          <ExportCsvButton
            canExport={canExport}
            onExport={() =>
              exportToCsv(
                inspections.map((i) => ({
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
          <table className="w-full text-sm">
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
              {inspections.slice(0, 50).map((i) => (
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
      </div>

      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold">NCRs ({ncrs.length})</h2>
          <ExportCsvButton
            canExport={canExport}
            onExport={() =>
              exportToCsv(
                ncrs.map((n) => ({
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
          <table className="w-full text-sm">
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
              {ncrs.slice(0, 50).map((n) => (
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
      </div>
    </div>
  );
}

function ProcurementTab({ canExport }: { canExport: boolean }) {
  const { data: purchaseOrders, isLoading } = useQuery({
    queryKey: ['report-purchase-orders'],
    queryFn: () => procurementService.purchaseOrders.getAll(),
  });
  const { supplierName } = useReferenceData();

  if (isLoading) return <LoadingState />;
  if (!purchaseOrders) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">أوامر الشراء ({purchaseOrders.length})</h2>
        <ExportCsvButton
          canExport={canExport}
          onExport={() =>
            exportToCsv(
               purchaseOrders.map((po) => ({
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
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم أمر الشراء</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المورد</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المبلغ</th>
              <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المتوقع</th>
            </tr>
          </thead>
          <tbody>
            {purchaseOrders.slice(0, 100).map((po) => (
              <tr key={po.id} className="border-b hover:bg-muted/30">
                <td className="px-3 py-2 font-medium">{po.poNumber}</td>
                <td className="px-3 py-2">{supplierName(po.supplierId)}</td>
                <td className="px-3 py-2"><StatusBadge status={po.status} /></td>
                <td className="px-3 py-2">{po.total?.toLocaleString()}</td>
                <td className="px-3 py-2 text-muted-foreground">{po.expectedDelivery?.toDate().toLocaleDateString('ar-EG') ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {purchaseOrders.length > 100 && (
        <p className="text-xs text-muted-foreground">عرض أول 100 من أصل {purchaseOrders.length} أمر. تصدير CSV للحصول على الكل.</p>
      )}
    </div>
  );
}

