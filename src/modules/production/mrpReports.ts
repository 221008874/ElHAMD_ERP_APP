/**
 * Governed MRP report models.
 *
 * Pure builders: they turn one run's stored rows into the canonical
 * `BusinessReportData` shape, so Excel / PDF / CSV / print are all renditions of
 * the same document and the page never formats anything.
 *
 * Quantities are in MIXED units (kg, pieces, litres…), so their columns are
 * marked `aggregate: 'none'`: summing kilograms and pieces into one total would
 * be a meaningless number presented as a total. Money columns do sum.
 */

import type { BusinessReportData } from '../../lib/document/model';
import {
  MRP_EXCEPTION_LABELS,
  MRP_PLANNED_ORDER_TYPE_LABELS,
  type MrpPlannedOrder,
  type MrpResult,
} from '../../types/firebase/mrp';

const PLANNED_STATUS_LABEL: Record<string, string> = {
  pending: 'معلق',
  approved: 'معتمد',
  converted_to_pr: 'محوَّل لطلب شراء',
  converted_to_production: 'محوَّل لأمر إنتاج',
  cancelled: 'ملغى',
};

const DISPOSITION_LABEL: Record<string, string> = {
  planned: 'مخطط',
  ordered: 'تم الطلب',
  fulfilled: 'مُلبّى',
  ignored: 'مُتجاهَل',
};

function exceptionsLabel(exceptions: readonly string[] | undefined): string {
  if (!exceptions || exceptions.length === 0) return '';
  return exceptions
    .map((exception) => MRP_EXCEPTION_LABELS[exception as keyof typeof MRP_EXCEPTION_LABELS] ?? exception)
    .join(' · ');
}

/** Planned orders of one run: the actionable output of the plan. */
export function buildMrpPlannedOrdersReport(runNumber: string, orders: MrpPlannedOrder[]): BusinessReportData {
  const rows = orders.map((order) => ({
    orderNumber: order.orderNumber,
    productCode: order.productCode,
    productName: order.productName,
    orderType: order.orderType ? MRP_PLANNED_ORDER_TYPE_LABELS[order.orderType] : 'شراء',
    quantity: order.quantity,
    unit: order.unit,
    unitCost: order.unitCost,
    totalCost: order.totalCost,
    leadTimeDays: order.leadTimeDays,
    suggestedOrderDate: order.suggestedOrderDate,
    requiredByDate: order.requiredByDate,
    status: PLANNED_STATUS_LABEL[order.status] ?? order.status,
    exceptions: exceptionsLabel(order.exceptions),
  }));

  return {
    title: 'أوامر الشراء المخططة',
    subtitle: `تشغيل تخطيط المواد ${runNumber}`,
    reportCode: 'MRP-PLANNED-ORDERS',
    kind: 'document',
    filename: `mrp-planned-orders-${runNumber}`,
    columns: [
      { key: 'orderNumber', label: 'رقم الأمر' },
      { key: 'productCode', label: 'كود الصنف' },
      { key: 'productName', label: 'الصنف' },
      { key: 'orderType', label: 'النوع' },
      { key: 'quantity', label: 'الكمية', type: 'number', aggregate: 'none' },
      { key: 'unit', label: 'الوحدة' },
      { key: 'unitCost', label: 'تكلفة الوحدة', type: 'currency', aggregate: 'none' },
      { key: 'totalCost', label: 'التكلفة الإجمالية', type: 'currency' },
      { key: 'leadTimeDays', label: 'المهلة (يوم)', type: 'integer', aggregate: 'none' },
      { key: 'suggestedOrderDate', label: 'تاريخ الإصدار', type: 'date' },
      { key: 'requiredByDate', label: 'مطلوب بحلول', type: 'date' },
      { key: 'status', label: 'الحالة' },
      { key: 'exceptions', label: 'التنبيهات' },
    ],
    rows,
    meta: {
      'عدد الأوامر': rows.length,
      'إجمالي التكلفة': orders.reduce((sum, order) => sum + (order.totalCost ?? 0), 0),
    },
  };
}

/** Component requirements of one run: gross → net per item. */
export function buildMrpResultsReport(runNumber: string, results: MrpResult[]): BusinessReportData {
  const rows = results.map((result) => ({
    productCode: result.productCode,
    productName: result.productName,
    grossRequirement: result.grossRequirement,
    availableStock: result.availableStock,
    safetyStock: result.safetyStock ?? 0,
    scheduledReceipts: result.scheduledReceipts ?? 0,
    netRequirement: result.netRequirement,
    suggestedOrderQuantity: result.suggestedOrderQuantity,
    projectedBalance: result.projectedBalance ?? 0,
    needDate: result.needDate ?? result.orderDueDate,
    unit: result.unit,
    unitCost: result.unitCost,
    shortageCost: result.shortageCost,
    disposition: DISPOSITION_LABEL[result.disposition] ?? result.disposition,
    exceptions: exceptionsLabel(result.exceptions),
  }));

  return {
    title: 'متطلبات المكونات',
    subtitle: `تشغيل تخطيط المواد ${runNumber}`,
    reportCode: 'MRP-COMPONENT-REQUIREMENTS',
    kind: 'document',
    filename: `mrp-requirements-${runNumber}`,
    columns: [
      { key: 'productCode', label: 'كود الصنف' },
      { key: 'productName', label: 'الصنف' },
      { key: 'grossRequirement', label: 'الاحتياج الإجمالي', type: 'number', aggregate: 'none' },
      { key: 'availableStock', label: 'المتوفر', type: 'number', aggregate: 'none' },
      { key: 'safetyStock', label: 'حد الأمان', type: 'number', aggregate: 'none' },
      { key: 'scheduledReceipts', label: 'توريدات مجدولة', type: 'number', aggregate: 'none' },
      { key: 'netRequirement', label: 'الاحتياج الصافي', type: 'number', aggregate: 'none' },
      { key: 'suggestedOrderQuantity', label: 'الكمية المقترحة', type: 'number', aggregate: 'none' },
      { key: 'projectedBalance', label: 'الرصيد المتوقع', type: 'number', aggregate: 'none' },
      { key: 'needDate', label: 'تاريخ الحاجة', type: 'date' },
      { key: 'unit', label: 'الوحدة' },
      { key: 'unitCost', label: 'تكلفة الوحدة', type: 'currency', aggregate: 'none' },
      { key: 'shortageCost', label: 'تكلفة النقص', type: 'currency' },
      { key: 'disposition', label: 'الحالة' },
      { key: 'exceptions', label: 'التنبيهات' },
    ],
    rows,
    meta: {
      'عدد المكونات': rows.length,
      'إجمالي تكلفة النقص': results.reduce((sum, result) => sum + (result.shortageCost ?? 0), 0),
    },
  };
}
