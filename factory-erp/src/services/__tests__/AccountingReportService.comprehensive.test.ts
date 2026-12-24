/**
 * Comprehensive AccountingReportService unit tests.
 *
 * Covers Trial Balance, Balance Sheet, Income Statement, Cash Flow,
 * AR/AP Aging, debit/credit sign handling, opening balances, closing
 * periods, zero-balance accounts, non-standard account codes, and
 * date/period boundaries.
 *
 * Test principle: assert FINANCIAL INVARIANTS (debits == credits,
 * assets == liabilities + equity, posted-only effects, total
 * reconciliation, code-prefix independence), not implementation details.
 *
 * Deterministic fixtures only. No production behavior is modified.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import type { Account, AccountType } from '../../types/firebase/accounts';
import type { ArAgingBucket } from '../../types/firebase/customer_invoices';

// ─────────────────────────────────────────────────────────────
// Shared mock store + Firebase mock
// ─────────────────────────────────────────────────────────────
const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function tsVal(v: unknown): number {
    if (v && typeof v === 'object' && 'toDate' in (v as any)) return (v as any).toDate().getTime();
    return (v as number) ?? 0;
  }
  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==' || c.op === 'in') {
        if (c.op === 'in') { if (!(c.value as unknown[]).includes(docVal[c.field])) return false; }
        else if (docVal[c.field] !== c.value) return false;
      } else if (c.op === '<=') {
        if (tsVal(docVal[c.field]) > tsVal(c.value)) return false;
      } else if (c.op === '>=') {
        if (tsVal(docVal[c.field]) < tsVal(c.value)) return false;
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
      function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
      if (third !== undefined) return { col: third, id: genId() };
      const f = first as { collectionName?: string; id: string };
      return { col: f.collectionName ?? f.id, id: second ?? genId() };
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
        docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } })),
        size: entries.length,
      };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    addDoc: vi.fn(async () => ({ id: 'm', col: '' })),
    updateDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => ({
      col: colRef.id,
      collectionName: colRef.id,
      constraints: constraints.map((c) => ({ field: (c as any).field, op: (c as any).op, value: (c as any).value })),
    })),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
    },
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requirePermission: vi.fn().mockResolvedValue({ userId: 'u1', roleId: 'admin', permissions: [] }) },
}));

vi.mock('../JournalService', () => ({
  journalService: {
    getPostedEntriesByDateRange: vi.fn(async (from: Date, to: Date, params: { cursor?: unknown; pageSize?: number } = {}) => {
      const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {})
        .filter((e: any) => e.status === 'posted')
        .filter((e: any) => {
          const entryDate = e.entryDate?.toDate?.() || e.entryDate;
          if (!entryDate) return false;
          return entryDate >= from && entryDate <= to;
        })
        .sort((a: any, b: any) => {
          const ad = a.entryDate?.toDate?.()?.getTime() || 0;
          const bd = b.entryDate?.toDate?.()?.getTime() || 0;
          return ad - bd;
        });
      return {
        data: entries,
        hasMore: false,
        nextCursor: undefined,
      };
    }),
    getPostedEntriesByDateRangeSimple: vi.fn(async (from: Date, to: Date) => {
      const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {})
        .filter((e: any) => e.status === 'posted')
        .filter((e: any) => {
          const entryDate = e.entryDate?.toDate?.() || e.entryDate;
          if (!entryDate) return false;
          return entryDate >= from && entryDate <= to;
        })
        .sort((a: any, b: any) => {
          const ad = a.entryDate?.toDate?.()?.getTime() || 0;
          const bd = b.entryDate?.toDate?.()?.getTime() || 0;
          return ad - bd;
        });
      return entries;
    }),
    getAllPostedEntriesByDateRange: vi.fn(async (from: Date, to: Date) => {
      return Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {})
        .filter((e: any) => e.status === 'posted')
        .filter((e: any) => {
          const entryDate = e.entryDate?.toDate?.() || e.entryDate;
          if (!entryDate) return false;
          return entryDate >= from && entryDate <= to;
        })
        .sort((a: any, b: any) => {
          const ad = a.entryDate?.toDate?.()?.getTime() || 0;
          const bd = b.entryDate?.toDate?.()?.getTime() || 0;
          return ad - bd;
        });
    }),
    getAllPostedEntries: vi.fn(async () => {
      return Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {})
        .filter((e: any) => e.status === 'posted')
        .sort((a: any, b: any) => {
          const ad = a.entryDate?.toDate?.()?.getTime() || 0;
          const bd = b.entryDate?.toDate?.()?.getTime() || 0;
          return bd - ad;
        });
    }),
    getPostedEntries: vi.fn(async (params: { cursor?: unknown; pageSize?: number } = {}) => {
      const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {})
        .filter((e: any) => e.status === 'posted')
        .sort((a: any, b: any) => {
          const ad = a.entryDate?.toDate?.()?.getTime() || 0;
          const bd = b.entryDate?.toDate?.()?.getTime() || 0;
          return bd - ad;
        });
      return entries;
    }),
    getPostedEntriesSimple: vi.fn(async (params: { cursor?: unknown; pageSize?: number } = {}) => {
      const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {})
        .filter((e: any) => e.status === 'posted')
        .sort((a: any, b: any) => {
          const ad = a.entryDate?.toDate?.()?.getTime() || 0;
          const bd = b.entryDate?.toDate?.()?.getTime() || 0;
          return bd - ad;
        });
      return entries;
    }),
  },
}));

// ─────────────────────────────────────────────────────────────
// Fixture helpers
// ─────────────────────────────────────────────────────────────
function seedAccount(acc: Partial<Account> & { id: string; code: string; accountType: AccountType }) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][acc.id] = {
    id: acc.id, code: acc.code, name: acc.name ?? acc.code,
    accountType: acc.accountType, level: acc.level ?? 3,
    isGroup: acc.isGroup ?? false, isActive: acc.isActive ?? true, allowPosting: acc.allowPosting ?? true,
    deletedAt: acc.deletedAt ?? null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...(acc.category !== undefined ? { category: acc.category } : {}),
    ...(acc.cashFlowCategory !== undefined ? { cashFlowCategory: acc.cashFlowCategory } : {}),
    ...(acc.isInventory !== undefined ? { isInventory: acc.isInventory } : {}),
  };
}

let jeCounter = 0;
type Line = { accountId: string; accountCode: string; accountName: string; debit: number; credit: number };

/** Seed a journal entry into the store (used by real-query / JournalService-level tests). */
function seedEntry(lines: Line[], opts: { date?: string; status?: string; id?: string; balanced?: boolean } = {}) {
  if (!mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]) mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {};
  const id = opts.id ?? `je-${++jeCounter}`;
  const entryDate = new Date(opts.date ?? '2026-06-15');
  const totalDebit = lines.reduce((s, l) => s + l.debit, 0);
  const totalCredit = lines.reduce((s, l) => s + l.credit, 0);
  mockStore.data[COLLECTIONS.JOURNAL_ENTRIES][id] = {
    id,
    entryNumber: `JE-${id.split('-')[1] ?? jeCounter}`,
    entryDate: { toDate: () => entryDate, valueOf: () => entryDate.getTime() },
    status: opts.status ?? 'posted',
    sourceModule: 'general',
    sourceDocumentId: `src-${id}`,
    sourceDocumentType: opts.balanced === false ? 'opening' : 'manual',
    description: `entry ${id}`,
    currency: 'SAR',
    lines: lines.map((l, idx) => ({ id: `line-${idx + 1}`, ...l })),
    totalDebit, totalCredit,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

/** Seed a customer invoice (used by AR aging detail / reconcile tests). */
function seedCustomerInvoice(acc: {
  id: string;
  customerId: string;
  customerName: string;
  dueDate: string;
  total: number;
  balance: number;
  status: 'posted' | 'partially_paid' | 'paid' | 'cancelled' | 'draft';
  invoiceDate?: string;
  currency?: string;
}) {
  if (!mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]) mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {};
  const invDate = new Date(acc.invoiceDate ?? acc.dueDate);
  mockStore.data[COLLECTIONS.CUSTOMER_INVOICES][acc.id] = {
    id: acc.id,
    invoiceNumber: `CI-${acc.id}`,
    customerId: acc.customerId,
    customerName: acc.customerName,
    invoiceDate: { toDate: () => invDate, valueOf: () => invDate.getTime() },
    dueDate: { toDate: () => new Date(acc.dueDate), valueOf: () => new Date(acc.dueDate).getTime() },
    currency: acc.currency ?? 'SAR',
    subtotal: acc.total, taxTotal: 0, discountTotal: 0, total: acc.total,
    paidAmount: Math.max(0, acc.total - acc.balance),
    balance: acc.balance,
    status: acc.status,
    lines: [],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
/** Seed a supplier invoice (used by AP aging / ledger tests). */
function seedSupplierInvoice(acc: {
  id: string;
  supplierId: string;
  supplierName: string;
  dueDate: string;
  total: number;
  balance: number;
  status: 'posted' | 'partially_paid' | 'paid' | 'cancelled' | 'draft';
  invoiceDate?: string;
}) {
  if (!mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]) mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {};
  const invDate = new Date(acc.invoiceDate ?? acc.dueDate);
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES][acc.id] = {
    id: acc.id,
    invoiceNumber: `SI-${acc.id}`,
    supplierInvoiceNumber: `SIN-${acc.id}`,
    supplierId: acc.supplierId,
    supplierName: acc.supplierName,
    invoiceDate: { toDate: () => invDate, valueOf: () => invDate.getTime() },
    dueDate: { toDate: () => new Date(acc.dueDate), valueOf: () => new Date(acc.dueDate).getTime() },
    currency: 'SAR',
    subtotal: acc.total, taxTotal: 0, total: acc.total,
    paidAmount: Math.max(0, acc.total - acc.balance),
    balance: acc.balance,
    status: acc.status,
    goodsReceiptIds: [],
    lines: [],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

// ─────────────────────────────────────────────────────────────
// Standard chart (metadata classified; codes do NOT follow prefixes)
// ─────────────────────────────────────────────────────────────
function seedStandardChart() {
  seedAccount({ id: 'a-cash', code: 'CA-1', name: 'Cash', accountType: 'asset', category: 'current_asset' });
  seedAccount({ id: 'a-ar', code: 'RECV', name: 'Receivables', accountType: 'asset', category: 'current_asset', cashFlowCategory: 'operating' });
  seedAccount({ id: 'a-inv', code: 'INVX', name: 'Inventory', accountType: 'asset', category: 'current_asset', isInventory: true });
  seedAccount({ id: 'a-fixed', code: 'FIX-A', name: 'Fixed Assets', accountType: 'asset', category: 'non_current_asset', cashFlowCategory: 'investing' });
  seedAccount({ id: 'a-dep', code: 'ADEP', name: 'Accum Depreciation', accountType: 'asset', category: 'accum_depreciation' });
  seedAccount({ id: 'l-ap', code: 'PAY', name: 'Payables', accountType: 'liability', category: 'current_liability' });
  seedAccount({ id: 'l-loan', code: 'LOAN9', name: 'Long-Term Loan', accountType: 'liability', category: 'non_current_liability', cashFlowCategory: 'financing' });
  seedAccount({ id: 'e-cap', code: 'CAP1', name: 'Capital', accountType: 'equity', category: 'equity', cashFlowCategory: 'financing' });
  seedAccount({ id: 'r-sales', code: 'REV1', name: 'Sales', accountType: 'revenue', category: 'revenue', cashFlowCategory: 'operating' });
  seedAccount({ id: 'x-cogs', code: 'COGS', name: 'COGS', accountType: 'expense', category: 'cogs', cashFlowCategory: 'operating' });
  seedAccount({ id: 'x-opex', code: 'OPX', name: 'Operating Expense', accountType: 'expense', category: 'operating_expense', cashFlowCategory: 'operating' });
  seedAccount({ id: 'x-otherinc', code: 'OI9', name: 'Other Income', accountType: 'expense', category: 'other_income' });
  seedAccount({ id: 'x-otherexp', code: 'OE9', name: 'Other Expense', accountType: 'expense', category: 'other_expense' });
}

// ─────────────────────────────────────────────────────────────
// Imports (after mocks)
// ─────────────────────────────────────────────────────────────
const { accountingReportService } = await import('../AccountingReportService');
const { accountingService } = await import('../AccountingService');
const { journalService } = await import('../JournalService');
const { customerInvoiceService } = await import('../CustomerInvoiceService');
const { invoiceService } = await import('../InvoiceService');

const D = (s: string) => new Date(s);

describe('AccountingReportService — comprehensive invariants', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    jeCounter = 0;
    vi.clearAllMocks();
    seedStandardChart();
  });

  // Ledger reports read from the real posted-entries query path.
  // Each test seeds posted / draft / reversed entries directly in the store.

  // ─────────────────────────────────────────────────────────
  // 1. Trial Balance
  // ─────────────────────────────────────────────────────────
  describe('Trial Balance', () => {
    it('total debits == total credits and balances resolve to a side', async () => {
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1000, credit: 0 },
        { accountId: 'l-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 400 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 600 },
      ]);

      const { rows, totalDebit, totalCredit } = await accountingReportService.getTrialBalance(D('2026-01-01'), D('2026-12-31'));

      expect(totalDebit).toBeCloseTo(totalCredit, 6);
      expect(totalDebit).toBe(1000);
      expect(totalCredit).toBe(1000);

      const cash = rows.find((r) => r.accountCode === 'CA-1');
      expect(cash!.balance).toBe(1000);
      expect(cash!.balanceSide).toBe('debit');
      const ap = rows.find((r) => r.accountCode === 'PAY');
      expect(ap!.balance).toBe(400); // abs
      expect(ap!.balanceSide).toBe('credit');
    });

    it('excludes zero-balance accounts', async () => {
      // Entry balanced across two accounts only; accounts with no movement excluded.
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 200, credit: 0 },
        { accountId: 'l-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 200 },
      ]);
      // a-* fixed/inventory/ar have no postings -> must not appear
      const { rows } = await accountingReportService.getTrialBalance(D('2026-01-01'), D('2026-12-31'));
      const codes = rows.map((r) => r.accountCode);
      expect(codes).toContain('CA-1');
      expect(codes).toContain('PAY');
      expect(codes).not.toContain('INVX');
      expect(codes).not.toContain('FIX-A');
      expect(codes).not.toContain('REV1');
    });
  });

  describe('Archived account history', () => {
    it('keeps archived account metadata in ledger, trial balance, statements, cash flow, and inventory', async () => {
      seedAccount({ id: 'a-cash', code: 'CA-1', name: 'Cash', accountType: 'asset', category: 'current_asset', deletedAt: mockTimestamp });
      seedAccount({ id: 'a-inv', code: 'INVX', name: 'Inventory', accountType: 'asset', category: 'current_asset', isInventory: true, deletedAt: mockTimestamp });
      seedAccount({ id: 'a-ar', code: 'RECV', name: 'Receivables', accountType: 'asset', category: 'current_asset', cashFlowCategory: 'operating', deletedAt: mockTimestamp });
      seedAccount({ id: 'a-fixed', code: 'FIX-A', name: 'Fixed Assets', accountType: 'asset', category: 'non_current_asset', cashFlowCategory: 'investing', deletedAt: mockTimestamp });
      seedAccount({ id: 'l-ap', code: 'PAY', name: 'Payables', accountType: 'liability', category: 'current_liability', deletedAt: mockTimestamp });
      seedAccount({ id: 'e-cap', code: 'CAP1', name: 'Capital', accountType: 'equity', category: 'equity', cashFlowCategory: 'financing', deletedAt: mockTimestamp });
      seedAccount({ id: 'r-sales', code: 'REV1', name: 'Sales', accountType: 'revenue', category: 'revenue', cashFlowCategory: 'operating', deletedAt: mockTimestamp });
      seedAccount({ id: 'x-cogs', code: 'COGS', name: 'COGS', accountType: 'expense', category: 'cogs', cashFlowCategory: 'operating', deletedAt: mockTimestamp });
      seedAccount({ id: 'x-opex', code: 'OPX', name: 'Operating Expense', accountType: 'expense', category: 'operating_expense', cashFlowCategory: 'operating', deletedAt: mockTimestamp });
      seedAccount({ id: 'x-otherinc', code: 'OI9', name: 'Other Income', accountType: 'expense', category: 'other_income', deletedAt: mockTimestamp });
      seedAccount({ id: 'x-otherexp', code: 'OE9', name: 'Other Expense', accountType: 'expense', category: 'other_expense', deletedAt: mockTimestamp });
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1000, credit: 0 },
        { accountId: 'a-inv', accountCode: 'INVX', accountName: 'Inventory', debit: 100, credit: 0 },
        { accountId: 'a-ar', accountCode: 'RECV', accountName: 'Receivables', debit: 0, credit: 50 },
        { accountId: 'a-fixed', accountCode: 'FIX-A', accountName: 'Fixed Assets', debit: 400, credit: 0 },
        { accountId: 'l-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 100 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 500 },
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 500 },
        { accountId: 'x-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 100, credit: 0 },
        { accountId: 'x-opex', accountCode: 'OPX', accountName: 'Operating Expense', debit: 50, credit: 0 },
        { accountId: 'x-otherinc', accountCode: 'OI9', accountName: 'Other Income', debit: 0, credit: 20 },
        { accountId: 'x-otherexp', accountCode: 'OE9', accountName: 'Other Expense', debit: 10, credit: 0 },
      ], { balanced: false });

      const [ledger, trial, income, balance, cashFlow, inventory] = await Promise.all([
        accountingReportService.getGeneralLedger(D('2026-01-01'), D('2026-12-31')),
        accountingReportService.getTrialBalance(D('2026-01-01'), D('2026-12-31')),
        accountingReportService.getIncomeStatement(D('2026-01-01'), D('2026-12-31')),
        accountingReportService.getBalanceSheet(D('2026-12-31')),
        accountingReportService.getCashFlow(D('2026-01-01'), D('2026-12-31')),
        accountingReportService.getInventoryValuation(),
      ]);

      expect(ledger.rows.find((row) => row.accountId === 'a-cash')).toMatchObject({ accountType: 'asset' });
      expect(trial.rows.map((row) => row.accountCode)).toEqual(expect.arrayContaining(['CA-1', 'INVX', 'PAY', 'CAP1', 'REV1', 'COGS', 'OPX']));
      expect(income.totalRevenue).toBe(500);
      expect(income.totalCogs).toBe(100);
      expect(income.totalOperatingExpenses).toBe(50);
      expect(balance.currentAssets.map((row) => row.accountCode)).toEqual(expect.arrayContaining(['CA-1', 'INVX', 'RECV']));
      expect(balance.equity.map((row) => row.accountCode)).toContain('CAP1');
      expect(cashFlow.operatingInflows.map((row) => row.accountCode)).toEqual(expect.arrayContaining(['REV1', 'RECV']));
      expect(cashFlow.investingOutflows.map((row) => row.accountCode)).toContain('FIX-A');
      expect(inventory.map((row) => row.accountCode)).toContain('INVX');
    });

    it('renders a journal account ID when the account document is missing', async () => {
      seedEntry([
        { accountId: 'account-orphan', accountCode: 'LEGACY-1', accountName: 'Legacy account', debit: 100, credit: 0 },
      ], { balanced: false });

      const [ledger, trial] = await Promise.all([
        accountingReportService.getGeneralLedger(D('2026-01-01'), D('2026-12-31')),
        accountingReportService.getTrialBalance(D('2026-01-01'), D('2026-12-31')),
      ]);

      expect(ledger.rows).toContainEqual(expect.objectContaining({
        accountId: 'account-orphan',
        accountCode: 'LEGACY-1',
        accountName: 'Legacy account',
      }));
      expect(trial.rows).toContainEqual(expect.objectContaining({
        accountId: 'account-orphan',
        accountCode: 'LEGACY-1',
        accountName: 'Legacy account',
        totalDebit: 100,
      }));
    });
  });

  // ─────────────────────────────────────────────────────────
  // 2. Balance Sheet
  // ─────────────────────────────────────────────────────────
  describe('Balance Sheet', () => {
    it('Assets == Liabilities + Equity (balance-sheet-only entries)', async () => {
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1000, credit: 0 },
        { accountId: 'l-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 400 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 600 },
      ]);

      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));

      // Liabilities/equity are credit-normal -> shown negative; assets positive.
      expect(bs.totalAssets).toBeCloseTo(-(bs.totalLiabilities + bs.totalEquity), 6);
      expect(bs.totalAssets).toBe(1000);
      expect(bs.totalLiabilities).toBe(-400);
      expect(bs.totalEquity).toBe(-600);
      expect(bs.totalAssets).toBe(bs.totalCurrentAssets + bs.totalNonCurrentAssets);
    });

    it('includes accumulated depreciation as a contra against non-current assets', async () => {
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 0, credit: 500 },
        { accountId: 'a-dep', accountCode: 'ADEP', accountName: 'Accum Depreciation', debit: 0, credit: 500 },
        // balance with an equity credit so debits==credits overall
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 1000, credit: 0 },
      ]);

      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      expect(bs.nonCurrentAssets.map((l) => l.accountCode)).toContain('ADEP');
      expect(bs.totalNonCurrentAssets).toBe(-500); // contra: debit-credit = -500
    });
  });

  // ─────────────────────────────────────────────────────────
  // 2b. Current-period earnings
  // ─────────────────────────────────────────────────────────
  // A balance sheet only balances if the profit that has not yet been
  // transferred to retained earnings is shown somewhere. Revenue and expense
  // accounts are not balance-sheet accounts, so their net up to the cutoff is
  // presented as a single credit-normal equity line. The transfer into
  // retained earnings happens ONLY when a fiscal period is closed.
  describe('Balance Sheet — current period earnings', () => {
    /** Assets 6000, liabilities 2000, capital 1000, revenue 5000, expenses 2000. */
    function seedMixedLedger() {
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 6000, credit: 0 },
        { accountId: 'l-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 2000 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 1000 },
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 5000 },
        { accountId: 'x-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 2000, credit: 0 },
      ], { id: 'je-open', date: '2026-06-30' });
    }

    it('balances once current-period earnings are included', async () => {
      seedMixedLedger();
      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));

      // YTD net income: 5000 revenue - 2000 expenses.
      expect(bs.currentPeriodEarnings).toBe(3000);

      // Assets 6000; liabilities 2000 and equity 1000 are credit-normal (negative).
      expect(bs.totalAssets).toBe(6000);
      expect(bs.totalLiabilities).toBe(-2000);
      expect(bs.totalEquity).toBe(-1000);

      // The statement balances. Assets are debit-normal (positive); liabilities
      // and equity are reported as debit-credit so a credit balance is negative;
      // current-period earnings is credit-normal so a profit is positive:
      //   assets = -(liabilities + equity) + currentPeriodEarnings
      expect(bs.totalAssets).toBeCloseTo(-(bs.totalLiabilities + bs.totalEquity) + bs.currentPeriodEarnings, 6);
      expect(bs.imbalance).toBe(0);
    });

    it('current-period earnings equals the income statement net income for the year', async () => {
      seedMixedLedger();
      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      const is = await accountingReportService.getIncomeStatement(D('2026-01-01'), D('2026-12-31'));
      expect(bs.currentPeriodEarnings).toBeCloseTo(is.netIncome, 6);
    });

    it('is 0 when there is no revenue or expense activity', async () => {
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1000, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 1000 },
      ]);
      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      expect(bs.currentPeriodEarnings).toBe(0);
      expect(bs.imbalance).toBe(0);
    });

    it('excludes periods after the report cutoff', async () => {
      seedMixedLedger();
      // A later entry that would change the P&L must not leak into an earlier
      // as-of date.
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 900, credit: 0 },
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 900 },
      ], { id: 'je-future', date: '2026-11-01' });

      const atCutoff = await accountingReportService.getBalanceSheet(D('2026-06-30'));
      expect(atCutoff.currentPeriodEarnings).toBe(3000); // the November entry is excluded

      const afterCutoff = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      expect(afterCutoff.currentPeriodEarnings).toBe(3900); // 5000 + 900 - 2000
    });

    it('is a loss when expenses exceed revenue', async () => {
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 100, credit: 0 },
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 100 },
        { accountId: 'x-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 700, credit: 0 },
        { accountId: 'l-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 700 },
      ]);
      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      expect(bs.currentPeriodEarnings).toBe(-600);
      // Still balances with the loss included.
      expect(bs.imbalance).toBe(0);
      expect(bs.totalAssets).toBe(
        -(bs.totalLiabilities + bs.totalEquity) + bs.currentPeriodEarnings,
      );
    });

    it('reports the fiscal period containing the report date as the cutoff context', async () => {
      seedMixedLedger();
      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      // No fiscal period is configured in this harness, so the context is
      // reported as unknown rather than invented.
      expect(bs.currentPeriod.asOf).toEqual(D('2026-12-31'));
      expect(bs.currentPeriod.periodId).toBeNull();
      // With no `fiscalYearStartMonth` configured, the fiscal year starts in January.
      expect(bs.currentPeriod.fiscalYearStart.getFullYear()).toBe(2026);
      expect(bs.currentPeriod.fiscalYearStart.getMonth()).toBe(0);
    });

    it('excludes draft and reversed entries from current-period earnings', async () => {
      // Only the first entry below is posted.
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1000, credit: 0 },
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 1000 },
      ], { id: 'je-posted', date: '2026-02-01' });
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 400, credit: 0 },
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 400 },
      ], { id: 'je-draft', date: '2026-03-01', status: 'draft' });
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 700, credit: 0 },
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 700 },
      ], { id: 'je-rev', date: '2026-04-01', status: 'reversed' });

      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      expect(bs.currentPeriodEarnings).toBe(1000);
      expect(bs.totalAssets).toBe(1000);
      expect(bs.imbalance).toBe(0);
    });

    it('closing the period moves the earnings into retained earnings, not before', async () => {
      // A retained-earnings account must exist for the transfer to land in.
      seedAccount({ id: 'e-re', code: 'RE', name: 'Retained Earnings', accountType: 'equity', category: 'equity' });
      seedMixedLedger();

      // Before closing: the profit sits on its own line, and equity is capital only.
      const before = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      expect(before.currentPeriodEarnings).toBe(3000);
      expect(before.equity.map((l) => l.accountCode)).toEqual(['CAP1']);
      expect(before.totalEquity).toBe(-1000);

      // Now the `period_closing` entry, in exactly the shape
      // FiscalPeriodService.buildClosingLines produces: Dr revenue, Cr expenses,
      // Cr retained earnings for the net income.
      seedEntry([
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 5000, credit: 0 },
        { accountId: 'x-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 0, credit: 2000 },
        { accountId: 'e-re', accountCode: 'RE', accountName: 'Retained Earnings', debit: 0, credit: 3000 },
      ], { id: 'je-closing', date: '2026-12-31', balanced: true });

      const after = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      // The earnings are now inside equity, and the separate line is empty --
      // so nothing is counted twice.
      expect(after.currentPeriodEarnings).toBe(0);
      expect(after.equity.map((l) => l.accountCode).sort()).toEqual(['CAP1', 'RE']);
      expect(after.totalEquity).toBe(-4000);
      // Total assets are unchanged, and the statement still balances.
      expect(after.totalAssets).toBe(6000);
      expect(after.imbalance).toBe(0);
      expect(after.totalAssets).toBeCloseTo(
        -(after.totalLiabilities + after.totalEquity) + after.currentPeriodEarnings,
        6,
      );
    });

    it('a closed period contributes nothing, so only the open period is reported', async () => {
      seedAccount({ id: 'e-re', code: 'RE', name: 'Retained Earnings', accountType: 'equity', category: 'equity' });
      // January: revenue 1000, closed.
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1000, credit: 0 },
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 1000 },
      ], { id: 'je-jan', date: '2026-01-15' });
      seedEntry([
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 1000, credit: 0 },
        { accountId: 'e-re', accountCode: 'RE', accountName: 'Retained Earnings', debit: 0, credit: 1000 },
      ], { id: 'je-jan-close', date: '2026-01-31' });
      // June: revenue 2000 less expenses 500, still open.
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1500, credit: 0 },
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 2000 },
        { accountId: 'x-opex', accountCode: 'OPX', accountName: 'Operating Expense', debit: 500, credit: 0 },
      ], { id: 'je-jun', date: '2026-06-15' });

      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      // Only the OPEN period's earnings are on the current-earnings line: the
      // closed January profit is already in retained earnings and is not
      // reported a second time.
      expect(bs.currentPeriodEarnings).toBe(1500);
      expect(bs.totalEquity).toBe(-1000);
      expect(bs.totalAssets).toBe(2500);
      expect(bs.imbalance).toBe(0);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 3. Income Statement
  // ─────────────────────────────────────────────────────────
  describe('Income Statement', () => {
    it('sections reconcile with their journal entries and net income is correct', async () => {
      const rev = { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 5000 };
      const cogs = { accountId: 'x-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 2000, credit: 0 };
      const opex = { accountId: 'x-opex', accountCode: 'OPX', accountName: 'Operating Expense', debit: 1000, credit: 0 };
      const oinc = { accountId: 'x-otherinc', accountCode: 'OI9', accountName: 'Other Income', debit: 0, credit: 300 };
      const oexp = { accountId: 'x-otherexp', accountCode: 'OE9', accountName: 'Other Expense', debit: 200, credit: 0 };
      seedEntry([rev, cogs, opex, oinc, oexp], { balanced: false });

      const is = await accountingReportService.getIncomeStatement(D('2026-06-01'), D('2026-06-30'));

      expect(is.totalRevenue).toBe(5000);
      expect(is.totalCogs).toBe(2000);
      expect(is.totalOperatingExpenses).toBe(1000);
      expect(is.totalOtherIncome).toBe(300);
      expect(is.totalOtherExpenses).toBe(200);
      expect(is.grossProfit).toBe(3000);
      expect(is.netIncome).toBe(2100);

      // Each section total == sum of its lines (reconciliation invariant)
      const sum = (xs: { amount: number }[]) => xs.reduce((s, l) => s + l.amount, 0);
      expect(is.totalRevenue).toBeCloseTo(sum(is.revenue), 6);
      expect(is.totalCogs).toBeCloseTo(sum(is.costOfGoodsSold), 6);
      expect(is.totalOperatingExpenses).toBeCloseTo(sum(is.operatingExpenses), 6);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 4. Cash Flow
  // ─────────────────────────────────────────────────────────
  describe('Cash Flow', () => {
    it('classifies by cashFlowCategory and reconciles net cash change', async () => {
      seedEntry([
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 5000 },
        { accountId: 'a-ar', accountCode: 'RECV', accountName: 'Receivables', debit: 0, credit: 500 },
        { accountId: 'x-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 2000, credit: 0 },
        { accountId: 'x-opex', accountCode: 'OPX', accountName: 'Operating Expense', debit: 1000, credit: 0 },
        { accountId: 'a-fixed', accountCode: 'FIX-A', accountName: 'Fixed Assets', debit: 4000, credit: 800 },
        { accountId: 'l-loan', accountCode: 'LOAN9', accountName: 'Long-Term Loan', debit: 0, credit: 2000 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 600 },
      ], { balanced: false });

      const cf = await accountingReportService.getCashFlow(D('2026-06-01'), D('2026-06-30'));

      expect(cf.totalOperatingInflows).toBe(5500); // sales credit + AR credit
      expect(cf.totalOperatingOutflows).toBe(3000); // cogs + opex debits
      expect(cf.netOperatingCashFlow).toBe(2500);
      expect(cf.totalInvestingInflows).toBe(800);
      expect(cf.totalInvestingOutflows).toBe(4000);
      expect(cf.netInvestingCashFlow).toBe(-3200);
      expect(cf.totalFinancingInflows).toBe(2600); // loan + capital credits
      expect(cf.totalFinancingOutflows).toBe(0);
      expect(cf.netFinancingCashFlow).toBe(2600);

      // net cash change reconciles across the three sections
      expect(cf.netCashChange).toBeCloseTo(
        cf.netOperatingCashFlow + cf.netInvestingCashFlow + cf.netFinancingCashFlow, 6,
      );
      expect(cf.netCashChange).toBe(1900);
    });

    it('excludes accounts without a cashFlowCategory tag', async () => {
      // Other income / other expense, inventory, cash are NOT tagged operating/investing/financing.
      seedEntry([
        { accountId: 'x-otherinc', accountCode: 'OI9', accountName: 'Other Income', debit: 0, credit: 999 },
        { accountId: 'a-inv', accountCode: 'INVX', accountName: 'Inventory', debit: 777, credit: 0 },
      ], { balanced: false });

      const cf = await accountingReportService.getCashFlow(D('2026-01-01'), D('2026-12-31'));
      const lines = [
        ...cf.operatingInflows, ...cf.operatingOutflows,
        ...cf.investingInflows, ...cf.investingOutflows,
        ...cf.financingInflows, ...cf.financingOutflows,
      ];
      expect(lines.map((l) => l.accountCode)).not.toContain('OI9');
      expect(lines.map((l) => l.accountCode)).not.toContain('INVX');
      expect(cf.netCashChange).toBe(0);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 5. AR Aging
  // ─────────────────────────────────────────────────────────
  describe('AR Aging', () => {
    it('maps customerInvoiceService aging buckets into AR rows', async () => {
      const buckets: ArAgingBucket[] = [
        { customerId: 'c1', customerName: 'Acme', customerCode: 'C-01', current: 100, days1_30: 50, days31_60: 0, days61_90: 0, days90_plus: 0, total: 150 },
        { customerId: 'c2', customerName: 'Beta', customerCode: 'C-02', current: 0, days1_30: 0, days31_60: 0, days61_90: 0, days90_plus: 700, total: 700 },
      ];
      vi.spyOn(customerInvoiceService, 'getArAging').mockResolvedValue(buckets as any);

      const rows = await accountingReportService.getArAging(D('2026-12-31'));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual({
        counterpartyId: 'c1', counterpartyName: 'Acme',
        current: 100, days1_30: 50, days31_60: 0, days61_90: 0, days90_plus: 0, total: 150,
      });
      expect(rows[1].counterpartyId).toBe('c2');
      expect(rows[1].days90_plus).toBe(700);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 6. AP Aging (invoice-based, mirrored from AR)
  // ─────────────────────────────────────────────────────────
  describe('AP Aging', () => {
    it('ages an unpaid invoice by its due date into the correct bucket', async () => {
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-11-15', total: 100, balance: 100, status: 'posted' });

      const asOf = D('2026-12-31'); // 46 days after due date -> days31_60
      const rows = await accountingReportService.getApAging(asOf);
      expect(rows).toHaveLength(1);
      expect(rows[0].counterpartyId).toBe('s1');
      expect(rows[0].counterpartyName).toBe('Supplier A');
      expect(rows[0].days31_60).toBeCloseTo(100, 6);
      expect(rows[0].total).toBeCloseTo(100, 6);
      expect(rows[0].current).toBe(0);
    });

    it('includes only the unpaid remainder of a partially paid invoice', async () => {
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-12-01', total: 200, balance: 80, status: 'partially_paid' });

      const asOf = D('2026-12-31'); // 30 days overdue -> days1_30
      const rows = await accountingReportService.getApAging(asOf);
      expect(rows[0].days1_30).toBeCloseTo(80, 6);
      expect(rows[0].total).toBeCloseTo(80, 6);
    });

    it('excludes fully paid invoices', async () => {
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-06-01', total: 100, balance: 0, status: 'paid' });
      seedSupplierInvoice({ id: 'si-2', supplierId: 's2', supplierName: 'Supplier B', dueDate: '2026-12-01', total: 100, balance: 100, status: 'posted' });

      const rows = await accountingReportService.getApAging(D('2026-12-31'));
      expect(rows).toHaveLength(1);
      expect(rows[0].counterpartyId).toBe('s2');
    });

    it('treats an invoice due TODAY as current, not overdue', async () => {
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-12-31', total: 100, balance: 100, status: 'posted' });

      // Mid-day as-of: half a day after a due date of today. `ceil` made that
      // "1 day overdue" and moved it into 1-30.
      const rows = await accountingReportService.getApAging(new Date('2026-12-31T12:00:00'));
      expect(rows[0].current).toBeCloseTo(100, 6);
      expect(rows[0].days1_30).toBe(0);

      const detail = await accountingReportService.getApAgingDetail(new Date('2026-12-31T12:00:00'));
      expect(detail[0].daysOverdue).toBe(0);
      expect(detail[0].bucket).toBe('current');
    });

    it('buckets an overdue invoice into days90_plus', async () => {
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2025-01-01', total: 500, balance: 500, status: 'posted' });

      const rows = await accountingReportService.getApAging(D('2026-12-31'));
      expect(rows[0].days90_plus).toBeCloseTo(500, 6);
    });

    it('places a future-due invoice in current (not yet overdue)', async () => {
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2027-01-15', total: 300, balance: 300, status: 'posted' });

      const rows = await accountingReportService.getApAging(D('2026-12-31'));
      expect(rows[0].current).toBeCloseTo(300, 6);
      expect(rows[0].days1_30).toBe(0);
    });

    it('ages by invoice due date, not payment date', async () => {
      // Invoice due 2026-12-20 (11 days before asOf -> would be days1_30).
      // A payment made before the due date does not change the aging anchor.
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-12-20', total: 150, balance: 150, status: 'posted' });
      // The payment (even if it had been posted earlier) must not shift the bucket.

      const rows = await accountingReportService.getApAging(D('2026-12-31'));
      expect(rows[0].days1_30).toBeCloseTo(150, 6);
      expect(rows[0].current).toBe(0);
    });

    it('aggregates multiple invoices and multiple payments against one supplier', async () => {
      // Two invoices for supplier s1, both partially paid down to balances below.
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-10-01', total: 300, balance: 100, status: 'partially_paid' }); // ~91 days -> days90_plus
      seedSupplierInvoice({ id: 'si-2', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-12-10', total: 240, balance: 40, status: 'partially_paid' });  // 21 days -> days1_30

      const rows = await accountingReportService.getApAging(D('2026-12-31'));
      const s1 = rows.find((r) => r.counterpartyId === 's1')!;
      expect(s1.days90_plus).toBeCloseTo(100, 6);
      expect(s1.days1_30).toBeCloseTo(40, 6);
      expect(s1.total).toBeCloseTo(140, 6);
      // supplier s2 (untouched) absent
      expect(rows).toHaveLength(1);
    });

    it('reflects credit/reversal behavior: a reversed-allocation invoice owes more again', async () => {
      // Invoice originally paid in full (balance 0, status paid) -> excluded.
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-08-01', total: 100, balance: 0, status: 'paid' });
      // After a payment reversal the balance is restored (paidAmount decreased,
      // status back to partially_paid) -> the outstanding amount reappears, aged
      // from the ORIGINAL due date (not the reversal date).
      seedSupplierInvoice({ id: 'si-1b', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-08-01', total: 100, balance: 60, status: 'partially_paid' });
      // simulates the same invoice post-reversal

      const rows = await accountingReportService.getApAging(D('2026-12-31'));
      const s1 = rows.find((r) => r.counterpartyId === 's1')!;
      expect(s1.days90_plus).toBeCloseTo(60, 6);
      expect(s1.total).toBeCloseTo(60, 6);
    });

    it('excludes non-posting statuses (draft and cancelled)', async () => {
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-06-01', total: 50, balance: 50, status: 'draft' });
      seedSupplierInvoice({ id: 'si-2', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-06-01', total: 50, balance: 50, status: 'cancelled' });

      const rows = await accountingReportService.getApAging(D('2026-12-31'));
      expect(rows).toHaveLength(0);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 6b. AR Aging invoice detail (G05)
  // ─────────────────────────────────────────────────────────
  describe('AR Aging detail', () => {
    beforeEach(() => {
      // The AR Aging suite above leaves a getArAging spy behind (no
      // restore there); detail tests need the real service methods.
      (customerInvoiceService.getArAging as unknown as { mockRestore?: () => void }).mockRestore?.();
    });

    it('returns one row per unpaid invoice with bucket, days overdue and currency, ordered by due date', async () => {
      // NOTE: the in-memory mock ignores orderBy, so seeds are already in
      // due-date ascending order (production Firestore sorts via orderBy).
      seedCustomerInvoice({ id: 'ci-3', customerId: 'c2', customerName: 'Beta', dueDate: '2025-01-01', total: 500, balance: 200, status: 'partially_paid' }); // 90+ -> days90_plus
      seedCustomerInvoice({ id: 'ci-1', customerId: 'c1', customerName: 'Acme', dueDate: '2026-12-20', total: 150, balance: 150, status: 'posted' }); // 11d -> days1_30
      seedCustomerInvoice({ id: 'ci-2', customerId: 'c1', customerName: 'Acme', dueDate: '2027-01-15', total: 300, balance: 300, status: 'posted' }); // future -> current

      const rows = await accountingReportService.getArAgingDetail(D('2026-12-31'));
      expect(rows).toHaveLength(3);
      expect(rows.map((r) => r.invoiceId)).toEqual(['ci-3', 'ci-1', 'ci-2']);
      expect(rows.map((r) => r.dueDate.getTime())).toEqual([...rows.map((r) => r.dueDate.getTime())].sort((a, b) => a - b));
      expect(rows[0]).toMatchObject({ customerId: 'c2', customerName: 'Beta', bucket: 'days90_plus', currency: 'SAR', balance: 200 });
      expect(rows[0]!.daysOverdue).toBeGreaterThan(90);
      expect(rows[1]).toMatchObject({ customerId: 'c1', invoiceNumber: 'CI-ci-1', bucket: 'days1_30', daysOverdue: 11, balance: 150 });
      expect(rows[2]).toMatchObject({ bucket: 'current', balance: 300 });
      expect(rows[2]!.daysOverdue).toBeLessThanOrEqual(0);
      expect(rows[2]!.dueDate).toBeInstanceOf(Date);
    });

    it('excludes paid, draft, cancelled and zero-balance invoices', async () => {
      seedCustomerInvoice({ id: 'ci-paid', customerId: 'c1', customerName: 'Acme', dueDate: '2026-06-01', total: 100, balance: 0, status: 'paid' });
      seedCustomerInvoice({ id: 'ci-draft', customerId: 'c1', customerName: 'Acme', dueDate: '2026-06-01', total: 50, balance: 50, status: 'draft' });
      seedCustomerInvoice({ id: 'ci-cancel', customerId: 'c1', customerName: 'Acme', dueDate: '2026-06-01', total: 50, balance: 50, status: 'cancelled' });
      seedCustomerInvoice({ id: 'ci-dust', customerId: 'c1', customerName: 'Acme', dueDate: '2026-06-01', total: 100, balance: 0.004, status: 'posted' });
      seedCustomerInvoice({ id: 'ci-keep', customerId: 'c1', customerName: 'Acme', dueDate: '2026-06-01', total: 100, balance: 100, status: 'posted' });

      const rows = await accountingReportService.getArAgingDetail(D('2026-12-31'));
      expect(rows.map((r) => r.invoiceId)).toEqual(['ci-keep']);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 6c. AP Aging invoice detail (G05)
  // ─────────────────────────────────────────────────────────
  describe('AP Aging detail', () => {
    it('returns one row per unpaid invoice with bucket and ordering, mirroring AR', async () => {
      seedSupplierInvoice({ id: 'si-3', supplierId: 's2', supplierName: 'Supplier B', dueDate: '2026-11-15', total: 100, balance: 40, status: 'partially_paid' }); // 46d -> days31_60
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-12-20', total: 150, balance: 150, status: 'posted' }); // 11d -> days1_30
      seedSupplierInvoice({ id: 'si-2', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2027-01-15', total: 300, balance: 300, status: 'posted' }); // future -> current

      const rows = await accountingReportService.getApAgingDetail(D('2026-12-31'));
      expect(rows).toHaveLength(3);
      expect(rows.map((r) => r.invoiceId)).toEqual(['si-3', 'si-1', 'si-2']);
      expect(rows[0]).toMatchObject({ supplierId: 's2', supplierName: 'Supplier B', bucket: 'days31_60', daysOverdue: 46, balance: 40, currency: 'SAR' });
      expect(rows[1]).toMatchObject({ supplierId: 's1', invoiceNumber: 'SI-si-1', bucket: 'days1_30', daysOverdue: 11 });
      expect(rows[2]).toMatchObject({ bucket: 'current', balance: 300 });
      expect(rows[2]!.dueDate).toBeInstanceOf(Date);
    });

    it('excludes paid, draft, cancelled and zero-balance supplier invoices', async () => {
      seedSupplierInvoice({ id: 'si-paid', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-06-01', total: 100, balance: 0, status: 'paid' });
      seedSupplierInvoice({ id: 'si-draft', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-06-01', total: 50, balance: 50, status: 'draft' });
      seedSupplierInvoice({ id: 'si-cancel', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-06-01', total: 50, balance: 50, status: 'cancelled' });
      seedSupplierInvoice({ id: 'si-dust', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-06-01', total: 100, balance: 0.004, status: 'posted' });
      seedSupplierInvoice({ id: 'si-keep', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-06-01', total: 100, balance: 100, status: 'posted' });

      const rows = await accountingReportService.getApAgingDetail(D('2026-12-31'));
      expect(rows.map((r) => r.invoiceId)).toEqual(['si-keep']);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 6d. Aging detail reconciles to bucket totals (G05 acceptance)
  // ─────────────────────────────────────────────────────────
  describe('Aging detail reconciles to bucket totals', () => {
    beforeEach(() => {
      (customerInvoiceService.getArAging as unknown as { mockRestore?: () => void }).mockRestore?.();
    });

    it('AR: sum(detail rows) == bucket totals per customer per bucket and grand total', async () => {
      seedCustomerInvoice({ id: 'ci-1', customerId: 'c1', customerName: 'Acme', dueDate: '2027-01-10', total: 300, balance: 300, status: 'posted' }); // current
      seedCustomerInvoice({ id: 'ci-2', customerId: 'c1', customerName: 'Acme', dueDate: '2026-12-20', total: 200, balance: 120, status: 'partially_paid' }); // days1_30
      seedCustomerInvoice({ id: 'ci-3', customerId: 'c1', customerName: 'Acme', dueDate: '2026-11-15', total: 100, balance: 100, status: 'posted' }); // 46d -> days31_60
      seedCustomerInvoice({ id: 'ci-4', customerId: 'c2', customerName: 'Beta', dueDate: '2026-10-22', total: 250, balance: 250, status: 'posted' }); // 70d -> days61_90
      seedCustomerInvoice({ id: 'ci-5', customerId: 'c2', customerName: 'Beta', dueDate: '2026-10-01', total: 400, balance: 400, status: 'posted' }); // 91d -> days90_plus
      // Noise excluded from both sides of the reconciliation.
      seedCustomerInvoice({ id: 'ci-x', customerId: 'c2', customerName: 'Beta', dueDate: '2026-06-01', total: 50, balance: 0, status: 'paid' });

      const asOf = D('2026-12-31');
      const [buckets, rows] = await Promise.all([
        customerInvoiceService.getArAging(asOf),
        accountingReportService.getArAgingDetail(asOf),
      ]);

      expect(buckets).toHaveLength(2);
      const bucketsByCustomer = new Map(buckets.map((b) => [b.customerId, b]));
      const sumRows = (customerId: string, bucket: string) =>
        rows.filter((r) => r.customerId === customerId && r.bucket === bucket).reduce((s, r) => s + r.balance, 0);
      for (const b of buckets) {
        expect(sumRows(b.customerId, 'current')).toBeCloseTo(b.current, 6);
        expect(sumRows(b.customerId, 'days1_30')).toBeCloseTo(b.days1_30, 6);
        expect(sumRows(b.customerId, 'days31_60')).toBeCloseTo(b.days31_60, 6);
        expect(sumRows(b.customerId, 'days61_90')).toBeCloseTo(b.days61_90, 6);
        expect(sumRows(b.customerId, 'days90_plus')).toBeCloseTo(b.days90_plus, 6);
        expect(
          sumRows(b.customerId, 'current') + sumRows(b.customerId, 'days1_30') + sumRows(b.customerId, 'days31_60') +
          sumRows(b.customerId, 'days61_90') + sumRows(b.customerId, 'days90_plus'),
        ).toBeCloseTo(b.total, 6);
      }
      expect(bucketsByCustomer.get('c1')!.total).toBeCloseTo(520, 6);
      expect(bucketsByCustomer.get('c2')!.total).toBeCloseTo(650, 6);
      const grandRows = rows.reduce((s, r) => s + r.balance, 0);
      expect(grandRows).toBeCloseTo(buckets.reduce((s, b) => s + b.total, 0), 6);
      expect(grandRows).toBeCloseTo(300 + 120 + 100 + 250 + 400, 6);
    });

    it('AP: sum(detail rows) == bucket totals per supplier per bucket and grand total', async () => {
      seedSupplierInvoice({ id: 'si-1', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2027-01-10', total: 300, balance: 300, status: 'posted' }); // current
      seedSupplierInvoice({ id: 'si-2', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-12-20', total: 200, balance: 120, status: 'partially_paid' }); // days1_30
      seedSupplierInvoice({ id: 'si-3', supplierId: 's1', supplierName: 'Supplier A', dueDate: '2026-11-15', total: 100, balance: 100, status: 'posted' }); // 46d -> days31_60
      seedSupplierInvoice({ id: 'si-4', supplierId: 's2', supplierName: 'Supplier B', dueDate: '2026-10-22', total: 250, balance: 250, status: 'posted' }); // 70d -> days61_90
      seedSupplierInvoice({ id: 'si-5', supplierId: 's2', supplierName: 'Supplier B', dueDate: '2026-10-01', total: 400, balance: 400, status: 'posted' }); // 91d -> days90_plus
      // Noise excluded from both sides of the reconciliation.
      seedSupplierInvoice({ id: 'si-x', supplierId: 's2', supplierName: 'Supplier B', dueDate: '2026-06-01', total: 50, balance: 0, status: 'paid' });

      const asOf = D('2026-12-31');
      const [buckets, rows] = await Promise.all([
        invoiceService.getApAging(asOf),
        accountingReportService.getApAgingDetail(asOf),
      ]);

      expect(buckets).toHaveLength(2);
      const sumRows = (supplierId: string, bucket: string) =>
        rows.filter((r) => r.supplierId === supplierId && r.bucket === bucket).reduce((s, r) => s + r.balance, 0);
      for (const b of buckets) {
        expect(sumRows(b.supplierId, 'current')).toBeCloseTo(b.current, 6);
        expect(sumRows(b.supplierId, 'days1_30')).toBeCloseTo(b.days1_30, 6);
        expect(sumRows(b.supplierId, 'days31_60')).toBeCloseTo(b.days31_60, 6);
        expect(sumRows(b.supplierId, 'days61_90')).toBeCloseTo(b.days61_90, 6);
        expect(sumRows(b.supplierId, 'days90_plus')).toBeCloseTo(b.days90_plus, 6);
        expect(
          sumRows(b.supplierId, 'current') + sumRows(b.supplierId, 'days1_30') + sumRows(b.supplierId, 'days31_60') +
          sumRows(b.supplierId, 'days61_90') + sumRows(b.supplierId, 'days90_plus'),
        ).toBeCloseTo(b.total, 6);
      }
      const grandRows = rows.reduce((s, r) => s + r.balance, 0);
      expect(grandRows).toBeCloseTo(buckets.reduce((s, b) => s + b.total, 0), 6);
      expect(grandRows).toBeCloseTo(300 + 120 + 100 + 250 + 400, 6);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 7. Debit / credit sign handling
  // ─────────────────────────────────────────────────────────
  describe('Debit/credit sign handling', () => {
    it('revenue is credit-normal (positive), expenses debit-normal (positive) on income statement', async () => {
      seedEntry([
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 5000 },
        { accountId: 'x-opex', accountCode: 'OPX', accountName: 'Operating Expense', debit: 2000, credit: 0 },
      ], { balanced: false });

      const is = await accountingReportService.getIncomeStatement(D('2026-01-01'), D('2026-12-31'));
      expect(is.revenue[0].amount).toBe(5000);   // credit -> positive
      expect(is.operatingExpenses[0].amount).toBe(2000); // debit -> positive
    });

    it('general ledger running balance accumulates debit as positive', async () => {
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 300, credit: 0 },
        { accountId: 'l-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 300 },
      ]);
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 100, credit: 0 },
        { accountId: 'l-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 100 },
      ]);

      const { rows } = await accountingReportService.getGeneralLedger(D('2026-01-01'), D('2026-12-31'));
      const cashRows = rows.filter((r) => r.accountCode === 'CA-1');
      expect(cashRows[1].balance).toBe(400); // 300 + 100 cumulative
      // Ledger is balanced across the whole set
      const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
      const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit, 6);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 8. Opening balances / period scoping
  // ─────────────────────────────────────────────────────────
  describe('Opening balances and period scoping', () => {
    it('balance sheet is cumulative (includes pre-period entries); income statement is period-scoped', async () => {
      // Opening balance entry BEFORE the income-statement period.
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1000, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 1000 },
      ], { date: '2026-01-05', balanced: true });
      // Revenue earned DURING the period.
      seedEntry([
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 400 },
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 400, credit: 0 },
      ], { date: '2026-06-15', balanced: true });

      // Income statement restricted to May-June: revenue = 400 only
      const is = await accountingReportService.getIncomeStatement(D('2026-06-01'), D('2026-06-30'));
      expect(is.totalRevenue).toBe(400);

      // Balance sheet as-of end of year includes both opening cash and revenue cash.
      const bs = await accountingReportService.getBalanceSheet(D('2026-12-31'));
      const cashAmount = bs.currentAssets.find((l) => l.accountCode === 'CA-1')!.amount;
      expect(cashAmount).toBe(1400); // 1000 opening + 400 revenue
    });
  });

  // ─────────────────────────────────────────────────────────
  // 9. Posted entries only / closing-period behaviour
  // ─────────────────────────────────────────────────────────
  describe('Posted entries only (draft/reversed rules)', () => {
    it('only posted journal entries affect reports', async () => {
      // Posted
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 500, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 500 },
      ], { status: 'posted' });
      // Draft -> must not affect
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 9999, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 9999 },
      ], { status: 'draft' });
      // Reversed (original no longer posted) -> must not affect
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 7777, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 7777 },
      ], { status: 'reversed' });

      // The report reads only posted entries.
      const tb = await accountingReportService.getTrialBalance(D('2026-01-01'), D('2026-12-31'));
      const cashRow = tb.rows.find((r) => r.accountCode === 'CA-1')!;
      expect(cashRow.totalDebit).toBe(500); // 9999 & 7777 excluded
      const { totalDebit } = tb;
      expect(totalDebit).toBe(500);
    });

    it('JournalService.getPostedEntries returns only posted entries (real query path)', async () => {
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 10, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 10 },
      ], { status: 'posted' });
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 20, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 20 },
      ], { status: 'draft' });

      const entries = await journalService.getPostedEntries();
      expect(entries).toHaveLength(1);
      expect((entries[0] as any).status).toBe('posted');
    });
  });

  // ─────────────────────────────────────────────────────────
  // 10. Zero-balance accounts
  // ─────────────────────────────────────────────────────────
  describe('Zero-balance accounts', () => {
    it('do not appear in trial balance; income statement drops zero lines', async () => {
      seedEntry([
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 0 },
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 0, credit: 0 },
      ], { status: 'posted' });
      seedEntry([
        { accountId: 'x-otherexp', accountCode: 'OE9', accountName: 'Other Expense', debit: 0, credit: 0 },
      ], { status: 'posted' });

      const tb = await accountingReportService.getTrialBalance(D('2026-01-01'), D('2026-12-31'));
      expect(tb.rows).toHaveLength(0);

      const is = await accountingReportService.getIncomeStatement(D('2026-01-01'), D('2026-12-31'));
      expect(is.operatingExpenses).toHaveLength(0);
      expect(is.otherExpenses).toHaveLength(0);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 11. Non-standard account codes (code-prefix independence)
  // ─────────────────────────────────────────────────────────
  describe('Non-standard account codes', () => {
    it('classifies by metadata regardless of the numeric code', async () => {
      // These codes are deliberately NOT in the legacy prefix ranges.
      seedEntry([
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 3000 },
        { accountId: 'x-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 1200, credit: 0 },
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 800, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 2600 },
      ], { balanced: false });

      const is = await accountingReportService.getIncomeStatement(D('2026-01-01'), D('2026-12-31'));
      expect(is.totalRevenue).toBe(3000);
      expect(is.totalCogs).toBe(1200);
      expect(is.revenue[0].accountCode).toBe('REV1');
      expect(is.costOfGoodsSold[0].accountCode).toBe('COGS');
    });
  });

  // ─────────────────────────────────────────────────────────
  // 12. Date / period boundaries
  // ─────────────────────────────────────────────────────────
  describe('Date / period boundaries', () => {
    it('balance sheet as-of date includes only entries up to (<=) that date', async () => {
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 100, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 100 },
      ], { date: '2026-05-01' });
      seedEntry([
        { accountId: 'a-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 900, credit: 0 },
        { accountId: 'e-cap', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 900 },
      ], { date: '2026-12-31' });

      const mid = await accountingReportService.getBalanceSheet(D('2026-06-30'));
      expect(mid.currentAssets.find((l) => l.accountCode === 'CA-1')!.amount).toBe(100);

      const yearEnd = await accountingReportService.getBalanceSheet(D('2027-01-01'));
      expect(yearEnd.currentAssets.find((l) => l.accountCode === 'CA-1')!.amount).toBe(1000);
    });
  });

  // ─────────────────────────────────────────────────────────
  // Cross-cutting invariants
  // ─────────────────────────────────────────────────────────
  describe('Cross-report invariants', () => {
    it('revenue minus expenses equals net income across cash-flow-free chart', async () => {
      seedEntry([
        { accountId: 'r-sales', accountCode: 'REV1', accountName: 'Sales', debit: 0, credit: 8000 },
        { accountId: 'x-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 3000, credit: 0 },
        { accountId: 'x-opex', accountCode: 'OPX', accountName: 'Operating Expense', debit: 1500, credit: 0 },
      ], { balanced: false });

      const is = await accountingReportService.getIncomeStatement(D('2026-01-01'), D('2026-12-31'));
      expect(is.netIncome).toBe(8000 - 3000 - 1500);
      expect(is.grossProfit).toBe(8000 - 3000);
    });

    it('not modified: chart accounts keep their seeded classification metadata', async () => {
      const chart = await accountingService.getChart();
      const cogs = chart.find((a) => a.code === 'COGS');
      expect(cogs!.category).toBe('cogs');
      const fixed = chart.find((a) => a.code === 'FIX-A');
      expect(fixed!.cashFlowCategory).toBe('investing');
      const inv = chart.find((a) => a.code === 'INVX');
      expect(inv!.isInventory).toBe(true);
    });
  });
});
