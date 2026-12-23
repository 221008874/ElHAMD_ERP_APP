/**
 * Phase E — Financial-Flow Verification Tests
 *
 * Verifies the end-to-end flow:
 *   Business module → AccountingEvent → AccountingEventHandler → JournalService
 *   → FiscalPeriod validation → Journal Entry → Account Balances → Audit
 *
 * Tests all 4 flows (Procurement, Sales, Production, Assets) plus
 * closed-period rejection, balance atomicity, and period closing.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

// ═══════════════════════════════════════════════════════════════
// Mock Store — shared Firebase simulation
// ═══════════════════════════════════════════════════════════════

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: [
    'accounting:read', 'accounting:write', 'accounting:post',
    'procurement:write', 'sales:write', 'assets:write',
  ] as any,
}));

// ═══════════════════════════════════════════════════════════════
// Firebase Mock
// ═══════════════════════════════════════════════════════════════

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === '<=') {
        if ((docVal[c.field] as any) > (c.value as any)) return false;
      } else if (c.op === '>=') {
        if ((docVal[c.field] as any) < (c.value as any)) return false;
      }
    }
    return true;
  }

  return {
    collection: (_db: unknown, name: string) => {
      if (!mockStore.data[name]) mockStore.data[name] = {};
      return { id: name, col: name, collectionName: name };
    },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) {
        const ref = first as { collectionName?: string; id: string };
        return { col: ref.collectionName ?? ref.id, id: genId() };
      }
      if (third === undefined) return { col: second, id: genId() };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const docData = mockStore.data[ref.col]?.[ref.id];
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      activeConstraints = [];
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      if (qObj.constraints && Array.isArray(qObj.constraints)) {
        activeConstraints = qObj.constraints as { field: string; op: string; value: unknown }[];
      }
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (activeConstraints.length > 0) {
        entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>));
      }
      return {
        docs: entries.map(([id, d]) => ({
          id,
          data: () => { const { id: _id, ...rest } = d; return rest; },
        })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      mockStore.calls.push(`updateDoc(${ref.col}, ${ref.id})`);
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    }),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as any) && 'op' in (c as any)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
    },
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
            }
          });
        },
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
        commit: async () => { ops.forEach(op => op()); },
      };
    }),
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const txOps: (() => void)[] = [];
      const transaction = {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
            }
          });
        },
        get: vi.fn(async (ref: { col: string; id: string }) => {
          const docData = mockStore.data[ref.col]?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        }),
      };
      const result = await fn(transaction);
      txOps.forEach(op => op());
      return result;
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

// ═══════════════════════════════════════════════════════════════
// Authorization Mock
// ═══════════════════════════════════════════════════════════════

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

// ═══════════════════════════════════════════════════════════════
// DocumentNumber Mock
// ═══════════════════════════════════════════════════════════════

let jeCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(() => `JE-${String(++jeCounter).padStart(4, '0')}`),
  },
}));

// ═══════════════════════════════════════════════════════════════
// Seed Helpers
// ═══════════════════════════════════════════════════════════════

function seedAccount(id: string, code: string, name: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, code, name, accountType: 'asset', level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedSettings(overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNTING_SETTINGS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    fiscalYearStartMonth: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    // Default accounts mapped to seeded chart
    defaultInventoryAccountId: 'acc-inv',
    defaultInventoryAdjustmentAccountId: 'acc-inv-adj',
    defaultPayablesAccountId: 'acc-ap',
    defaultReceivablesAccountId: 'acc-ar',
    defaultRevenueAccountId: 'acc-rev',
    defaultCostOfGoodsSoldAccountId: 'acc-cogs',
    defaultCashAccountId: 'acc-cash',
    defaultWorkInProgressAccountId: 'acc-wip',
    defaultFinishedGoodsAccountId: 'acc-fg',
    defaultManufacturingOverheadAccountId: 'acc-oh',
    defaultAccumulatedDepreciationAccountId: 'acc-accum-dep',
    defaultDepreciationExpenseAccountId: 'acc-dep-exp',
    defaultDisposalGainLossAccountId: 'acc-disposal',
    defaultRetainedEarningsAccountId: 'acc-re',
    defaultVatReceivableAccountId: 'acc-vat-in',
    defaultVatPayableAccountId: 'acc-vat-out',
    ...overrides,
  };
}

function seedFiscalPeriod(id: string, status = 'open', startDate?: Date, endDate?: Date) {
  const col = COLLECTIONS.FISCAL_PERIODS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const start = startDate ?? new Date('2026-01-01');
  const end = endDate ?? new Date('2026-12-31');
  mockStore.data[col][id] = {
    id, periodNumber: 'FP-001', name: 'FY 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'yearly', status,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedChart() {
  // Assets
  seedAccount('acc-vat-in', '1160', 'ضريبة القيمة المضافة المدينة', { accountType: 'asset', category: 'current_asset' });
  seedAccount('acc-inv', '1141', 'المواد الخام', { accountType: 'asset', category: 'current_asset' });
  seedAccount('acc-inv-adj', '5910', 'تسوية المخزون', { accountType: 'expense', category: 'other_expense' });
  seedAccount('acc-wip', '1145', 'المخزون تحت التشغيل', { accountType: 'asset', category: 'current_asset' });
  seedAccount('acc-fg', '1150', 'البضائع التامة الصنع', { accountType: 'asset', category: 'current_asset' });
  seedAccount('acc-cash', '1110', 'النقدية', { accountType: 'asset', category: 'current_asset' });
  seedAccount('acc-ar', '1130', 'حسابات القبض', { accountType: 'asset', category: 'current_asset' });
  seedAccount('acc-accum-dep', '1291', 'إهلاك المباني', { accountType: 'asset', category: 'accum_depreciation' });
  seedAccount('acc-fixed', '1210', 'المباني', { accountType: 'asset', category: 'non_current_asset' });
  // Liabilities
  seedAccount('acc-ap', '2110', 'حسابات الدفع', { accountType: 'liability', category: 'current_liability' });
  seedAccount('acc-vat-out', '2130', 'ضريبة القيمة المضافة الدائنة', { accountType: 'liability', category: 'current_liability' });
  // Equity
  seedAccount('acc-re', '3200', 'الأرباح المحتجزة', { accountType: 'equity', category: 'equity' });
  // Revenue
  seedAccount('acc-rev', '4100', 'إيرادات المبيعات', { accountType: 'revenue', category: 'revenue' });
  // Expenses
  seedAccount('acc-cogs', '5100', 'تكلفة البضاعة المباعة', { accountType: 'expense', category: 'cogs' });
  seedAccount('acc-oh', '5500', 'مصروفات التصنيع', { accountType: 'expense', category: 'operating_expense' });
  seedAccount('acc-dep-exp', '5800', 'مصروف الإهلاك', { accountType: 'expense', category: 'other_income' });
  seedAccount('acc-disposal', '5900', 'خسارة التخلص من الأصول', { accountType: 'expense', category: 'other_expense' });
  // Group account (NOT a posting account)
  seedAccount('acc-group', '1000', 'الأصول', { isGroup: true, allowPosting: false });
  // Inactive account
  seedAccount('acc-inactive', '5200', 'مصروفات التشغيل', { isActive: false });
  // HR / payroll (PAYROLL_RUN)
  seedAccount('acc-payroll-exp', '5300', 'الرواتب والأجور', { accountType: 'expense', category: 'operating_expense' });
  seedAccount('acc-payroll-benefits', '5200', 'مصروفات التشغيل', { accountType: 'expense', category: 'operating_expense' });
  seedAccount('acc-payroll-payable', '2120', 'الاستحقاقات', { accountType: 'liability', category: 'current_liability' });
}

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

function getJournalEntries(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  if (!col) return [];
  return Object.values(col);
}

function getAccountBalances(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.ACCOUNT_BALANCES];
  if (!col) return [];
  return Object.values(col);
}

// ═══════════════════════════════════════════════════════════════
// Import services AFTER mocks
// ═══════════════════════════════════════════════════════════════

const { accountingEventHandler: handler } = await import('../AccountingEventHandler');

const { accountingService } = await import('../AccountingService');
const { journalService } = await import('../JournalService');
const { fiscalPeriodService } = await import('../FiscalPeriodService');
const { accountBalanceService } = await import('../AccountBalanceService');

// ═══════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════

describe('Phase E — Financial-Flow Verification', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    jeCounter = 0;
    vi.clearAllMocks();
    seedChart();
    seedSettings();
    seedFiscalPeriod('fp-1', 'open');
  });

  // ───────────────────────────────────────────────────────────
  // FLOW 1: PURCHASE_RECEIPT
  // ───────────────────────────────────────────────────────────

  describe('Flow 1 — Procurement (PURCHASE_RECEIPT)', () => {
    it('open period → succeeds with balanced JE + balance update + audit', async () => {
      await handler.emit({
        eventType: 'PURCHASE_RECEIPT',
        sourceDocumentId: 'gr-001',
        sourceModule: 'procurement',
        description: 'Goods Receipt #GR-001',
        entryDate: new Date('2026-06-15'),
        data: {
          grNumber: 'GR-001',
          supplierName: 'Al-Rashid Trading',
          items: [
            { productName: 'Steel Sheet', quantity: 100, unitCost: 50, totalCost: 5000 },
            { productName: 'Bolts', quantity: 500, unitCost: 2, totalCost: 1000 },
          ],
        },
      });

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);

      const je = entries[0];
      expect(je.status).toBe('posted');
      expect(je.sourceModule).toBe('procurement');
      expect(je.sourceDocumentId).toBe('gr-001');

      // Balanced: Dr Inventory 6000 / Cr AP 6000
      const lines = je.lines as any[];
      expect(lines.length).toBe(3); // 2 inventory lines + 1 AP line
      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
      expect(totalDebit).toBe(6000);

      // Account mapping: inventory debit, AP credit
      const invLines = lines.filter((l: any) => l.accountId === 'acc-inv');
      const apLine = lines.find((l: any) => l.accountId === 'acc-ap');
      expect(invLines.length).toBe(2);
      expect(invLines[0].debit).toBe(5000);
      expect(invLines[1].debit).toBe(1000);
      expect(apLine.credit).toBe(6000);

      // Balance updated
      const balances = getAccountBalances();
      expect(balances.length).toBeGreaterThan(0);
      const invBal = balances.find((b: any) => b.accountId === 'acc-inv');
      expect(invBal).toBeDefined();
      expect(invBal!.periodDebit).toBe(6000);

      // Source preserved
      expect(je.description).toContain('GR-001');
    });

    it('closed period → rejected (posting into closed period)', async () => {
      seedFiscalPeriod('fp-1', 'closed');

      await expect(handler.emit({
        eventType: 'PURCHASE_RECEIPT',
        sourceDocumentId: 'gr-002',
        sourceModule: 'procurement',
        description: 'Goods Receipt #GR-002',
        entryDate: new Date('2026-06-15'),
        data: {
          grNumber: 'GR-002',
          supplierName: 'Test Supplier',
          items: [{ productName: 'Item', quantity: 1, unitCost: 100, totalCost: 100 }],
        },
      })).rejects.toThrow(/فترة|period/i); // posting into closed period fails loudly

      const entries = getJournalEntries();
      // Draft is created but not posted (postEntry fails due to closed period)
      const postedEntries = entries.filter((e: any) => e.status === 'posted');
      expect(postedEntries.length).toBe(0);
    });

    it('no open period for date → rejected', async () => {
      // Delete the fiscal period
      delete mockStore.data[COLLECTIONS.FISCAL_PERIODS]!['fp-1'];

      await expect(handler.emit({
        eventType: 'PURCHASE_RECEIPT',
        sourceDocumentId: 'gr-003',
        sourceModule: 'procurement',
        description: 'Goods Receipt #GR-003',
        entryDate: new Date('2026-06-15'),
        data: {
          grNumber: 'GR-003',
          supplierName: 'Test',
          items: [{ productName: 'Item', quantity: 1, unitCost: 100, totalCost: 100 }],
        },
      })).rejects.toThrow(/فترة|period/i); // no open period for date fails loudly

      const entries = getJournalEntries();
      const postedEntries = entries.filter((e: any) => e.status === 'posted');
      expect(postedEntries.length).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // FLOW 7: SUPPLIER_INVOICE (Dr Inventory / Cr AP)
  // The AccountingEventHandler is the single source of truth for
  // supplier-invoice journal construction (used by InvoiceService.postInvoice).
  // ───────────────────────────────────────────────────────────

  describe('Flow 7 — Supplier Invoice (SUPPLIER_INVOICE)', () => {
    it('creates exactly one balanced supplier_invoice entry with identical Dr/Cr to postInvoice', async () => {
      await handler.emit({
        eventType: 'SUPPLIER_INVOICE',
        sourceDocumentId: 'inv-001',
        sourceModule: 'procurement',
        description: 'Supplier Invoice INV-001 - Al-Rashid Trading',
        entryDate: new Date('2026-06-15'),
        data: {
          invoiceNumber: 'INV-001',
          invoiceId: 'inv-001',
          supplierId: 'sup-1',
          supplierName: 'Al-Rashid Trading',
          total: 6150,
          lines: [
            { productId: 'p-1', productName: 'Steel Sheet', quantity: 100, unitPrice: 50, totalPrice: 5000, taxAmount: 500 },
            { productId: 'p-2', productName: 'Bolts', quantity: 500, unitPrice: 1.3, totalPrice: 650, taxAmount: 0 },
          ],
        },
      });

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const je = entries[0];
      expect(je.status).toBe('posted');
      expect(je.sourceModule).toBe('procurement');
      expect(je.sourceDocumentId).toBe('inv-001');
      expect(je.sourceDocumentType).toBe('supplier_invoice');

      // Dr Inventory per line = totalPrice (net, VAT excluded); Dr VAT input =
      // line tax; Cr AP = gross total. Recoverable VAT must not inflate stock.
      const lines = je.lines as any[];
      expect(lines.length).toBe(4); // 2 inventory lines + 1 VAT line + 1 AP line

      const invLines = lines.filter((l: any) => l.accountId === 'acc-inv');
      const vatLine = lines.find((l: any) => l.accountId === 'acc-vat-in');
      const apLine = lines.find((l: any) => l.accountId === 'acc-ap');
      expect(invLines.length).toBe(2);
      expect(invLines[0].debit).toBe(5000); // net — VAT excluded
      expect(invLines[1].debit).toBe(650);
      expect(vatLine.debit).toBe(500);
      expect(apLine.credit).toBe(6150);

      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
      expect(totalDebit).toBe(6150);

      // Account balance updated for AP (liability credit), Inventory (asset debit, net) and VAT input
      const balances = getAccountBalances();
      const invBal = balances.find((b: any) => b.accountId === 'acc-inv');
      const vatBal = balances.find((b: any) => b.accountId === 'acc-vat-in');
      const apBal = balances.find((b: any) => b.accountId === 'acc-ap');
      expect(invBal!.periodDebit).toBe(5650);
      expect(vatBal!.periodDebit).toBe(500);
      expect(apBal!.periodCredit).toBe(6150);
    });

    it('returns null (no entry) when auto-posting is disabled — drives fail-loud behavior', async () => {
      seedSettings({ autoPostEnabled: false });

      const entryId = await handler.emit({
        eventType: 'SUPPLIER_INVOICE',
        sourceDocumentId: 'inv-002',
        sourceModule: 'procurement',
        description: 'Supplier Invoice INV-002',
        entryDate: new Date('2026-06-15'),
        data: {
          invoiceNumber: 'INV-002',
          invoiceId: 'inv-002',
          supplierName: 'S',
          total: 100,
          lines: [{ productId: 'p-1', productName: 'Item', quantity: 1, unitPrice: 100, totalPrice: 100, taxAmount: 0 }],
        },
      });

      expect(entryId).toBeNull();
      expect(getJournalEntries().length).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // FLOW 2: SALES_DELIVERY
  // ───────────────────────────────────────────────────────────

  describe('Flow 2 — Sales (SALES_DELIVERY)', () => {
    it('delivery → AR/Revenue/COGS/Inventory mapping → balanced JE + balances', async () => {
      await handler.emit({
        eventType: 'SALES_DELIVERY',
        sourceDocumentId: 'del-001',
        sourceModule: 'sales',
        description: 'Delivery #DEL-001',
        entryDate: new Date('2026-06-15'),
        data: {
          deliveryNumber: 'DEL-001',
          soNumber: 'SO-001',
          customerName: 'Acme Corp',
          items: [
            { productName: 'Widget A', totalPrice: 8000, totalCost: 4000 },
            { productName: 'Widget B', totalPrice: 2000, totalCost: 1200 },
          ],
        },
      });

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);

      const je = entries[0];
      expect(je.status).toBe('posted');
      expect(je.sourceModule).toBe('sales');
      expect(je.sourceDocumentId).toBe('del-001');

      const lines = je.lines as any[];
      expect(lines.length).toBe(4);

      // Dr AR 10000, Cr Revenue 10000, Dr COGS 5200, Cr Inventory 5200
      const arLine = lines.find((l: any) => l.accountId === 'acc-ar');
      const revLine = lines.find((l: any) => l.accountId === 'acc-rev');
      const cogsLine = lines.find((l: any) => l.accountId === 'acc-cogs');
      const invLine = lines.find((l: any) => l.accountId === 'acc-inv');

      expect(arLine.debit).toBe(10000);
      expect(revLine.credit).toBe(10000);
      expect(cogsLine.debit).toBe(5200);
      expect(invLine.credit).toBe(5200);

      // Balanced
      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
      expect(totalDebit).toBe(15200);

      // Source preserved
      expect(je.description).toContain('DEL-001');
    });

    it('closed period → rejected', async () => {
      seedFiscalPeriod('fp-1', 'closed');

      await expect(handler.emit({
        eventType: 'SALES_DELIVERY',
        sourceDocumentId: 'del-002',
        sourceModule: 'sales',
        description: 'Delivery #DEL-002',
        entryDate: new Date('2026-06-15'),
        data: {
          deliveryNumber: 'DEL-002', soNumber: 'SO-002', customerName: 'Test',
          items: [{ productName: 'Item', totalPrice: 1000, totalCost: 600 }],
        },
      })).rejects.toThrow(/فترة|period/i); // posting into closed period fails loudly

      const postedEntries = getJournalEntries().filter((e: any) => e.status === 'posted');
      expect(postedEntries.length).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // FLOW 3: PRODUCTION (MATERIAL_ISSUE, OVERHEAD_ABSORPTION, FINISHED_GOODS_RECEIPT)
  // ───────────────────────────────────────────────────────────

  describe('Flow 3 — Production', () => {
    it('MATERIAL_ISSUE → Dr WIP / Cr Inventory', async () => {
      await handler.emit({
        eventType: 'MATERIAL_ISSUE',
        sourceDocumentId: 'mo-001',
        sourceModule: 'production',
        description: 'Material Issue for MO-001',
        entryDate: new Date('2026-06-15'),
        data: { orderNumber: 'MO-001', amount: 3000 },
      });

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const lines = entries[0].lines as any[];
      expect(lines.length).toBe(2);

      const wipLine = lines.find((l: any) => l.accountId === 'acc-wip');
      const invLine = lines.find((l: any) => l.accountId === 'acc-inv');
      expect(wipLine.debit).toBe(3000);
      expect(invLine.credit).toBe(3000);

      // Balanced
      expect(wipLine.debit).toBeCloseTo(invLine.credit);
    });

    it('OVERHEAD_ABSORPTION → Dr WIP / Cr Manufacturing Overhead', async () => {
      await handler.emit({
        eventType: 'OVERHEAD_ABSORPTION',
        sourceDocumentId: 'mo-001',
        sourceModule: 'production',
        description: 'Overhead for MO-001',
        entryDate: new Date('2026-06-15'),
        data: { orderNumber: 'MO-001', amount: 1500 },
      });

      const entries = getJournalEntries();
      const lines = entries[0].lines as any[];
      const wipLine = lines.find((l: any) => l.accountId === 'acc-wip');
      const ohLine = lines.find((l: any) => l.accountId === 'acc-oh');
      expect(wipLine.debit).toBe(1500);
      expect(ohLine.credit).toBe(1500);
    });

    it('FINISHED_GOODS_RECEIPT → Dr FG / Cr WIP', async () => {
      await handler.emit({
        eventType: 'FINISHED_GOODS_RECEIPT',
        sourceDocumentId: 'mo-001',
        sourceModule: 'production',
        description: 'FG Receipt for MO-001',
        entryDate: new Date('2026-06-15'),
        data: { orderNumber: 'MO-001', amount: 4500, producedQuantity: 100 },
      });

      const entries = getJournalEntries();
      const lines = entries[0].lines as any[];
      const fgLine = lines.find((l: any) => l.accountId === 'acc-fg');
      const wipLine = lines.find((l: any) => l.accountId === 'acc-wip');
      expect(fgLine.debit).toBe(4500);
      expect(wipLine.credit).toBe(4500);
    });

    it('all three production events are balanced', async () => {
      const events = [
        { eventType: 'MATERIAL_ISSUE' as const, data: { orderNumber: 'MO-002', amount: 2000 } },
        { eventType: 'OVERHEAD_ABSORPTION' as const, data: { orderNumber: 'MO-002', amount: 800 } },
        { eventType: 'FINISHED_GOODS_RECEIPT' as const, data: { orderNumber: 'MO-002', amount: 2800, producedQuantity: 50 } },
      ];

      for (const evt of events) {
        await handler.emit({
          ...evt,
          sourceDocumentId: 'mo-002',
          sourceModule: 'production',
          description: `${evt.eventType} for MO-002`,
          entryDate: new Date('2026-06-15'),
        });
      }

      const entries = getJournalEntries();
      expect(entries.length).toBe(3);

      for (const je of entries) {
        const lines = je.lines as any[];
        const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
        const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
        expect(totalDebit).toBeCloseTo(totalCredit);
      }
    });
  });

  // ───────────────────────────────────────────────────────────
  // FLOW 8: INVENTORY ADJUSTMENT (stocktake / write-off)
  // ───────────────────────────────────────────────────────────

  describe('Flow 8 — Inventory Adjustment', () => {
    const emitAdjustment = (amount: number, reference = 'ST-0001') => handler.emit({
      eventType: 'INVENTORY_ADJUSTMENT',
      sourceDocumentId: reference,
      sourceModule: 'inventory',
      description: `Stocktake ${reference}`,
      entryDate: new Date('2026-06-15'),
      data: { reference, reason: 'stocktake', amount },
    });

    it('a count LOSS → Dr Inventory Adjustment / Cr Inventory', async () => {
      await emitAdjustment(-240);

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const lines = entries[0].lines as any[];
      const adjustmentLine = lines.find((l) => l.accountId === 'acc-inv-adj');
      const inventoryLine = lines.find((l) => l.accountId === 'acc-inv');
      expect(adjustmentLine.debit).toBe(240);
      expect(inventoryLine.credit).toBe(240);
    });

    it('a count GAIN → Dr Inventory / Cr Inventory Adjustment', async () => {
      await emitAdjustment(90, 'ST-0002');

      const lines = getJournalEntries()[0].lines as any[];
      const adjustmentLine = lines.find((l) => l.accountId === 'acc-inv-adj');
      const inventoryLine = lines.find((l) => l.accountId === 'acc-inv');
      expect(inventoryLine.debit).toBe(90);
      expect(adjustmentLine.credit).toBe(90);
    });

    it('a zero-value adjustment posts nothing', async () => {
      const entryId = await emitAdjustment(0);

      expect(entryId).toBeNull();
      expect(getJournalEntries()).toHaveLength(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // FLOW 4: ASSETS (ACQUISITION, DISPOSAL, DEPRECIATION)
  // ───────────────────────────────────────────────────────────

  describe('Flow 4 — Assets', () => {
    it('ASSET_ACQUISITION → Dr Fixed Asset / Cr AP', async () => {
      await handler.emit({
        eventType: 'ASSET_ACQUISITION',
        sourceDocumentId: 'ast-001',
        sourceModule: 'assets',
        description: 'Acquire CNC Machine',
        entryDate: new Date('2026-06-15'),
        data: {
          linkedAccountId: 'acc-fixed',
          counterpartyAccountId: 'acc-ap',
          amount: 120000,
          assetTag: 'CNC-001',
        },
      });

      const entries = getJournalEntries();
      const lines = entries[0].lines as any[];
      expect(lines.length).toBe(2);

      const fixedLine = lines.find((l: any) => l.accountId === 'acc-fixed');
      const apLine = lines.find((l: any) => l.accountId === 'acc-ap');
      expect(fixedLine.debit).toBe(120000);
      expect(apLine.credit).toBe(120000);
    });

    it('DEPRECIATION → Dr Dep Expense / Cr Accum Depreciation', async () => {
      await handler.emit({
        eventType: 'DEPRECIATION',
        sourceDocumentId: 'dep-001',
        sourceModule: 'assets',
        description: 'Monthly depreciation',
        entryDate: new Date('2026-06-30'),
        data: {
          depreciationAmount: 2000,
          assetTag: 'CNC-001',
          period: '2026-06',
        },
      });

      const entries = getJournalEntries();
      const lines = entries[0].lines as any[];
      const depExpLine = lines.find((l: any) => l.accountId === 'acc-dep-exp');
      const accumLine = lines.find((l: any) => l.accountId === 'acc-accum-dep');
      expect(depExpLine.debit).toBe(2000);
      expect(accumLine.credit).toBe(2000);
    });

    it('ASSET_DISPOSAL → correct multi-line entry (loss scenario)', async () => {
      await handler.emit({
        eventType: 'ASSET_DISPOSAL',
        sourceDocumentId: 'disp-001',
        sourceModule: 'assets',
        description: 'Dispose old vehicle',
        entryDate: new Date('2026-06-15'),
        data: {
          linkedAccountId: 'acc-fixed',
          counterpartyAccountId: 'acc-cash',
          accumDepAccountId: 'acc-accum-dep',
          disposalAccountId: 'acc-disposal',
          cost: 100000,
          accumulatedDepreciation: 80000,
          proceeds: 15000,
          gainLoss: -5000, // loss: proceeds (15000) - NBV (20000) = -5000
          assetTag: 'VEH-001',
        },
      });

      const entries = getJournalEntries();
      const lines = entries[0].lines as any[];

      // Dr Accum Dep 80000, Dr Cash 15000, Dr Loss 5000, Cr Fixed Asset 100000
      expect(lines.length).toBe(4);

      const accumLine = lines.find((l: any) => l.accountId === 'acc-accum-dep');
      const cashLine = lines.find((l: any) => l.accountId === 'acc-cash');
      const lossLine = lines.find((l: any) => l.accountId === 'acc-disposal');
      const fixedLine = lines.find((l: any) => l.accountId === 'acc-fixed');

      expect(accumLine.debit).toBe(80000);
      expect(cashLine.debit).toBe(15000);
      expect(lossLine.debit).toBe(5000);
      expect(fixedLine.credit).toBe(100000);

      // Balanced
      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
    });

    it('ASSET_DISPOSAL → gain scenario', async () => {
      await handler.emit({
        eventType: 'ASSET_DISPOSAL',
        sourceDocumentId: 'disp-002',
        sourceModule: 'assets',
        description: 'Dispose equipment at gain',
        entryDate: new Date('2026-06-15'),
        data: {
          linkedAccountId: 'acc-fixed',
          counterpartyAccountId: 'acc-cash',
          accumDepAccountId: 'acc-accum-dep',
          disposalAccountId: 'acc-disposal',
          cost: 50000,
          accumulatedDepreciation: 30000,
          proceeds: 25000,
          gainLoss: 5000, // gain: proceeds (25000) - NBV (20000) = 5000
          assetTag: 'EQP-001',
        },
      });

      const entries = getJournalEntries();
      const lines = entries[0].lines as any[];

      // Dr Accum Dep 30000, Dr Cash 25000, Cr Fixed Asset 50000, Cr Gain 5000
      const gainLine = lines.find((l: any) => l.accountId === 'acc-disposal');
      expect(gainLine.credit).toBe(5000);
    });
  });

  // ───────────────────────────────────────────────────────────
  // GROUP/INACTIVE ACCOUNT REJECTION
  // ───────────────────────────────────────────────────────────

  describe('Group/inactive account rejection', () => {
    it('group account → postEntry rejects', async () => {
      const draft = await journalService.createDraft({
        entryDate: new Date('2026-06-15'),
        sourceModule: 'procurement',
        sourceDocumentId: 'test-1',
        sourceDocumentType: 'test',
        description: 'Test with group account',
        lines: [
          { accountId: 'acc-group', accountCode: '1000', accountName: 'الأصول', debit: 100, credit: 0 },
          { accountId: 'acc-cash', accountCode: '1110', accountName: 'النقدية', debit: 0, credit: 100 },
        ],
      });

      await expect(journalService.postEntry(draft.id)).rejects.toThrow('not a posting account');
    });

    it('inactive account → postEntry rejects', async () => {
      const draft = await journalService.createDraft({
        entryDate: new Date('2026-06-15'),
        sourceModule: 'procurement',
        sourceDocumentId: 'test-2',
        sourceDocumentType: 'test',
        description: 'Test with inactive account',
        lines: [
          { accountId: 'acc-inactive', accountCode: '5200', accountName: 'مصروفات التشغيل', debit: 100, credit: 0 },
          { accountId: 'acc-cash', accountCode: '1110', accountName: 'النقدية', debit: 0, credit: 100 },
        ],
      });

      await expect(journalService.postEntry(draft.id)).rejects.toThrow('not active');
    });
  });

  // ───────────────────────────────────────────────────────────
  // DEBIT === CREDIT VALIDATION
  // ───────────────────────────────────────────────────────────

  describe('Unbalanced entry rejection', () => {
    it('unbalanced draft → createDraft rejects', async () => {
      await expect(journalService.createDraft({
        entryDate: new Date('2026-06-15'),
        sourceModule: 'procurement',
        sourceDocumentId: 'test-3',
        sourceDocumentType: 'test',
        description: 'Unbalanced',
        lines: [
          { accountId: 'acc-cash', accountCode: '1110', accountName: 'النقدية', debit: 100, credit: 0 },
          { accountId: 'acc-ap', accountCode: '2110', accountName: 'حسابات الدفع', debit: 0, credit: 80 },
        ],
      })).rejects.toThrow('must balance');
    });
  });

  // ───────────────────────────────────────────────────────────
  // BALANCE ATOMICITY
  // ───────────────────────────────────────────────────────────

  describe('Balance atomicity', () => {
    it('on successful post, all affected accounts get balance records', async () => {
      await handler.emit({
        eventType: 'PURCHASE_RECEIPT',
        sourceDocumentId: 'gr-atomic',
        sourceModule: 'procurement',
        description: 'Atomic test',
        entryDate: new Date('2026-06-15'),
        data: {
          grNumber: 'GR-ATOMIC',
          supplierName: 'Test',
          items: [{ productName: 'Item', quantity: 1, unitCost: 500, totalCost: 500 }],
        },
      });

      const balances = getAccountBalances();
      const invBal = balances.find((b: any) => b.accountId === 'acc-inv');
      const apBal = balances.find((b: any) => b.accountId === 'acc-ap');
      expect(invBal).toBeDefined();
      expect(apBal).toBeDefined();
      expect(invBal!.periodDebit).toBe(500);
      expect(apBal!.periodCredit).toBe(500);
    });

    it('on failed post (closed period), no balance records created', async () => {
      seedFiscalPeriod('fp-1', 'closed');

      await expect(handler.emit({
        eventType: 'PURCHASE_RECEIPT',
        sourceDocumentId: 'gr-fail',
        sourceModule: 'procurement',
        description: 'Should fail',
        entryDate: new Date('2026-06-15'),
        data: {
          grNumber: 'GR-FAIL',
          supplierName: 'Test',
          items: [{ productName: 'Item', quantity: 1, unitCost: 500, totalCost: 500 }],
        },
      })).rejects.toThrow(/فترة|period/i);

      const balances = getAccountBalances();
      expect(balances.length).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // CLOSED-PERIOD REJECTION (all flows)
  // ───────────────────────────────────────────────────────────

  describe('Closed-period rejection', () => {
    it('all event types rejected when period is closed', async () => {
      seedFiscalPeriod('fp-1', 'closed');

      const events = [
        {
          eventType: 'PURCHASE_RECEIPT' as const,
          data: { grNumber: 'GR-X', supplierName: 'X', items: [{ productName: 'I', quantity: 1, unitCost: 100, totalCost: 100 }] },
          desc: 'GR',
        },
        {
          eventType: 'SALES_DELIVERY' as const,
          data: { deliveryNumber: 'D-X', soNumber: 'SO-X', customerName: 'X', items: [{ productName: 'I', totalPrice: 100, totalCost: 60 }] },
          desc: 'Delivery',
        },
        {
          eventType: 'MATERIAL_ISSUE' as const,
          data: { orderNumber: 'MO-X', amount: 100 },
          desc: 'Material',
        },
        {
          eventType: 'DEPRECIATION' as const,
          // `depreciationAmount` is the field the DEPRECIATION line builder
          // reads. This fixture used to pass `amount`, which the builder turns
          // into `depreciationAmount ?? 0` — so every line was 0/0 and the
          // "closed period" assertion was really being satisfied by a
          // zero-total entry that happened to balance.
          data: { depreciationAmount: 100, assetTag: 'A-X', period: '2026-06' },
          desc: 'Depreciation',
        },
      ];

      for (const evt of events) {
        await expect(handler.emit({
          ...evt,
          sourceDocumentId: 'closed-test',
          sourceModule: 'procurement',
          description: evt.desc,
          entryDate: new Date('2026-06-15'),
        })).rejects.toThrow(/فترة|period/i);
      }

      expect(getJournalEntries().filter((e: any) => e.status === 'posted').length).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // SOURCE/REFERENCE PRESERVATION
  // ───────────────────────────────────────────────────────────

  describe('Source/reference preservation', () => {
    it('sourceDocumentId, sourceModule, description are preserved through to JE', async () => {
      await handler.emit({
        eventType: 'PURCHASE_RECEIPT',
        sourceDocumentId: 'gr-trace-001',
        sourceModule: 'procurement',
        description: 'Trace test for GR-001',
        entryDate: new Date('2026-06-15'),
        data: {
          grNumber: 'GR-TRACE',
          supplierName: 'Trace Supplier',
          items: [{ productName: 'Item', quantity: 1, unitCost: 100, totalCost: 100 }],
        },
      });

      const entries = getJournalEntries();
      const je = entries[0];
      expect(je.sourceDocumentId).toBe('gr-trace-001');
      expect(je.sourceModule).toBe('procurement');
      expect(je.description).toContain('Trace test for GR-001');
    });
  });

  // ───────────────────────────────────────────────────────────
  // PERIOD CLOSING
  // ───────────────────────────────────────────────────────────

  describe('Period closing', () => {
    it('open → post entries → closePeriod → retained earnings entry → locked', async () => {
      // Post some entries first
      await handler.emit({
        eventType: 'SALES_DELIVERY',
        sourceDocumentId: 'del-close',
        sourceModule: 'sales',
        description: 'Revenue for closing test',
        entryDate: new Date('2026-06-15'),
        data: {
          deliveryNumber: 'DEL-CLOSE', soNumber: 'SO-CLOSE', customerName: 'Test',
          items: [{ productName: 'Item', totalPrice: 10000, totalCost: 6000 }],
        },
      });

      const beforeEntries = getJournalEntries().length;
      expect(beforeEntries).toBe(1);

      // Close the period
      const closingEntryId = await fiscalPeriodService.closePeriod('fp-1', 'user-1', 'user@test.com');

      // Verify the period is closed
      const period = await fiscalPeriodService.getById('fp-1');
      expect(period!.status).toBe('closed');
      expect(period!.closingEntryId).toBeDefined();

      // Verify a closing entry was created
      const allEntries = getJournalEntries();
      expect(allEntries.length).toBe(2); // original + closing

      // Lock the period
      await fiscalPeriodService.lockPeriod('fp-1', 'user-1');
      const locked = await fiscalPeriodService.getById('fp-1');
      expect(locked!.status).toBe('locked');

      // Posting into locked period should fail
      seedFiscalPeriod('fp-2', 'open', new Date('2027-01-01'), new Date('2027-12-31'));
      await expect(handler.emit({
        eventType: 'PURCHASE_RECEIPT',
        sourceDocumentId: 'gr-after-lock',
        sourceModule: 'procurement',
        description: 'Should fail',
        entryDate: new Date('2026-06-15'), // Still in locked fp-1
        data: {
          grNumber: 'GR-LOCKED', supplierName: 'Test',
          items: [{ productName: 'Item', quantity: 1, unitCost: 100, totalCost: 100 }],
        },
      })).rejects.toThrow(/فترة|period/i); // posting into locked period fails loudly

      // Only 2 posted entries (no new one posted into locked period)
      const postedCount = getJournalEntries().filter((e: any) => e.status === 'posted').length;
      expect(postedCount).toBe(2);
    });
  });

  // ───────────────────────────────────────────────────────────
  // AUTO-POST DISABLED
  // ───────────────────────────────────────────────────────────

  describe('autoPost disabled', () => {
    it('no entries posted when autoPostEnabled is false', async () => {
      seedSettings({ autoPostEnabled: false });

      await handler.emit({
        eventType: 'PURCHASE_RECEIPT',
        sourceDocumentId: 'gr-noauto',
        sourceModule: 'procurement',
        description: 'Should not post',
        entryDate: new Date('2026-06-15'),
        data: {
          grNumber: 'GR-NOAUTO', supplierName: 'Test',
          items: [{ productName: 'Item', quantity: 1, unitCost: 100, totalCost: 100 }],
        },
      });

      expect(getJournalEntries().length).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // FLOW 8: PAYMENT_PAYABLE
  // ───────────────────────────────────────────────────────────

  describe('Flow 8 — Payment Payable (PAYMENT_PAYABLE)', () => {
    it('open period → Dr AP / Cr Cash with balanced JE + balance update', async () => {
      await handler.emit({
        eventType: 'PAYMENT_PAYABLE',
        sourceDocumentId: 'pay-001',
        sourceModule: 'procurement',
        description: 'Payment to Al-Rashid Trading',
        entryDate: new Date('2026-06-15'),
        data: {
          accountId: 'acc-cash',
          counterpartyAccountId: 'acc-ap',
          amount: 5000,
          counterpartyName: 'Al-Rashid Trading',
        },
      });

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);

      const je = entries[0];
      expect(je.status).toBe('posted');
      expect(je.sourceModule).toBe('procurement');
      expect(je.sourceDocumentId).toBe('pay-001');

      const lines = je.lines as any[];
      expect(lines.length).toBe(2);

      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
      expect(totalDebit).toBe(5000);

      // Dr AP / Cr Cash
      const apLine = lines.find((l: any) => l.accountId === 'acc-ap');
      const cashLine = lines.find((l: any) => l.accountId === 'acc-cash');
      expect(apLine).toBeDefined();
      expect(apLine.debit).toBe(5000);
      expect(apLine.credit).toBe(0);
      expect(cashLine).toBeDefined();
      expect(cashLine.debit).toBe(0);
      expect(cashLine.credit).toBe(5000);

      // Balance updated
      const balances = getAccountBalances();
      const apBal = balances.find((b: any) => b.accountId === 'acc-ap');
      const cashBal = balances.find((b: any) => b.accountId === 'acc-cash');
      expect(apBal).toBeDefined();
      expect(apBal!.periodDebit).toBe(5000);
      expect(cashBal).toBeDefined();
      expect(cashBal!.periodCredit).toBe(5000);
    });

    it('missing accountId → returns null', async () => {
      const result = await handler.emit({
        eventType: 'PAYMENT_PAYABLE',
        sourceDocumentId: 'pay-002',
        sourceModule: 'procurement',
        description: 'Missing account',
        entryDate: new Date('2026-06-15'),
        data: {
          counterpartyAccountId: 'acc-ap',
          amount: 1000,
          counterpartyName: 'Test',
        },
      });
      expect(result).toBeNull();
    });

    it('closed period → rejected (no posted JE)', async () => {
      seedFiscalPeriod('fp-1', 'closed');

      await expect(handler.emit({
        eventType: 'PAYMENT_PAYABLE',
        sourceDocumentId: 'pay-003',
        sourceModule: 'procurement',
        description: 'Closed period payment',
        entryDate: new Date('2026-06-15'),
        data: {
          accountId: 'acc-cash',
          counterpartyAccountId: 'acc-ap',
          amount: 1000,
          counterpartyName: 'Test',
        },
      })).rejects.toThrow(/فترة|period/i);

      const posted = getJournalEntries().filter((e: any) => e.status === 'posted');
      expect(posted.length).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // FLOW 9: PAYMENT_RECEIVABLE
  // ───────────────────────────────────────────────────────────

  describe('Flow 9 — Payment Receivable (PAYMENT_RECEIVABLE)', () => {
    it('open period → Dr Cash / Cr AR with balanced JE + balance update', async () => {
      await handler.emit({
        eventType: 'PAYMENT_RECEIVABLE',
        sourceDocumentId: 'pay-recv-001',
        sourceModule: 'sales',
        description: 'Payment from Customer A',
        entryDate: new Date('2026-06-15'),
        data: {
          accountId: 'acc-cash',
          counterpartyAccountId: 'acc-ar',
          amount: 3000,
          counterpartyName: 'Customer A',
        },
      });

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);

      const je = entries[0];
      expect(je.status).toBe('posted');
      expect(je.sourceModule).toBe('sales');
      expect(je.sourceDocumentId).toBe('pay-recv-001');

      const lines = je.lines as any[];
      expect(lines.length).toBe(2);

      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
      expect(totalDebit).toBe(3000);

      // Dr Cash / Cr AR
      const cashLine = lines.find((l: any) => l.accountId === 'acc-cash');
      const arLine = lines.find((l: any) => l.accountId === 'acc-ar');
      expect(cashLine).toBeDefined();
      expect(cashLine.debit).toBe(3000);
      expect(cashLine.credit).toBe(0);
      expect(arLine).toBeDefined();
      expect(arLine.debit).toBe(0);
      expect(arLine.credit).toBe(3000);

      // Balance updated
      const balances = getAccountBalances();
      const cashBal = balances.find((b: any) => b.accountId === 'acc-cash');
      const arBal = balances.find((b: any) => b.accountId === 'acc-ar');
      expect(cashBal).toBeDefined();
      expect(cashBal!.periodDebit).toBe(3000);
      expect(arBal).toBeDefined();
      expect(arBal!.periodCredit).toBe(3000);
    });

    it('missing counterpartyAccountId → returns null', async () => {
      const result = await handler.emit({
        eventType: 'PAYMENT_RECEIVABLE',
        sourceDocumentId: 'pay-recv-002',
        sourceModule: 'sales',
        description: 'Missing AR account',
        entryDate: new Date('2026-06-15'),
        data: {
          accountId: 'acc-cash',
          amount: 1000,
          counterpartyName: 'Test',
        },
      });
      expect(result).toBeNull();
    });
  });

  // ───────────────────────────────────────────────────────────
  // FLOW 10: PAYMENT_REVERSAL
  // ───────────────────────────────────────────────────────────

  describe('Flow 10 — Payment Reversal (PAYMENT_REVERSAL)', () => {
    it('reversing payable → Dr Cash / Cr AP (swapped from original)', async () => {
      await handler.emit({
        eventType: 'PAYMENT_REVERSAL',
        sourceDocumentId: 'pay-rev-001',
        sourceModule: 'procurement',
        description: 'Reversal of payment to supplier',
        entryDate: new Date('2026-06-20'),
        data: {
          accountId: 'acc-cash',
          counterpartyAccountId: 'acc-ap',
          amount: 5000,
          direction: 'payable',
          counterpartyName: 'Al-Rashid Trading',
        },
      });

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);

      const je = entries[0];
      expect(je.status).toBe('posted');

      const lines = je.lines as any[];
      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
      expect(totalDebit).toBe(5000);

      // Reversal of payable: Dr Cash / Cr AP
      const cashLine = lines.find((l: any) => l.accountId === 'acc-cash');
      const apLine = lines.find((l: any) => l.accountId === 'acc-ap');
      expect(cashLine.debit).toBe(5000);
      expect(cashLine.credit).toBe(0);
      expect(apLine.debit).toBe(0);
      expect(apLine.credit).toBe(5000);
    });

    it('reversing receivable → Dr AR / Cr Cash (swapped from original)', async () => {
      await handler.emit({
        eventType: 'PAYMENT_REVERSAL',
        sourceDocumentId: 'pay-rev-002',
        sourceModule: 'sales',
        description: 'Reversal of payment from customer',
        entryDate: new Date('2026-06-20'),
        data: {
          accountId: 'acc-cash',
          counterpartyAccountId: 'acc-ar',
          amount: 3000,
          direction: 'receivable',
          counterpartyName: 'Customer A',
        },
      });

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);

      const lines = entries[0].lines as any[];
      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
      expect(totalDebit).toBe(3000);

      // Reversal of receivable: Dr AR / Cr Cash
      const arLine = lines.find((l: any) => l.accountId === 'acc-ar');
      const cashLine = lines.find((l: any) => l.accountId === 'acc-cash');
      expect(arLine.debit).toBe(3000);
      expect(arLine.credit).toBe(0);
      expect(cashLine.debit).toBe(0);
      expect(cashLine.credit).toBe(3000);
    });

    it('missing direction → uses receivable path (default)', async () => {
      await handler.emit({
        eventType: 'PAYMENT_REVERSAL',
        sourceDocumentId: 'pay-rev-003',
        sourceModule: 'sales',
        description: 'No direction',
        entryDate: new Date('2026-06-20'),
        data: {
          accountId: 'acc-cash',
          counterpartyAccountId: 'acc-ar',
          amount: 1000,
          counterpartyName: 'Test',
        },
      });

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const lines = entries[0].lines as any[];
      expect(lines.length).toBe(2);

      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      expect(totalDebit).toBe(1000);
    });
  });

  // ───────────────────────────────────────────────────────────
  // MISSING SETTINGS → no-op
  // ───────────────────────────────────────────────────────────

  describe('Missing settings', () => {
    it('no entries when accounting settings not configured', async () => {
      delete mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!['default'];

      await handler.emit({
        eventType: 'PURCHASE_RECEIPT',
        sourceDocumentId: 'gr-nosettings',
        sourceModule: 'procurement',
        description: 'No settings',
        entryDate: new Date('2026-06-15'),
        data: {
          grNumber: 'GR-NOSET', supplierName: 'Test',
          items: [{ productName: 'Item', quantity: 1, unitCost: 100, totalCost: 100 }],
        },
      });

      expect(getJournalEntries().length).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // DUPLICATE POSTING
  // ───────────────────────────────────────────────────────────

  // -- HR / Payroll: PAYROLL_RUN -------------------------------------------
  //
  // The employer-share line is the regression this suite now pins. The builder
  // used to debit it only when the benefits account was configured while ALWAYS
  // crediting it, so an employer share with no benefits account produced an entry
  // whose credits exceeded its debits by exactly that share.

  describe('HR payroll (PAYROLL_RUN)', () => {
    const payrollSettings = {
      defaultPayrollExpenseAccountId: 'acc-payroll-exp',
      defaultPayrollPayableAccountId: 'acc-payroll-payable',
      defaultPayrollBenefitsExpenseAccountId: 'acc-payroll-benefits',
    };

    const payrollEvent = (overrides: Record<string, unknown> = {}) => ({
      eventType: 'PAYROLL_RUN' as const,
      sourceDocumentId: 'run-001',
      sourceModule: 'hr' as const,
      description: 'Payroll PR-000001',
      entryDate: new Date('2026-06-30'),
      data: { runNumber: 'PR-000001', netPayable: 9000, employeeInsurance: 1000, employerInsurance: 900, ...overrides },
    });

    it('all three accounts configured -> balanced three-line entry', async () => {
      seedSettings(payrollSettings);
      await handler.emit(payrollEvent());

      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const lines = entries[0].lines as any[];
      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);

      // Dr 5300 gross 10000 / Dr 5200 employer 900 / Cr 2120 10900
      expect(totalDebit).toBeCloseTo(10900);
      expect(totalCredit).toBeCloseTo(totalDebit);
      expect(lines.find((l: any) => l.accountId === 'acc-payroll-exp').debit).toBe(10000);
      expect(lines.find((l: any) => l.accountId === 'acc-payroll-benefits').debit).toBe(900);
      expect(lines.find((l: any) => l.accountId === 'acc-payroll-payable').credit).toBe(10900);
    });

    it('benefits account missing -> still balanced, because only the debited share is credited', async () => {
      seedSettings({
        defaultPayrollExpenseAccountId: 'acc-payroll-exp',
        defaultPayrollPayableAccountId: 'acc-payroll-payable',
      });
      await handler.emit(payrollEvent());

      const lines = getJournalEntries()[0].lines as any[];
      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);

      // The exact shape that used to fail the balance validator: credit was
      // gross + employerInsurance while no employer debit existed.
      expect(lines.some((l: any) => l.accountId === 'acc-payroll-benefits')).toBe(false);
      expect(totalDebit).toBeCloseTo(totalCredit);
      expect(totalCredit).toBeCloseTo(10000);
    });

    it('no employer share -> two-line entry regardless of the benefits account', async () => {
      seedSettings({
        defaultPayrollExpenseAccountId: 'acc-payroll-exp',
        defaultPayrollPayableAccountId: 'acc-payroll-payable',
      });
      await handler.emit(payrollEvent({ employerInsurance: 0 }));

      const lines = getJournalEntries()[0].lines as any[];
      expect(lines.length).toBe(2);
      expect(lines.reduce((s: number, l: any) => s + l.debit, 0))
        .toBeCloseTo(lines.reduce((s: number, l: any) => s + l.credit, 0));
    });

    // ── Per-employee salary accounts ───────────────────────────────────────
    //
    // A factory charges direct labour to manufacturing and administration to
    // operations. The expense side is therefore split by account: one debit per
    // DISTINCT account the run's employees name. The invariant that makes the
    // split safe is that it re-PARTITIONS the gross and never changes it — the
    // debits must still sum to `netPayable + employeeInsurance`, which is what
    // the single-account version always posted.
    describe('split by per-employee salary account', () => {
      const splitEvent = (
        expenseByAccount: Array<{ accountId: string; amount: number }>,
        overrides: Record<string, unknown> = {},
      ) => payrollEvent({ expenseByAccount, ...overrides });

      it('emits one debit per distinct account, summing to the same gross', async () => {
        seedSettings(payrollSettings);
        // 3 manufacturing employees (6600) + 2 operational ones (4000) = 10600,
        // and the run's gross is netPayable 9000 + employeeInsurance 1600.
        await handler.emit(splitEvent([
          { accountId: 'acc-oh', amount: 6600 },
          { accountId: 'acc-payroll-exp', amount: 4000 },
        ], { employeeInsurance: 1600 }));

        const lines = getJournalEntries()[0].lines as any[];
        const debitFor = (id: string) => lines.filter((l) => l.accountId === id).reduce((s, l) => s + l.debit, 0);

        expect(debitFor('acc-oh')).toBeCloseTo(6600);
        expect(debitFor('acc-payroll-exp')).toBeCloseTo(4000);
        // Exactly one line per account — not one per employee.
        expect(lines.filter((l) => l.accountId === 'acc-oh')).toHaveLength(1);
        expect(lines.filter((l) => l.accountId === 'acc-payroll-exp')).toHaveLength(1);
        // The employer share is NOT split: it is one company's cost, and the
        // user-facing decision is per-employee payroll destination only.
        expect(lines.filter((l) => l.accountId === 'acc-payroll-benefits')).toHaveLength(1);
        expect(lines.reduce((s: number, l: any) => s + l.debit, 0))
          .toBeCloseTo(lines.reduce((s: number, l: any) => s + l.credit, 0));
      });

      it('posts no entry at all when the split does not add up to the gross', async () => {
        seedSettings(payrollSettings);
        // A split that silently disagrees with the run totals would write an
        // entry whose debits do not match its credit. Refusing is the point.
        await expect(handler.emit(splitEvent([
          { accountId: 'acc-oh', amount: 500 },
        ]))).rejects.toThrow('does not match');
        expect(getJournalEntries().length).toBe(0);
      });

      it('drops zero and malformed buckets instead of writing a 0-debit line', async () => {
        seedSettings(payrollSettings);
        await handler.emit(splitEvent([
          { accountId: 'acc-oh', amount: 0 },
          { accountId: '', amount: 500 },
          { accountId: 'acc-payroll-exp', amount: 10000 },
        ]));

        const lines = getJournalEntries()[0].lines as any[];
        const expenseLines = lines.filter((l) => l.accountId === 'acc-oh' || l.accountId === 'acc-payroll-exp');
        expect(expenseLines).toHaveLength(1);
        expect(expenseLines[0].accountId).toBe('acc-payroll-exp');
        expect(expenseLines[0].debit).toBeCloseTo(10000);
      });

      it('falls back to the company-wide account when no split is supplied', async () => {
        // Backward compatibility for any caller that has not adopted per-employee
        // accounts: the pre-change behaviour (one debit on the settings account)
        // is preserved rather than becoming a hard failure.
        seedSettings(payrollSettings);
        await handler.emit(payrollEvent());

        const lines = getJournalEntries()[0].lines as any[];
        expect(lines.find((l) => l.accountId === 'acc-payroll-exp').debit).toBeCloseTo(10000);
      });

      it('refuses when there is no split AND no company-wide account configured', async () => {
        // Fail loud, never "post it somewhere plausible".
        seedSettings({ defaultPayrollPayableAccountId: 'acc-payroll-payable' });
        await handler.emit(payrollEvent());
        expect(getJournalEntries().length).toBe(0);
      });
    });
  });

  describe('Duplicate posting prevention', () => {
    it('posting an already-posted entry rejects', async () => {
      const draft = await journalService.createDraft({
        entryDate: new Date('2026-06-15'),
        sourceModule: 'procurement',
        sourceDocumentId: 'dup-test',
        sourceDocumentType: 'test',
        description: 'Double post test',
        lines: [
          { accountId: 'acc-cash', accountCode: '1110', accountName: 'النقدية', debit: 100, credit: 0 },
          { accountId: 'acc-ap', accountCode: '2110', accountName: 'حسابات الدفع', debit: 0, credit: 100 },
        ],
      });

      await journalService.postEntry(draft.id);
      await expect(journalService.postEntry(draft.id)).rejects.toThrow('Only draft entries can be posted');
    });
  });
});
