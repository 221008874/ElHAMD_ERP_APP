/**
 * Accounting fail-loud integration tests.
 *
 * A financially relevant business transaction must never succeed while its
 * required accounting journal was not posted. These tests drive the REAL
 * AccountingEventHandler through the REAL ProcurementService/SalesService
 * (over a mocked Firestore) so the null contract is exercised end-to-end:
 *
 *   - emit() returns null  -> the business transaction fails (rolls back).
 *   - emit() posts         -> both the business state and the journal succeed.
 *
 * Covered matrix:
 *   1. auto-posting disabled     -> transaction fails, no partial mutation.
 *   2. required account missing  -> transaction fails, no partial mutation.
 *   3. successful configuration  -> business transaction + journal both succeed.
 *   4. failed accounting         -> no partial business mutation remains.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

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
    'procurement:write', 'sales:write',
  ] as any,
}));

// ─────────────────────────────────────────────────────────────
// Firebase mock (supports runTransaction/writeBatch/queries)
// ─────────────────────────────────────────────────────────────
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

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

let jeCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(() => `JE-${String(++jeCounter).padStart(4, '0')}`),
  },
}));

// ─────────────────────────────────────────────────────────────
// Seed helpers
// ─────────────────────────────────────────────────────────────
function seedAccount(id: string, code: string, name: string) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][id] = {
    id, code, name, accountType: 'asset', level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedSettings(overrides: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]) mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    fiscalYearStartMonth: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    defaultInventoryAccountId: 'acc-inv',
    defaultPayablesAccountId: 'acc-ap',
    defaultReceivablesAccountId: 'acc-ar',
    defaultRevenueAccountId: 'acc-rev',
    defaultCostOfGoodsSoldAccountId: 'acc-cogs',
    defaultCashAccountId: 'acc-cash',
    ...overrides,
  };
}

function seedChart() {
  seedAccount('acc-inv', '1141', 'Inventory');
  seedAccount('acc-ap', '2110', 'Accounts Payable');
  seedAccount('acc-ar', '1130', 'Accounts Receivable');
  seedAccount('acc-rev', '4100', 'Revenue');
  seedAccount('acc-cogs', '5100', 'COGS');
  seedAccount('acc-cash', '1110', 'Cash');
}

function seedFiscalPeriod() {
  const start = new Date('2026-01-01');
  const end = new Date('2026-12-31');
  if (!mockStore.data[COLLECTIONS.FISCAL_PERIODS]) mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {};
  mockStore.data[COLLECTIONS.FISCAL_PERIODS]['fp-1'] = {
    id: 'fp-1', periodNumber: 'FP-001', name: 'FY 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'yearly', status: 'open',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedDepreciationAccounts() {
  seedAccount('acc-dep-exp', '5800', 'Depreciation Expense');
  seedAccount('acc-dep-accum', '1292', 'Accumulated Depreciation');
  seedSettings({
    defaultDepreciationExpenseAccountId: 'acc-dep-exp',
    defaultAccumulatedDepreciationAccountId: 'acc-dep-accum',
  });
}

function seedDepreciationAsset(accumulatedDepreciation = 0) {
  if (!mockStore.data[COLLECTIONS.ASSETS]) mockStore.data[COLLECTIONS.ASSETS] = {};
  mockStore.data[COLLECTIONS.ASSETS]['asset-dep-1'] = {
    id: 'asset-dep-1', assetTag: 'AST-DEP-1', name: 'CNC Machine', category: 'equipment',
    status: 'active', criticality: 2, operatingHours: 0, purchaseCost: 1200,
    currentValue: 1200 - accumulatedDepreciation, accumulatedDepreciation,
    usefulLifeYears: 5, linkedAccountId: 'acc-fixed', createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedDepreciationRun(id: string, period: string, accumulatedBefore: number, accumulatedAfter: number) {
  if (!mockStore.data[COLLECTIONS.DEPRECIATION_RUNS]) mockStore.data[COLLECTIONS.DEPRECIATION_RUNS] = {};
  const runDate = new Date('2026-06-30T00:00:00Z');
  const amount = accumulatedAfter - accumulatedBefore;
  mockStore.data[COLLECTIONS.DEPRECIATION_RUNS][id] = {
    id, runNumber: `DR-${id}`, runDate: { toDate: () => runDate, valueOf: () => runDate.getTime() },
    period, status: 'draft', totalAmount: amount,
    lines: [{
      assetId: 'asset-dep-1', assetTag: 'AST-DEP-1', assetName: 'CNC Machine', cost: 1200,
      salvageValue: 0, usefulLifeYears: 5, accumulatedBefore, depreciationAmount: amount,
      accumulatedAfter, bookValueAfter: 1200 - accumulatedAfter, fullyDepreciated: false,
    }],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function getJournalEntries(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  return col ? Object.values(col) : [];
}

function getAccountBalances(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.ACCOUNT_BALANCES];
  return col ? Object.values(col) : [];
}

function postedEntries() {
  return getJournalEntries().filter((e) => e.status === 'posted');
}

function seedPurchaseFlow() {
  if (!mockStore.data[COLLECTIONS.SUPPLIERS]) mockStore.data[COLLECTIONS.SUPPLIERS] = {};
  mockStore.data[COLLECTIONS.SUPPLIERS]['supplier-1'] = {
    id: 'supplier-1', name: 'Test Supplier', code: 'SUP-001', status: 'active',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  if (!mockStore.data[COLLECTIONS.PURCHASE_ORDERS]) mockStore.data[COLLECTIONS.PURCHASE_ORDERS] = {};
  mockStore.data[COLLECTIONS.PURCHASE_ORDERS]['po-1'] = {
    id: 'po-1', poNumber: 'PO-001', supplierId: 'supplier-1', status: 'sent',
    items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unitPrice: 5, totalPrice: 50 }],
    subtotal: 50, tax: 0, total: 50,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  if (!mockStore.data[COLLECTIONS.GOODS_RECEIPTS]) mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {};
  mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'] = {
    id: 'gr-1', grNumber: 'GR-001', purchaseOrderId: 'po-1', status: 'draft',
    warehouseId: 'wh-1', receivedBy: 'user-1',
    items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unitPrice: 5, totalPrice: 50 }],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedStock(payload: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.STOCK_LEVELS]) mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
  mockStore.data[COLLECTIONS.STOCK_LEVELS]['sl-prod-1'] = {
    id: 'sl-prod-1', productId: 'prod-1', warehouseId: 'wh-1',
    quantity: 100, availableQuantity: 100, reservedQuantity: 0,
    productName: 'Widget', productCode: 'PC-1',
    ...payload,
  };
}

function seedSalesFlow() {
  if (!mockStore.data[COLLECTIONS.CUSTOMERS]) mockStore.data[COLLECTIONS.CUSTOMERS] = {};
  mockStore.data[COLLECTIONS.CUSTOMERS]['cust-1'] = {
    id: 'cust-1', name: 'Test Customer', code: 'CUST-001', status: 'active',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  if (!mockStore.data[COLLECTIONS.PRODUCTS]) mockStore.data[COLLECTIONS.PRODUCTS] = {};
  mockStore.data[COLLECTIONS.PRODUCTS]['prod-1'] = {
    id: 'prod-1', name: 'Widget', code: 'PC-1', costPrice: 30,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  if (!mockStore.data[COLLECTIONS.DELIVERIES]) mockStore.data[COLLECTIONS.DELIVERIES] = {};
  mockStore.data[COLLECTIONS.DELIVERIES]['del-1'] = {
    id: 'del-1', deliveryNumber: 'DLV-001', status: 'pending',
    customerId: 'cust-1', warehouseId: 'wh-1', salesOrderId: null,
    items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500, totalCost: 150 }],
    deliveredBy: 'user-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

// ─────────────────────────────────────────────────────────────
// Services (REAL handler + REAL services)
// ─────────────────────────────────────────────────────────────
const { accountingEventHandler } = await import('../AccountingEventHandler');
const { ProcurementService } = await import('../ProcurementService');
const { SalesService } = await import('../SalesService');
const { DepreciationService } = await import('../DepreciationService');
const { accountBalanceService } = await import('../AccountBalanceService');

describe('Accounting fail-loud — business transaction requires successful journal post', () => {
  let procurement: ProcurementService;
  let sales: SalesService;
  let depreciation: ReturnType<typeof DepreciationService.getInstance>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    jeCounter = 0;
    vi.clearAllMocks();
    procurement = new ProcurementService();
    sales = new SalesService();
    depreciation = DepreciationService.getInstance();
  });

  describe('Purchase Receipt (ProcurementService.postGoodsReceipt)', () => {
    it('1. auto-posting disabled -> transaction fails, no partial mutation', async () => {
      seedPurchaseFlow();
      seedStock();
      seedSettings({ autoPostEnabled: false });
      seedChart();
      seedFiscalPeriod();

      await expect(procurement.postGoodsReceipt('gr-1')).rejects.toThrow(
        'Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.',
      );

      // No partial business mutation: GR still draft, PO still sent, no stock, no journal.
      const grNow = mockStore.data[COLLECTIONS.GOODS_RECEIPTS]!['gr-1'];
      expect(grNow.status).toBe('draft');
      const poNow = mockStore.data[COLLECTIONS.PURCHASE_ORDERS]!['po-1'];
      expect(poNow.status).toBe('sent');
      const stock = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-prod-1'];
      expect(stock.quantity).toBe(100);
      expect(postedEntries().length).toBe(0);
    });

    it('2. required account missing -> transaction fails, no partial mutation', async () => {
      seedPurchaseFlow();
      seedStock();
      seedFiscalPeriod();
      // autoPost on but defaultInventoryAccountId / defaultPayablesAccountId unset
      // (and no mapping for the accounts) -> handler returns null.
      seedSettings({ defaultInventoryAccountId: undefined, defaultPayablesAccountId: undefined });
      seedChart();

      await expect(procurement.postGoodsReceipt('gr-1')).rejects.toThrow(
        'Failed to post the accounting journal entry for this goods receipt.',
      );

      const grNow = mockStore.data[COLLECTIONS.GOODS_RECEIPTS]!['gr-1'];
      expect(grNow.status).toBe('draft');
      const poNow = mockStore.data[COLLECTIONS.PURCHASE_ORDERS]!['po-1'];
      expect(poNow.status).toBe('sent');
      const stock = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-prod-1'];
      expect(stock.quantity).toBe(100);
      expect(postedEntries().length).toBe(0);
    });

    it('3. successful configuration -> business transaction AND journal both succeed', async () => {
      seedPurchaseFlow();
      seedStock();
      seedSettings(); // autoPost on + all accounts mapped
      seedChart();
      seedFiscalPeriod();

      await procurement.postGoodsReceipt('gr-1');

      const grNow = mockStore.data[COLLECTIONS.GOODS_RECEIPTS]!['gr-1'];
      expect(grNow.status).toBe('posted');
      const poNow = mockStore.data[COLLECTIONS.PURCHASE_ORDERS]!['po-1'];
      expect(poNow.status).toBe('completed');
      const stock = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-prod-1'];
      expect(stock.quantity).toBe(110);

      // Journal posted: Dr Inventory 50 / Cr AP 50 (single balanced entry)
      const entries = postedEntries();
      expect(entries.length).toBe(1);
      const je = entries[0];
      expect(je.sourceModule).toBe('procurement');
      expect(je.sourceDocumentId).toBe('gr-1');
      expect(je.sourceDocumentType).toBe('purchase_receipt');
      const lines = je.lines as any[];
      const invLine = lines.find((l: any) => l.accountId === 'acc-inv');
      const apLine = lines.find((l: any) => l.accountId === 'acc-ap');
      expect(invLine.debit).toBe(50);
      expect(apLine.credit).toBe(50);
      expect(getAccountBalances().length).toBeGreaterThan(0);
    });

    it('4. failed accounting leaves NO partial business mutation', async () => {
      seedPurchaseFlow();
      seedStock();
      seedFiscalPeriod();
      seedSettings({ autoPostEnabled: false });
      seedChart();

      await expect(procurement.postGoodsReceipt('gr-1')).rejects.toThrow();

      // Stock movement must not exist and no audit "POSTED" recorded.
      const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {});
      expect(movements).toHaveLength(0);
      const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
      expect(audits.some((a) => a.action === 'GOODS_RECEIPT_POSTED')).toBe(false);
    });
  });

  describe('Sales Delivery (SalesService.completeDelivery)', () => {
    it('1. auto-posting disabled -> transaction fails, no partial mutation', async () => {
      seedSalesFlow();
      seedStock();
      seedSettings({ autoPostEnabled: false });
      seedChart();
      seedFiscalPeriod();

      await expect(sales.completeDelivery('del-1')).rejects.toThrow(
        'Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.',
      );

      const delNow = mockStore.data[COLLECTIONS.DELIVERIES]!['del-1'];
      expect(delNow.status).toBe('pending');
      const stock = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-prod-1'];
      expect(stock.quantity).toBe(100);
      expect(postedEntries().length).toBe(0);
    });

    it('2. required account missing -> transaction fails, no partial mutation', async () => {
      seedSalesFlow();
      seedStock();
      seedFiscalPeriod();
      seedSettings({ defaultReceivablesAccountId: undefined });
      seedChart();

      await expect(sales.completeDelivery('del-1')).rejects.toThrow(
        'Failed to post the accounting journal entry for this delivery.',
      );

      const delNow = mockStore.data[COLLECTIONS.DELIVERIES]!['del-1'];
      expect(delNow.status).toBe('pending');
      const stock = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-prod-1'];
      expect(stock.quantity).toBe(100);
      expect(postedEntries().length).toBe(0);
    });

    it('3. successful configuration -> business transaction AND journal both succeed', async () => {
      seedSalesFlow();
      seedStock();
      seedSettings();
      seedChart();
      seedFiscalPeriod();

      await sales.completeDelivery('del-1');

      const delNow = mockStore.data[COLLECTIONS.DELIVERIES]!['del-1'];
      expect(delNow.status).toBe('completed');
      const stock = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-prod-1'];
      expect(stock.quantity).toBe(95);

      // Journal posted: Dr AR 500 / Cr Rev 500 + Dr COGS 150 / Cr Inv 150
      const entries = postedEntries();
      expect(entries.length).toBe(1);
      const je = entries[0];
      expect(je.sourceModule).toBe('sales');
      expect(je.sourceDocumentId).toBe('del-1');
      expect(je.sourceDocumentType).toBe('sales_delivery');
      const lines = je.lines as any[];
      const arLine = lines.find((l: any) => l.accountId === 'acc-ar');
      const revLine = lines.find((l: any) => l.accountId === 'acc-rev');
      const cogsLine = lines.find((l: any) => l.accountId === 'acc-cogs');
      const invLine = lines.find((l: any) => l.accountId === 'acc-inv');
      expect(arLine.debit).toBe(500);
      expect(revLine.credit).toBe(500);
      expect(cogsLine.debit).toBe(150);
      expect(invLine.credit).toBe(150);
      expect(getAccountBalances().length).toBeGreaterThan(0);

      // The deployed `journal_entries` create rule admits a posted entry only
      // when it carries the posting actor and instant
      // (validPostedJournalEntryFields: periodId + postedBy == auth.uid +
      // postedAt is timestamp). completeDelivery writes the entry inline, so it
      // must stamp them itself or the atomic commit is rejected with a bare 403.
      expect(je.status).toBe('posted');
      expect(je.postedBy).toBe('user-1');
      expect((je as any).postedAt).toBeDefined();
      const postedAtMillis = (je as any).postedAt instanceof Date
        ? ((je as any).postedAt as Date).getTime()
        : ((je as any).postedAt.toDate() as Date).getTime();
      expect(Number.isFinite(postedAtMillis)).toBe(true);
    });
  });

  describe('Asset depreciation lifecycle', () => {
    it('fails loudly and preserves the run, asset, journal, and balances when auto-posting is disabled', async () => {
      seedFiscalPeriod();
      seedDepreciationAccounts();
      seedDepreciationAsset();
      seedDepreciationRun('run-auto-off', '2026-06', 0, 100);
      mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!['default']!.autoPostEnabled = false;

      await expect(depreciation.postRun('run-auto-off')).rejects.toThrow(
        'Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.',
      );

      expect(mockStore.data[COLLECTIONS.DEPRECIATION_RUNS]!['run-auto-off']!.status).toBe('draft');
      expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-dep-1']!.accumulatedDepreciation).toBe(0);
      expect(getJournalEntries()).toHaveLength(0);
      expect(getAccountBalances()).toHaveLength(0);
    });

    it('rejects a second posted run for the same depreciation period', async () => {
      seedFiscalPeriod();
      seedDepreciationAccounts();
      seedDepreciationAsset();
      seedDepreciationRun('run-period-1', '2026-06', 0, 100);
      await depreciation.postRun('run-period-1');
      seedDepreciationRun('run-period-2', '2026-06', 100, 200);

      await expect(depreciation.postRun('run-period-2')).rejects.toThrow(
        'Depreciation for period 2026-06 has already been posted',
      );

      expect(mockStore.data[COLLECTIONS.DEPRECIATION_RUNS]!['run-period-2']!.status).toBe('draft');
      expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-dep-1']!.accumulatedDepreciation).toBe(100);
      expect(postedEntries()).toHaveLength(1);
    });

    it.each(['posted', 'reversed'] as const)('rejects an existing %s depreciation journal entry', async (status) => {
      seedFiscalPeriod();
      seedDepreciationAccounts();
      seedDepreciationAsset();
      seedDepreciationRun('run-journal-guard', '2026-06', 0, 100);
      if (!mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]) mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {};
      mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['legacy-dep-entry'] = {
        id: 'legacy-dep-entry', entryNumber: 'JE-LEGACY', entryDate: mockTimestamp, status,
        sourceModule: 'assets', sourceDocumentId: 'run-journal-guard', sourceDocumentType: 'depreciation',
        description: 'Legacy depreciation', currency: 'SAR', lines: [], totalDebit: 0, totalCredit: 0,
      };

      await expect(depreciation.postRun('run-journal-guard')).rejects.toThrow(
        status === 'posted' ? 'already has a posted journal entry' : 'journal entry is already reversed',
      );
      expect(mockStore.data[COLLECTIONS.DEPRECIATION_RUNS]!['run-journal-guard']!.status).toBe('draft');
      expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-dep-1']!.accumulatedDepreciation).toBe(0);
    });

    it('reverses an earlier run without overwriting later accumulated depreciation', async () => {
      seedFiscalPeriod();
      seedDepreciationAccounts();
      seedDepreciationAsset();
      seedDepreciationRun('run-earlier', '2026-06', 0, 100);
      await depreciation.postRun('run-earlier');
      seedDepreciationRun('run-later', '2026-07', 100, 200);
      await depreciation.postRun('run-later');

      await depreciation.reverseRun('run-earlier');

      expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-dep-1']!.accumulatedDepreciation).toBe(100);
      expect(mockStore.data[COLLECTIONS.DEPRECIATION_RUNS]!['run-earlier']!.status).toBe('reversed');
      expect(mockStore.data[COLLECTIONS.DEPRECIATION_RUNS]!['run-later']!.status).toBe('posted');
      const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!);
      expect(entries.some((entry) => (entry as any).sourceDocumentId === 'run-later' && (entry as any).status === 'posted')).toBe(true);
      expect(entries.some((entry) => (entry as any).reversesEntryId === 'mock-1')).toBe(true);
    });

    it('rolls back the entire posting when balance persistence fails', async () => {
      seedFiscalPeriod();
      seedDepreciationAccounts();
      seedDepreciationAsset();
      seedDepreciationRun('run-rollback', '2026-06', 0, 100);
      const balanceSpy = vi.spyOn(accountBalanceService, 'upsertBalances').mockRejectedValueOnce(new Error('balance write failed'));

      await expect(depreciation.postRun('run-rollback')).rejects.toThrow('balance write failed');

      expect(mockStore.data[COLLECTIONS.DEPRECIATION_RUNS]!['run-rollback']!.status).toBe('draft');
      expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-dep-1']!.accumulatedDepreciation).toBe(0);
      expect(getJournalEntries()).toHaveLength(0);
      expect(getAccountBalances()).toHaveLength(0);
      balanceSpy.mockRestore();
    });
  });
});
