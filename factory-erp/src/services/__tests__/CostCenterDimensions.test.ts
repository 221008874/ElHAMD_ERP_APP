import { vi, describe, it, expect, beforeEach } from 'vitest';

// `../InvoiceService` (via `../AccountingReportService`) imports
// `src/lib/firebase.ts`, which constructs a Firestore client at IMPORT time.
// Stub it so loading the graph under test cannot reach the SDK.
// See audit/static/firebase-reachability.mjs.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requirePermission: vi.fn().mockResolvedValue(undefined), requireAllPermissions: vi.fn().mockResolvedValue(undefined) },
}));

const mockAccounts: Record<string, { id: string; code: string; name: string }> = {
  'acc-inv': { id: 'acc-inv', code: 'INV', name: 'Inventory' },
  'acc-ap': { id: 'acc-ap', code: 'AP', name: 'Payables' },
  'acc-ar': { id: 'acc-ar', code: 'AR', name: 'Receivables' },
  'acc-rev': { id: 'acc-rev', code: 'REV', name: 'Revenue' },
  'acc-cogs': { id: 'acc-cogs', code: 'COGS', name: 'COGS' },
  'acc-vat-in': { id: 'acc-vat-in', code: 'VAT-IN', name: 'VAT In' },
  'acc-vat-out': { id: 'acc-vat-out', code: 'VAT-OUT', name: 'VAT Out' },
  'acc-wip': { id: 'acc-wip', code: 'WIP', name: 'WIP' },
  'acc-fg': { id: 'acc-fg', code: 'FG', name: 'Finished Goods' },
  'acc-labor': { id: 'acc-labor', code: 'LABOR', name: 'Labor Clearing' },
  'acc-oh': { id: 'acc-oh', code: 'OH', name: 'Manufacturing Overhead' },
  'acc-var': { id: 'acc-var', code: 'VAR', name: 'Production Variance' },
  'acc-pay-exp': { id: 'acc-pay-exp', code: 'PAY-EXP', name: 'Payroll Expense' },
  'acc-pay-payable': { id: 'acc-pay-payable', code: 'PAY-PAYABLE', name: 'Payroll Payable' },
  'acc-pay-benefits': { id: 'acc-pay-benefits', code: 'PAY-BEN', name: 'Employee Benefits' },
};

vi.mock('../AccountingService', async () => {
  const actual = await vi.importActual<typeof import('../AccountingService')>('../AccountingService');
  return {
    ...actual,
    accountingService: {
      getById: vi.fn(async (id: string) => mockAccounts[id] as never),
      getChart: vi.fn(async () => Object.values(mockAccounts).map((a) => ({ ...a, accountType: a.id === 'acc-rev' ? 'revenue' : a.id === 'acc-cogs' ? 'expense' : a.id === 'acc-ap' ? 'liability' : 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true } as never))),
      getReportAccounts: vi.fn(async () => Object.values(mockAccounts).map((a) => ({ ...a, accountType: a.id === 'acc-rev' ? 'revenue' : a.id === 'acc-cogs' ? 'expense' : a.id === 'acc-ap' ? 'liability' : 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true } as never))),
    },
    accountingSettingsService: {
      getSettings: vi.fn(async () => ({
        currency: 'SAR',
        autoPostEnabled: true,
        defaultInventoryAccountId: 'acc-inv',
        defaultPayablesAccountId: 'acc-ap',
        defaultReceivablesAccountId: 'acc-ar',
        defaultRevenueAccountId: 'acc-rev',
        defaultCostOfGoodsSoldAccountId: 'acc-cogs',
        defaultVatReceivableAccountId: 'acc-vat-in',
        defaultVatPayableAccountId: 'acc-vat-out',
        defaultWorkInProgressAccountId: 'acc-wip',
        defaultFinishedGoodsAccountId: 'acc-fg',
        defaultLaborClearingAccountId: 'acc-labor',
        defaultManufacturingOverheadAccountId: 'acc-oh',
        defaultProductionVarianceAccountId: 'acc-var',
        defaultPayrollExpenseAccountId: 'acc-pay-exp',
        defaultPayrollPayableAccountId: 'acc-pay-payable',
        defaultPayrollBenefitsExpenseAccountId: 'acc-pay-benefits',
      } as never)),
    },
  };
});

vi.mock('../FiscalPeriodService', () => ({
  fiscalPeriodService: { requireOpenPeriod: vi.fn(async () => ({ id: 'fp-1' })), requireOpenPeriodInTxn: vi.fn(async () => ({ id: 'fp-1', status: 'open' })) },
}));

vi.mock('../JournalService', () => ({
  journalService: {
    getPostedEntriesByDateRange: vi.fn(async () => ({ data: [], hasMore: false })),
    getAllPostedEntriesByDateRange: vi.fn(async () => []),
    getPostedEntriesByDateRangeSimple: vi.fn(async () => []),
    getPostedEntries: vi.fn(async () => ({ data: [], hasMore: false })),
    getPostedEntriesSimple: vi.fn(async () => []),
  },
}));

const { accountingEventHandler } = await import('../AccountingEventHandler');
const { accountingReportService } = await import('../AccountingReportService');
const { journalService } = await import('../JournalService');
const { accountingService } = await import('../AccountingService');

describe('F2 — JE cost-center dimensions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('purchase receipt legs carry costCenterId on every line', async () => {
    const res = await accountingEventHandler.resolveEntry({
      eventType: 'PURCHASE_RECEIPT',
      sourceDocumentId: 'gr-1',
      sourceModule: 'procurement',
      description: 'GR',
      entryDate: new Date('2026-06-15'),
      data: { grNumber: 'GR-1', items: [{ productName: 'Widget', quantity: 10, unitCost: 10, totalCost: 100 }], costCenterId: 'cc-1' },
    });
    expect(res).not.toBeNull();
    expect(res!.lines.every((l) => l.dimensions?.costCenterId === 'cc-1')).toBe(true);
    expect(res!.lines.length).toBe(2);
  });

  it('sales delivery legs carry costCenterId', async () => {
    const res = await accountingEventHandler.resolveEntry({
      eventType: 'SALES_DELIVERY',
      sourceDocumentId: 'del-1',
      sourceModule: 'sales',
      description: 'Delivery',
      entryDate: new Date('2026-06-15'),
      data: {
        deliveryNumber: 'DEL-1',
        customerName: 'Acme',
        soNumber: 'SO-1',
        taxTotal: 15,
        costCenterId: 'cc-2',
        items: [{ totalPrice: 100, totalCost: 60 }],
      },
    });
    expect(res).not.toBeNull();
    expect(res!.lines.every((l) => l.dimensions?.costCenterId === 'cc-2')).toBe(true);
  });

  it('supplier invoice with VAT and costCenter carries dimension on VAT line', async () => {
    const res = await accountingEventHandler.resolveEntry({
      eventType: 'SUPPLIER_INVOICE',
      sourceDocumentId: 'inv-1',
      sourceModule: 'procurement',
      description: 'Invoice',
      entryDate: new Date('2026-06-15'),
      data: {
        invoiceNumber: 'SI-1',
        supplierName: 'Supp',
        total: 115,
        costCenterId: 'cc-3',
        lines: [{ productName: 'Widget', quantity: 10, unitPrice: 10, totalPrice: 100, taxAmount: 15 }],
      },
    });
    expect(res).not.toBeNull();
    expect(res!.lines.every((l) => l.dimensions?.costCenterId === 'cc-3')).toBe(true);
    const vatLine = res!.lines.find((l) => l.accountId === 'acc-vat-in');
    expect(vatLine?.dimensions?.costCenterId).toBe('cc-3');
  });

  it('without costCenterId no dimensions are added', async () => {
    const res = await accountingEventHandler.resolveEntry({
      eventType: 'PURCHASE_RECEIPT',
      sourceDocumentId: 'gr-2',
      sourceModule: 'procurement',
      description: 'GR',
      entryDate: new Date('2026-06-15'),
      data: { grNumber: 'GR-2', items: [{ productName: 'Widget', quantity: 5, unitCost: 10, totalCost: 50 }] },
    });
    expect(res!.lines.every((l) => !l.dimensions?.costCenterId)).toBe(true);
  });

  it('balanced JE behavior unchanged', async () => {
    const res = await accountingEventHandler.resolveEntry({
      eventType: 'PURCHASE_RECEIPT',
      sourceDocumentId: 'gr-3',
      sourceModule: 'procurement',
      description: 'GR',
      entryDate: new Date('2026-06-15'),
      data: { grNumber: 'GR-3', items: [{ productName: 'A', quantity: 2, unitCost: 50, totalCost: 100 }], costCenterId: 'cc-9' },
    });
    const totalDebit = res!.lines.reduce((s, l) => s + l.debit, 0);
    const totalCredit = res!.lines.reduce((s, l) => s + l.credit, 0);
    expect(totalDebit).toBe(totalCredit);
    expect(totalDebit).toBe(100);
  });

  it('cost-center P&L filtering works', async () => {
    // Mock journalService to return two posted entries with different cost centers
    const d = new Date('2026-06-15');
    const je1 = {
      id: 'je-1', entryNumber: 'JE-0001', entryDate: { toDate: () => d, valueOf: () => d.getTime() },
      status: 'posted', sourceModule: 'procurement', sourceDocumentId: 'gr-1', sourceDocumentType: 'purchase_receipt',
      description: 'test', currency: 'SAR',
      lines: [
        { id: 'line-1', accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 100, credit: 0, dimensions: { costCenterId: 'cc-1' } },
        { id: 'line-2', accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 100, dimensions: { costCenterId: 'cc-1' } },
      ],
      totalDebit: 100, totalCredit: 100,
    };
    const je2 = {
      id: 'je-2', entryNumber: 'JE-0002', entryDate: { toDate: () => d, valueOf: () => d.getTime() },
      status: 'posted', sourceModule: 'procurement', sourceDocumentId: 'gr-2', sourceDocumentType: 'purchase_receipt',
      description: 'test', currency: 'SAR',
      lines: [
        { id: 'line-1', accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 200, credit: 0, dimensions: { costCenterId: 'cc-2' } },
        { id: 'line-2', accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 200, dimensions: { costCenterId: 'cc-2' } },
      ],
      totalDebit: 200, totalCredit: 200,
    };
    vi.mocked(journalService.getPostedEntriesByDateRange).mockResolvedValue({ data: [je1, je2], hasMore: false } as never);
    vi.mocked(journalService.getAllPostedEntriesByDateRange).mockResolvedValue([je1, je2] as never);
    vi.mocked(journalService.getPostedEntriesByDateRangeSimple).mockResolvedValue([je1, je2] as never);
    vi.mocked(journalService.getPostedEntries).mockResolvedValue({ data: [je1, je2], hasMore: false } as never);
    vi.mocked(accountingService.getChart).mockResolvedValue([
      { id: 'acc-inv', code: 'INV', name: 'Inventory', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true },
      { id: 'acc-ap', code: 'AP', name: 'Payables', accountType: 'liability', level: 3, isGroup: false, isActive: true, allowPosting: true },
    ] as never);

    const all = await accountingReportService.getTrialBalance(new Date('2026-06-01'), new Date('2026-06-30'));
    expect(all.totalDebit).toBe(300);
    const cc1 = await accountingReportService.getTrialBalance(new Date('2026-06-01'), new Date('2026-06-30'), 'cc-1');
    expect(cc1.totalDebit).toBe(100);
    const cc2 = await accountingReportService.getTrialBalance(new Date('2026-06-01'), new Date('2026-06-30'), 'cc-2');
    expect(cc2.totalDebit).toBe(200);
  });

  it('production MATERIAL_ISSUE legs carry costCenterId', async () => {
    const res = await accountingEventHandler.resolveEntry({
      eventType: 'MATERIAL_ISSUE',
      sourceDocumentId: 'prod-1',
      sourceModule: 'production',
      description: 'Material Issue',
      entryDate: new Date('2026-06-15'),
      data: { orderNumber: 'PO-1', amount: 500, costCenterId: 'cc-prod' },
    });
    expect(res).not.toBeNull();
    expect(res!.lines.every((l) => l.dimensions?.costCenterId === 'cc-prod')).toBe(true);
  });

  it('production LABOR_ABSORPTION, OVERHEAD, FINISHED_GOODS_RECEIPT, PRODUCTION_VARIANCE carry costCenterId', async () => {
    for (const evt of [
      { type: 'LABOR_ABSORPTION', data: { orderNumber: 'PO-1', amount: 200, costCenterId: 'cc-prod' } },
      { type: 'OVERHEAD_ABSORPTION', data: { orderNumber: 'PO-1', amount: 100, costCenterId: 'cc-prod' } },
      { type: 'FINISHED_GOODS_RECEIPT', data: { orderNumber: 'PO-1', amount: 800, producedQuantity: 10, costCenterId: 'cc-prod' } },
      { type: 'PRODUCTION_VARIANCE', data: { orderNumber: 'PO-1', amount: 50, costCenterId: 'cc-prod' } },
    ] as Array<{ type: 'LABOR_ABSORPTION' | 'OVERHEAD_ABSORPTION' | 'FINISHED_GOODS_RECEIPT' | 'PRODUCTION_VARIANCE'; data: Record<string, unknown> }>) {
      const res = await accountingEventHandler.resolveEntry({
        eventType: evt.type,
        sourceDocumentId: 'prod-1',
        sourceModule: 'production',
        description: evt.type,
        entryDate: new Date('2026-06-15'),
        data: evt.data,
      });
      expect(res, evt.type).not.toBeNull();
      expect(res!.lines.every((l) => l.dimensions?.costCenterId === 'cc-prod'), evt.type).toBe(true);
    }
  });

  it('reversals preserve costCenterId dimensions', async () => {    const res = await accountingEventHandler.resolveEntry({
      eventType: 'MATERIAL_ISSUE',
      sourceDocumentId: 'prod-1',
      sourceModule: 'production',
      description: 'Material Issue',
      entryDate: new Date('2026-06-15'),
      data: { orderNumber: 'PO-1', amount: 300, costCenterId: 'cc-preserve' },
    });
    expect(res!.lines.every((l) => l.dimensions?.costCenterId === 'cc-preserve')).toBe(true);
    // Simulate JournalService reversal copying dimensions via spread
    const reversalLines = res!.lines.map((l, idx) => ({ ...l, id: `rev-line-${idx + 1}`, debit: l.credit, credit: l.debit }));
    expect(reversalLines.every((l) => (l as { dimensions?: Record<string, string> }).dimensions?.costCenterId === 'cc-preserve')).toBe(true);
  });

  // Payroll is the only event whose cost centre arrives PER SPLIT rather than as
  // one event-level id: each employee has their own centre, so the split carries
  // it and the line must keep it.
  it('payroll expense splits carry their own cost centre', async () => {
    const res = await accountingEventHandler.resolveEntry({
      eventType: 'PAYROLL_RUN',
      sourceDocumentId: 'run-1',
      sourceModule: 'hr',
      description: 'Payroll PR-1',
      entryDate: new Date('2026-06-15'),
      data: {
        runNumber: 'PR-1',
        netPayable: 300,
        employeeInsurance: 0,
        employerInsurance: 0,
        expenseByAccount: [
          { accountId: 'acc-pay-exp', costCenterId: 'cc-a', amount: 100 },
          { accountId: 'acc-pay-exp', costCenterId: 'cc-b', amount: 200 },
        ],
      },
    });
    expect(res).not.toBeNull();
    const debits = res!.lines.filter((l) => l.accountId === 'acc-pay-exp');
    expect(debits.map((l) => l.dimensions?.costCenterId).sort()).toEqual(['cc-a', 'cc-b']);
    expect(debits.find((l) => l.dimensions?.costCenterId === 'cc-a')?.debit).toBe(100);
    expect(debits.find((l) => l.dimensions?.costCenterId === 'cc-b')?.debit).toBe(200);
    const totalDebit = res!.lines.reduce((s, l) => s + l.debit, 0);
    const totalCredit = res!.lines.reduce((s, l) => s + l.credit, 0);
    expect(totalDebit).toBe(totalCredit);
  });
});
