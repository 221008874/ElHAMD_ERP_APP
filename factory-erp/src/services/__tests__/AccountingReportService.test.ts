/**
 * AccountingReportService classification tests.
 *
 * Verifies that Income Statement, Balance Sheet, Cash Flow, and Inventory
 * Valuation classify accounts by canonical account metadata (category,
 * cashFlowCategory, isInventory) instead of account-code prefix conventions.
 *
 * The chart is seeded with deliberately NON-STANDARD account codes so the
 * assertions prove classification comes from metadata, not the code.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import type { Account } from '../../types/firebase/accounts';

// ── Shared mock store ───────────────────────────────────────
const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

// ── Firebase mock (query/where support for getChart) ─────────
vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === '<=') {
        const dv = docVal[c.field] as { toDate?: () => Date } | number | undefined;
        const cv = c.value as { toDate?: () => Date } | number | undefined;
        const a = (dv && typeof dv === 'object' && 'toDate' in dv) ? dv.toDate!().getTime() : (dv as number);
        const b = (cv && typeof cv === 'object' && 'toDate' in cv) ? cv.toDate!().getTime() : (cv as number);
        if (a > b) return false;
      } else if (c.op === '>=') {
        const dv = docVal[c.field] as { toDate?: () => Date } | number | undefined;
        const cv = c.value as { toDate?: () => Date } | number | undefined;
        const a = (dv && typeof dv === 'object' && 'toDate' in dv) ? dv.toDate!().getTime() : (dv as number);
        const b = (cv && typeof cv === 'object' && 'toDate' in cv) ? cv.toDate!().getTime() : (cv as number);
        if (a < b) return false;
      }
    }
    return true;
  }

  return {
    collection: (_db: unknown, name: string) => {
      if (!mockStore.data[name]) mockStore.data[name] = {};
      return { id: name, col: name, collectionName: name };
    },
    doc: vi.fn((first: unknown, _second?: string, third?: string) => {
      // Real SDK: doc(db, path, id) -> a reference to that exact document.
      // (The previous mock swapped the last two arguments, so every getById()
      // read a random id and could never find a seeded document.)
      if (third !== undefined) return { col: _second, id: third };
      return { col: (first as { collectionName?: string; id: string }).collectionName ?? (first as { id: string }).id, id: genId() };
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
    addDoc: vi.fn(async () => ({ id: genId(), col: '' })),
    updateDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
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
  };

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requirePermission: vi.fn().mockResolvedValue({ userId: 'u1', roleId: 'admin', permissions: [] }) },
}));

// ── Seed helpers (non-standard account codes) ───────────────
function seedAccount(acc: Account) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][acc.id] = {
    ...acc,
    deletedAt: null,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

let counter = 0;
function seedEntry(lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number }>, date = '2026-06-15') {
  if (!mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]) mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {};
  const id = `je-${++counter}`;
  const entryDate = new Date(date);
  mockStore.data[COLLECTIONS.JOURNAL_ENTRIES][id] = {
    id,
    entryNumber: `JE-${String(counter).padStart(4, '0')}`,
    entryDate: { toDate: () => entryDate, valueOf: () => entryDate.getTime() },
    status: 'posted',
    sourceModule: 'general',
    sourceDocumentId: `src-${id}`,
    sourceDocumentType: 'manual',
    description: 'test entry',
    currency: 'SAR',
    lines: lines.map((l, idx) => ({ id: `line-${idx + 1}`, ...l })),
    totalDebit: lines.reduce((s, l) => s + l.debit, 0),
    totalCredit: lines.reduce((s, l) => s + l.credit, 0),
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

function chartAccounts(): Account[] {
  const col = mockStore.data[COLLECTIONS.ACCOUNTS];
  if (!col) return [];
  return Object.values(col).map((d) => {
    const { id, ...rest } = d as any;
    return { ...rest, id } as Account;
  });
}

function seededEntries() {
  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  if (!col) return [];
  return Object.values(col).map((d) => ({
    ...(d as any),
    entryDate: (d as any).entryDate,
  }));
}

// ── Imports (after mocks) ──────────────────────────────────
const { accountingReportService } = await import('../AccountingReportService');
const { accountingService } = await import('../AccountingService');
const { journalService } = await import('../JournalService');

const D = (s: string) => new Date(s);

describe('AccountingReportService — metadata-driven classification (non-standard codes)', () => {
  let jan1: Date;
  let dec31: Date;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    counter = 0;
    vi.clearAllMocks();
    jan1 = D('2026-01-01');
    dec31 = D('2026-12-31');

    // Non-standard codes; classification must come from metadata only.
    seedAccount({ id: 'acc-cash', code: 'CA-1', name: 'Cash', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'current_asset' } as Account);
    seedAccount({ id: 'acc-ar', code: 'RECV', name: 'Receivables', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'current_asset', cashFlowCategory: 'operating' } as Account);
    seedAccount({ id: 'acc-inv', code: 'INVX', name: 'Inventory', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'current_asset', isInventory: true } as Account);
    seedAccount({ id: 'acc-fixed', code: 'FIX-A', name: 'Fixed Assets', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'non_current_asset', cashFlowCategory: 'investing' } as Account);
    seedAccount({ id: 'acc-dep', code: 'ADEP', name: 'Accum Depreciation', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'accum_depreciation' } as Account);
    seedAccount({ id: 'acc-ap', code: 'PAY', name: 'Payables', accountType: 'liability', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'current_liability' } as Account);
    seedAccount({ id: 'acc-loan', code: 'LOAN9', name: 'Long-Term Loan', accountType: 'liability', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'non_current_liability', cashFlowCategory: 'financing' } as Account);
    seedAccount({ id: 'acc-equity', code: 'CAP1', name: 'Capital', accountType: 'equity', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'equity', cashFlowCategory: 'financing' } as Account);
    seedAccount({ id: 'acc-rev', code: 'REV1', name: 'Sales Revenue', accountType: 'revenue', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'revenue', cashFlowCategory: 'operating' } as Account);
    seedAccount({ id: 'acc-cogs', code: 'COGS', name: 'COGS', accountType: 'expense', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'cogs', cashFlowCategory: 'operating' } as Account);
    seedAccount({ id: 'acc-opex', code: 'OPX', name: 'Operating Expense', accountType: 'expense', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'operating_expense', cashFlowCategory: 'operating' } as Account);
    seedAccount({ id: 'acc-otherinc', code: 'OI9', name: 'Other Income', accountType: 'expense', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'other_income' } as Account);
    seedAccount({ id: 'acc-otherexp', code: 'OE9', name: 'Other Expense', accountType: 'expense', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'other_expense' } as Account);

    vi.spyOn(journalService, 'getPostedEntries').mockImplementation(async () => ({ data: seededEntries(), hasMore: false }));
    vi.spyOn(journalService, 'getPostedEntriesByDateRange').mockImplementation(async () => ({ data: seededEntries(), hasMore: false }));
  });

  it('Income Statement classifies revenue, cogs, operating, other by metadata', async () => {
    seedEntry([
      { accountId: 'acc-rev', accountCode: 'REV1', accountName: 'Sales Revenue', debit: 0, credit: 5000 },
      { accountId: 'acc-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 2000, credit: 0 },
      { accountId: 'acc-opex', accountCode: 'OPX', accountName: 'Operating Expense', debit: 1000, credit: 0 },
      { accountId: 'acc-otherinc', accountCode: 'OI9', accountName: 'Other Income', debit: 0, credit: 300 },
      { accountId: 'acc-otherexp', accountCode: 'OE9', accountName: 'Other Expense', debit: 200, credit: 0 },
    ]);

    // entryDate must be within the spied range
    const report = await accountingReportService.getIncomeStatement(D('2026-06-01'), D('2026-06-30'));

    expect(report.totalRevenue).toBe(5000);
    expect(report.revenue.map((l) => l.accountCode)).toContain('REV1');
    expect(report.totalCogs).toBe(2000);
    expect(report.costOfGoodsSold.map((l) => l.accountCode)).toContain('COGS');
    expect(report.totalOperatingExpenses).toBe(1000);
    expect(report.operatingExpenses.map((l) => l.accountCode)).toEqual(['OPX']);
    expect(report.totalOtherIncome).toBe(300);
    expect(report.otherIncome.map((l) => l.accountCode)).toContain('OI9');
    expect(report.totalOtherExpenses).toBe(200);
    expect(report.otherExpenses.map((l) => l.accountCode)).toContain('OE9');
    expect(report.grossProfit).toBe(3000);
    expect(report.netIncome).toBe(2100);
  });

  it('Balance Sheet classifies current/non-current, accum-dep, liabilities, equity by metadata', async () => {
    seedEntry([
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1000, credit: 0 },
      { accountId: 'acc-ar', accountCode: 'RECV', accountName: 'Receivables', debit: 500, credit: 0 },
      { accountId: 'acc-inv', accountCode: 'INVX', accountName: 'Inventory', debit: 300, credit: 0 },
      { accountId: 'acc-fixed', accountCode: 'FIX-A', accountName: 'Fixed Assets', debit: 4000, credit: 0 },
      { accountId: 'acc-dep', accountCode: 'ADEP', accountName: 'Accum Depreciation', debit: 0, credit: 500 },
      { accountId: 'acc-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 700 },
      { accountId: 'acc-loan', accountCode: 'LOAN9', accountName: 'Long-Term Loan', debit: 0, credit: 2000 },
      { accountId: 'acc-equity', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 3000 },
    ]);

    const report = await accountingReportService.getBalanceSheet(D('2026-06-30'));

    const caCodes = report.currentAssets.map((l) => l.accountCode).sort();
    expect(caCodes).toEqual(['CA-1', 'INVX', 'RECV']);
    expect(report.totalCurrentAssets).toBe(1800);

    expect(report.nonCurrentAssets.map((l) => l.accountCode).sort()).toEqual(['ADEP', 'FIX-A']);
    expect(report.totalNonCurrentAssets).toBe(3500); // 4000 + (-500) accum dep
    expect(report.totalAssets).toBe(5300);

    expect(report.currentLiabilities.map((l) => l.accountCode)).toEqual(['PAY']);
    expect(report.totalCurrentLiabilities).toBe(-700);

    expect(report.nonCurrentLiabilities.map((l) => l.accountCode)).toEqual(['LOAN9']);
    expect(report.totalNonCurrentLiabilities).toBe(-2000);

    expect(report.equity.map((l) => l.accountCode)).toEqual(['CAP1']);
    expect(report.totalEquity).toBe(-3000);
  });

  it('Cash Flow classifies operating / investing / financing by metadata only', async () => {
    seedEntry([
      { accountId: 'acc-rev', accountCode: 'REV1', accountName: 'Sales Revenue', debit: 0, credit: 5000 },
      { accountId: 'acc-ar', accountCode: 'RECV', accountName: 'Receivables', debit: 0, credit: 500 },
      { accountId: 'acc-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 2000, credit: 0 },
      { accountId: 'acc-opex', accountCode: 'OPX', accountName: 'Operating Expense', debit: 1000, credit: 0 },
      { accountId: 'acc-fixed', accountCode: 'FIX-A', accountName: 'Fixed Assets', debit: 4000, credit: 800 },
      { accountId: 'acc-loan', accountCode: 'LOAN9', accountName: 'Long-Term Loan', debit: 0, credit: 2000 },
      { accountId: 'acc-equity', accountCode: 'CAP1', accountName: 'Capital', debit: 0, credit: 600 },
    ]);

    const report = await accountingReportService.getCashFlow(D('2026-06-01'), D('2026-06-30'));

    // operating inflows: revenue credits + AR credits (both tagged operating)
    expect(report.operatingInflows.map((l) => l.accountCode).sort()).toEqual(['RECV', 'REV1']);
    expect(report.totalOperatingInflows).toBe(5500);
    // operating outflows: expense accounts tagged operating (cogs + opex)
    expect(report.operatingOutflows.map((l) => l.accountCode).sort()).toEqual(['COGS', 'OPX']);
    expect(report.totalOperatingOutflows).toBe(3000);
    expect(report.netOperatingCashFlow).toBe(2500);

    // investing: fixed assets tagged investing; credit = sale (inflow), debit = purchase (outflow)
    expect(report.investingInflows.map((l) => l.accountCode)).toEqual(['FIX-A']);
    expect(report.totalInvestingInflows).toBe(800);
    expect(report.investingOutflows.map((l) => l.accountCode)).toEqual(['FIX-A']);
    expect(report.totalInvestingOutflows).toBe(4000);
    expect(report.netInvestingCashFlow).toBe(-3200);

    // financing: loan + capital tagged financing; credits = inflows
    expect(report.financingInflows.map((l) => l.accountCode).sort()).toEqual(['CAP1', 'LOAN9']);
    expect(report.totalFinancingInflows).toBe(2600);
    expect(report.totalFinancingOutflows).toBe(0);
    expect(report.netFinancingCashFlow).toBe(2600);

    // other income / other expense accounts have NO cashFlowCategory -> excluded entirely
    expect(report.netCashChange).toBe(1900);
  });

  it('Cash Flow measures real cash movements when cash/bank accounts are configured', async () => {
    // Cash and bank are configured, so the report follows the cash legs.
    mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
      default: {
        id: 'default',
        currency: 'EGP',
        defaultCashAccountId: 'acc-cash',
        defaultBankAccountId: 'acc-bank',
      },
    };
    seedAccount({ id: 'acc-bank', code: 'BANK-1', name: 'Bank', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'current_asset' } as Account);

    // 1. Credit sale: no cash touched.
    seedEntry([
      { accountId: 'acc-ar', accountCode: 'RECV', accountName: 'Receivables', debit: 100, credit: 0 },
      { accountId: 'acc-rev', accountCode: 'REV1', accountName: 'Sales Revenue', debit: 0, credit: 100 },
    ], '2026-06-01');
    // 2. Collection of that receivable: cash in.
    seedEntry([
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 100, credit: 0 },
      { accountId: 'acc-ar', accountCode: 'RECV', accountName: 'Receivables', debit: 0, credit: 100 },
    ], '2026-06-02');
    // 3. Cash sale: cash in.
    seedEntry([
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 50, credit: 0 },
      { accountId: 'acc-rev', accountCode: 'REV1', accountName: 'Sales Revenue', debit: 0, credit: 50 },
    ], '2026-06-03');
    // 4. Supplier payment: cash out.
    seedEntry([
      { accountId: 'acc-ap', accountCode: 'PAY', accountName: 'Payables', debit: 30, credit: 0 },
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 0, credit: 30 },
    ], '2026-06-04');
    // 5. Equipment bought for cash: investing.
    seedEntry([
      { accountId: 'acc-fixed', accountCode: 'FIX-A', accountName: 'Fixed Assets', debit: 200, credit: 0 },
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 0, credit: 200 },
    ], '2026-06-05');
    // 6. Loan received: financing.
    seedEntry([
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 500, credit: 0 },
      { accountId: 'acc-loan', accountCode: 'LOAN9', accountName: 'Long-Term Loan', debit: 0, credit: 500 },
    ], '2026-06-06');
    // 7. Cash -> bank transfer: no net cash movement, excluded.
    seedEntry([
      { accountId: 'acc-bank', accountCode: 'BANK-1', accountName: 'Bank', debit: 20, credit: 0 },
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 0, credit: 20 },
    ], '2026-06-07');

    const report = await accountingReportService.getCashFlow(D('2026-06-01'), D('2026-06-30'));

    // The receivable is collected ONCE: no revenue+AR double count, and the
    // credit sale itself contributes nothing until cash moves. Inflows are
    // attributed to the COUNTERPART accounts that caused the cash.
    expect(report.operatingInflows.map((l) => l.accountCode).sort()).toEqual(['RECV', 'REV1']);
    expect(report.totalOperatingInflows).toBe(150);
    expect(report.operatingOutflows.map((l) => l.accountCode)).toEqual(['PAY']);
    expect(report.totalOperatingOutflows).toBe(30);
    expect(report.netOperatingCashFlow).toBe(120);

    expect(report.totalInvestingOutflows).toBe(200);
    expect(report.netInvestingCashFlow).toBe(-200);
    expect(report.totalFinancingInflows).toBe(500);
    expect(report.netFinancingCashFlow).toBe(500);

    // Reconciles to the actual cash movement: +100 +50 -30 -200 +500.
    expect(report.netCashChange).toBe(420);
  });

  it('does not double count an account whose type and category disagree', async () => {
    // A revenue account explicitly classified as OTHER income used to appear
    // in BOTH the revenue section (accountType filter) and the other-income
    // section (category filter), counting the same amount twice in net income.
    seedAccount({ id: 'acc-misc', code: 'OI-REV', name: 'Misc Income', accountType: 'revenue', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'other_income' } as Account);
    seedEntry([
      { accountId: 'acc-misc', accountCode: 'OI-REV', accountName: 'Misc Income', debit: 0, credit: 400 },
    ]);

    const report = await accountingReportService.getIncomeStatement(D('2026-06-01'), D('2026-06-30'));

    expect(report.revenue.map((l) => l.accountCode)).not.toContain('OI-REV');
    expect(report.otherIncome.map((l) => l.accountCode)).toContain('OI-REV');
    expect(report.totalOtherIncome).toBe(400);
    expect(report.netIncome).toBe(400);
  });

  it('Inventory Valuation selects only accounts tagged isInventory', async () => {    seedEntry([
      { accountId: 'acc-inv', accountCode: 'INVX', accountName: 'Inventory', debit: 300, credit: 0 },
    ]);

    const rows = await accountingReportService.getInventoryValuation();
    expect(rows.map((r) => r.accountCode)).toEqual(['INVX']);
    expect(rows[0].totalValue).toBe(300);
  });

  it('supports user-created accounts with non-standard codes via metadata', async () => {
    // A brand-new account under non-standard code that is a non-current asset.
    seedAccount({ id: 'acc-machine', code: 'M/C-7', name: 'Machine', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true, category: 'non_current_asset', cashFlowCategory: 'investing' } as Account);
    seedEntry([
      { accountId: 'acc-machine', accountCode: 'M/C-7', accountName: 'Machine', debit: 9000, credit: 0 },
    ]);

    const report = await accountingReportService.getBalanceSheet(D('2026-06-30'));
    expect(report.nonCurrentAssets.map((l) => l.accountCode)).toContain('M/C-7');
  });

  it('General Ledger caps rows with a truncated flag on huge ranges (WI-5)', async () => {
    for (let i = 0; i < 2001; i++) {
      seedEntry([
        { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1, credit: 0 },
      ]);
    }
    const { rows, truncated } = await accountingReportService.getGeneralLedger(D('2026-01-01'), D('2026-12-31'));
    expect(truncated).toBe(true);
    expect(rows).toHaveLength(2000);
  });

  it('General Ledger carries the opening balance from before the range', async () => {
    // May movement establishes a 100 debit balance before the June window.
    seedEntry([
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 100, credit: 0 },
      { accountId: 'acc-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 100 },
    ], '2026-05-01');
    seedEntry([
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 50, credit: 0 },
      { accountId: 'acc-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 50 },
    ], '2026-06-05');

    const { rows } = await accountingReportService.getGeneralLedger(D('2026-06-01'), D('2026-06-30'));

    // Only June rows are shown...
    expect(rows).toHaveLength(2);
    // ...but the balance is the account's real running balance (100 + 50), not
    // a window-local 50.
    const cashRow = rows.find((r) => r.accountCode === 'CA-1')!;
    expect(cashRow.balance).toBe(150);
  });

  it('General Ledger is not truncated for small ranges (WI-5)', async () => {    seedEntry([
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 100, credit: 0 },
      { accountId: 'acc-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 100 },
    ]);
    const { rows, truncated } = await accountingReportService.getGeneralLedger(D('2026-01-01'), D('2026-12-31'));
    expect(truncated).toBe(false);
    expect(rows).toHaveLength(2);
  });

  it('reads all journal pages for accounting reports', async () => {
    for (let i = 0; i < 1000; i += 1) {
      seedEntry([
        { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 1, credit: 0 },
        { accountId: 'acc-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 1 },
      ]);
    }
    seedEntry([
      { accountId: 'acc-inv', accountCode: 'INVX', accountName: 'Inventory', debit: 25, credit: 0 },
      { accountId: 'acc-cogs', accountCode: 'COGS', accountName: 'COGS', debit: 25, credit: 0 },
      { accountId: 'acc-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 50 },
    ]);
    const allEntries = seededEntries();
    const pageSpy = vi.mocked(journalService.getPostedEntriesByDateRange);
    pageSpy.mockImplementation(async (_from, _to, params = {}) => {
      if (!params.cursor) {
        return { data: allEntries.slice(0, 1000), hasMore: true, nextCursor: 'page-2' };
      }
      return { data: allEntries.slice(1000), hasMore: false };
    });

    const [trialBalance, incomeStatement, balanceSheet, cashFlow, ledger, inventory] = await Promise.all([
      accountingReportService.getTrialBalance(D('2026-01-01'), D('2026-12-31')),
      accountingReportService.getIncomeStatement(D('2026-01-01'), D('2026-12-31')),
      accountingReportService.getBalanceSheet(D('2026-12-31')),
      accountingReportService.getCashFlow(D('2026-01-01'), D('2026-12-31')),
      accountingReportService.getGeneralLedger(D('2026-01-01'), D('2026-12-31')),
      accountingReportService.getInventoryValuation(),
    ]);

    expect(trialBalance.totalDebit).toBe(1050);
    expect(incomeStatement.totalCogs).toBe(25);
    expect(balanceSheet.totalCurrentAssets).toBe(1025);
    expect(cashFlow).toBeDefined();
    expect(ledger.rows).toHaveLength(2000);
    expect(ledger.truncated).toBe(true);
    expect(inventory[0]?.totalValue).toBe(25);
    expect(pageSpy).toHaveBeenCalledTimes(12);
  });

  it('fails explicitly when journal pagination reaches its safety limit', async () => {
    seedEntry([
      { accountId: 'acc-cash', accountCode: 'CA-1', accountName: 'Cash', debit: 100, credit: 0 },
      { accountId: 'acc-ap', accountCode: 'PAY', accountName: 'Payables', debit: 0, credit: 100 },
    ]);
    let page = 0;
    vi.mocked(journalService.getPostedEntriesByDateRange).mockImplementation(async () => {
      page += 1;
      return { data: seededEntries(), hasMore: true, nextCursor: `page-${page}` };
    });

    await expect(journalService.getAllPostedEntriesByDateRange(D('2026-01-01'), D('2026-12-31'), { pageSize: 1, maxPages: 2 }))
      .rejects.toThrow(/safe read limit/);
  });
});
