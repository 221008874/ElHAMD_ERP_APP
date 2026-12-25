import { describe, expect, it } from 'vitest';
import { buildMrpPlannedOrdersReport, buildMrpResultsReport } from '../mrpReports';
import { buildCanonicalDocument } from '../../../lib/document/model';
import type { MrpPlannedOrder, MrpResult } from '../../../types/firebase/mrp';

const plannedOrder = (over: Partial<MrpPlannedOrder> = {}): MrpPlannedOrder => ({
  id: 'mpo-1',
  mrpRunId: 'run-1',
  orderNumber: 'MPO-000001',
  productId: 'raw-1',
  productCode: 'RM-001',
  productName: 'حديد',
  quantity: 10,
  unit: 'كجم',
  unitCost: 5,
  totalCost: 50,
  leadTimeDays: 14,
  requiredByDate: { seconds: 1_800_000_000, nanoseconds: 0 },
  suggestedOrderDate: { seconds: 1_799_000_000, nanoseconds: 0 },
  status: 'pending',
  sourceOrderIds: [],
  demandSources: ['production_order'],
  ...over,
} as unknown as MrpPlannedOrder);

const mrpResult = (over: Partial<MrpResult> = {}): MrpResult => ({
  id: 'res-1',
  mrpRunId: 'run-1',
  productionOrderId: 'po-1',
  orderNumber: 'PO-1',
  bomId: 'bom-1',
  productId: 'raw-1',
  productCode: 'RM-001',
  productName: 'حديد',
  grossRequirement: 12,
  availableStock: 5,
  reservedStock: 0,
  netRequirement: 7,
  unit: 'كجم',
  unitCost: 5,
  shortageCost: 35,
  suggestedOrderQuantity: 7,
  leadTimeDays: 14,
  disposition: 'planned',
  demandSources: ['production_order'],
  ...over,
} as unknown as MrpResult);

describe('buildMrpPlannedOrdersReport', () => {
  it('exports one row per order with its make/buy type and status', () => {
    const report = buildMrpPlannedOrdersReport('MRP-1', [
      plannedOrder({ orderType: 'manufacturing' }),
      plannedOrder({ id: 'mpo-2', orderNumber: 'MPO-000002', status: 'approved' }),
    ]);

    expect(report.rows).toHaveLength(2);
    expect(report.rows[0]).toMatchObject({ orderType: 'تصنيع', status: 'معلق' });
    // Legacy orders without a type are purchases (the only convertible kind).
    expect(report.rows[1]).toMatchObject({ orderType: 'شراء', status: 'معتمد' });
    expect(report.reportCode).toBe('MRP-PLANNED-ORDERS');
    expect(report.meta).toMatchObject({ 'عدد الأوامر': 2, 'إجمالي التكلفة': 100 });
  });

  it('sums money but never mixed-unit quantities', () => {
    const report = buildMrpPlannedOrdersReport('MRP-1', [
      plannedOrder({ quantity: 10, unit: 'كجم', totalCost: 50 }),
      plannedOrder({ id: 'mpo-2', quantity: 3, unit: 'قطعة', totalCost: 60 }),
    ]);
    const model = buildCanonicalDocument(report);
    expect(model.totals?.byKey.totalCost).toBe('110.00');
    expect(model.totals?.byKey.quantity).toBeUndefined();
  });
});

describe('buildMrpResultsReport', () => {
  it('exports the MRP record and joins exception labels', () => {
    const report = buildMrpResultsReport('MRP-1', [
      mrpResult({ safetyStock: 8, scheduledReceipts: 4, projectedBalance: 1, exceptions: ['shortage', 'past_due'] }),
    ]);

    expect(report.rows[0]).toMatchObject({
      safetyStock: 8,
      scheduledReceipts: 4,
      projectedBalance: 1,
      exceptions: 'نقص · متأخر',
      disposition: 'مخطط',
    });
    expect(report.reportCode).toBe('MRP-COMPONENT-REQUIREMENTS');
  });

  it('sums shortage cost only', () => {
    const report = buildMrpResultsReport('MRP-1', [
      mrpResult({ shortageCost: 35 }),
      mrpResult({ id: 'res-2', productId: 'raw-2', shortageCost: 15 }),
    ]);
    const model = buildCanonicalDocument(report);
    expect(model.totals?.byKey.shortageCost).toBe('50.00');
    expect(model.totals?.byKey.netRequirement).toBeUndefined();
    expect(report.meta?.['إجمالي تكلفة النقص']).toBe(50);
  });
});
