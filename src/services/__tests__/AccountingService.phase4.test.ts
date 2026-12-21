/**
 * Phase 4 — accounting authorization, classification, usage detection and the
 * delete/deactivate guards.
 *
 * The harness mirrors AccountingService.accountUsages.test.ts (same in-memory
 * Firestore mock, same `matches` constraint evaluator) so the new coverage runs
 * against the same store shape the service actually reads. One deliberate
 * difference: this file also tracks the `payments`, `bank_statements`,
 * `bank_transactions` and `assets` collections, because the Phase 3/4 finding was
 * precisely that `findAccountUsages` never looked at them.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { Permissions } from '../../constants/permissions';

const mockStore = vi.hoisted(() => ({ data: {} as Record<string, Record<string, Record<string, unknown>>> }));
// Exposed so a test can assert on the CONSTRAINTS a query is built with.
const dbQuery = vi.hoisted(() => vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ...(ref as object), constraints })));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

const requirePermission = vi.hoisted(() => vi.fn());
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...a: unknown[]) => requirePermission(...a),
    resolveAuthContext: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
  },
}));

vi.mock('../AuditService', () => ({ AuditService: { log: vi.fn(async () => {}) } }));

vi.mock('firebase/firestore', () => {
  const matches = (docVal: Record<string, unknown>, cs: Array<{ field: string; op: string; value: unknown }>) => {
    const readField = (value: unknown, field: string): unknown => field.split('.').reduce<unknown>((cur, key) => {
      if (Array.isArray(cur)) return cur.map((i) => (i as Record<string, unknown>)?.[key]);
      return (cur as Record<string, unknown> | null | undefined)?.[key];
    }, value);
    return cs.every((c) => {
      if (!c || typeof c.field !== 'string') return true;
      const v = readField(docVal, c.field);
      if (c.op === '==') return v === c.value;
      if (c.op === 'array-contains') return Array.isArray(v) && v.includes(c.value);
      return true;
    });
  };
  return {
    collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) {
        const ref = first as { collectionName?: string; id: string };
        return { col: ref.collectionName ?? ref.id, id: `auto-${Math.random().toString(36).slice(2)}` };
      }
      if (third === undefined) return { col: second, id: `auto-${Math.random().toString(36).slice(2)}` };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as { col?: string; collectionName?: string; constraints?: Array<{ field: string; op: string; value: unknown }> };
      const colName = qObj.col ?? qObj.collectionName ?? '';
      const cs = qObj.constraints ?? [];
      const entries = Object.entries(mockStore.data[colName] ?? {}).filter(([, d]) =>
        matches(d as Record<string, unknown>, cs),
      );
      return { docs: entries.map(([id, d]) => ({ id, exists: () => true, data: () => ({ ...d }) })), size: entries.length };
    }),
    query: dbQuery,
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => new Date()),
    Timestamp: { now: vi.fn(() => new Date()), fromDate: vi.fn((d: Date) => ({ toDate: () => d })) },
  };
});

// Writes are applied to mockStore, exactly as the working harnesses do, so
// assertions about persisted documents (the seeded chart, classification fields,
// the soft-delete stamp) observe real state rather than a no-op spy.
const fakeCtx = () => ({
  userId: 'u1',
  userEmail: 'u@test.com',
  set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
    if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
    mockStore.data[ref.col]![ref.id] = { ...data };
  },
  update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
    if (mockStore.data[ref.col]?.[ref.id]) {
      mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
    }
  },
  delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
  get: vi.fn(async () => ({ exists: () => false, data: () => undefined })),
  docRef: vi.fn((path: string, id: string) => ({ col: path, id })),
  collectionRef: vi.fn((path: string) => ({ id: path, col: path, collectionName: path })),
  addAuditEntry: vi.fn(),
});

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) =>
    operation(fakeCtx())),
  runBusinessBatch: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) =>
    operation(fakeCtx())),
}));

vi.mock('../JournalService', () => ({
  journalService: {
    hasJournalLineReference: vi.fn(async () => false),
    getEntriesBySource: vi.fn(async () => []),
    postEntry: vi.fn(),
  },
  assertValidJournalLines: vi.fn(),
}));

vi.mock('../AccountBalanceService', () => ({
  accountBalanceService: { hasNonZeroBalance: vi.fn(async () => false) },
}));

const { accountingService, AccountingService } = await import('../AccountingService');
const { journalService, assertValidJournalLines } = await import('../JournalService');
const { accountBalanceService } = await import('../AccountBalanceService');

const hasJournalLineReference = journalService.hasJournalLineReference as ReturnType<typeof vi.fn>;
const hasNonZeroBalance = accountBalanceService.hasNonZeroBalance as ReturnType<typeof vi.fn>;

function seedAccount(id: string, extra: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS]![id] = {
    id, code: id.toUpperCase(), name: id, accountType: 'asset', level: 1,
    isGroup: false, isActive: true, allowPosting: true, deletedAt: null, ...extra,
  };
}

function seedDocument(col: string, id: string, data: Record<string, unknown>) {
  seed(col, id, data);
}

function seed(col: string, id: string, data: Record<string, unknown>) {
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = data;
}

/**
 * Seed the real DEFAULT_CHART through the real service, once, on an EMPTY
 * accounts collection (seedDefaultChart refuses a non-empty chart by design).
 * Memoised because the Phase 4 tests assert against many accounts in it.
 */
let seededChart: Record<string, Record<string, unknown>> | null = null;
async function seedChart() {
  if (seededChart) return seededChart;
  mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  await accountingService.seedDefaultChart('u1', 'u@test.com');
  seededChart = mockStore.data[COLLECTIONS.ACCOUNTS]!;
  return seededChart;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockStore.data = {};
  seededChart = null;
  requirePermission.mockResolvedValue({ userId: 'u1', userEmail: 'u@test.com' });
  hasJournalLineReference.mockResolvedValue(false);
  hasNonZeroBalance.mockResolvedValue(false);
  // A valid minimal chart: a level-1 group plus level-2 leaves under it, so the
  // service's own hierarchy invariants (a top-level account must be a group, and
  // a leaf needs a parent) are satisfied by the fixture rather than fought.
  seedAccount('root', { code: '1000', name: 'Root', isGroup: true, allowPosting: false, level: 1 });
  seedAccount('acc-free', { code: '9000', name: 'Free', parentId: 'root', level: 2 });
  seedAccount('acc-cash', { code: '1110', name: 'النقدية', parentId: 'root', level: 2 });
  seed(COLLECTIONS.ACCOUNTING_SETTINGS, 'default', { currency: 'SAR' });
  seed(COLLECTIONS.ROLES, 'admin-role', { name: 'Admin', permissions: ['accounting:write'], isSystem: true, isActive: true });
  seed(COLLECTIONS.ROLES, 'viewer-role', { name: 'Viewer', permissions: ['accounting:read'], isSystem: true, isActive: true });
});

// ═══════════════════════════════════════════════════════════════════════════
// §1 service-layer authorization
// ═══════════════════════════════════════════════════════════════════════════

describe('Phase 4 — AccountingService authorization', () => {
  it('createAccount requires accounting:write', async () => {
    await accountingService.createAccount({ code: '9001', name: 'New', accountType: 'asset', isGroup: true, allowPosting: false }, 'u1', 'u@test.com');
    expect(requirePermission).toHaveBeenCalledWith(Permissions.ACCOUNTING_WRITE);
  });

  it('updateAccount requires accounting:write', async () => {
    await accountingService.updateAccount('acc-free', { name: 'Renamed' }, 'u1', 'u@test.com');
    expect(requirePermission).toHaveBeenCalledWith(Permissions.ACCOUNTING_WRITE);
  });

  it('seedDefaultChart requires accounting:write', async () => {
    await seedChart();
    expect(requirePermission).toHaveBeenCalledWith(Permissions.ACCOUNTING_WRITE);
  });

  it('rejects an unauthenticated createAccount and writes nothing', async () => {
    requirePermission.mockRejectedValue(Object.assign(new Error('User is not authenticated'), { code: 'NOT_AUTHENTICATED' }));
    await expect(
      accountingService.createAccount({ code: '9002', name: 'X', accountType: 'asset', isGroup: true, allowPosting: false }, 'u1', 'u@test.com'),
    ).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' });
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['9002']).toBeUndefined();
  });

  it('rejects a caller without accounting:write on update and seed', async () => {
    requirePermission.mockRejectedValue(new Error('Missing required permission: accounting:write'));
    await expect(accountingService.updateAccount('acc-free', { name: 'X' }, 'u1', 'u@test.com')).rejects.toThrow(/accounting:write/);
    await expect(accountingService.seedDefaultChart('u1', 'u@test.com')).rejects.toThrow(/accounting:write/);
  });

  it('does not gate reads with accounting:write', async () => {
    await accountingService.getChart();
    await accountingService.getPostingAccounts();
    expect(requirePermission).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// §2 / §3 classification correctness
// ═══════════════════════════════════════════════════════════════════════════

describe('Phase 4 — account classification', () => {
  it('5800 is a depreciation EXPENSE, not other_income', async () => {
    const chart = await seedChart();
    const a5800 = Object.values(chart).find((a) => a.code === '5800')!;
    expect(a5800.accountType).toBe('expense');
    // The Phase 3 finding: this was `other_income`, which made
    // getIncomeStatement book the whole charge as income and EXCLUDE it from
    // operating expenses, inflating net income by the full depreciation amount.
    expect(a5800.category).toBe('operating_expense');
    expect(a5800.category).not.toBe('other_income');
  });

  it('5800 matches the resolveCategory fallback an uncategorised expense gets', async () => {
    const chart = await seedChart();
    const expenses = Object.values(chart).filter((a) => a.accountType === 'expense' && !a.isGroup);
    // Every expense account must classify as an EXPENSE-side category. A
    // regression that puts an expense under an income category is caught here
    // without hard-coding a list.
    const incomeSide = new Set(['revenue', 'other_income']);
    for (const acc of expenses) {
      expect(
        incomeSide.has(acc.category as string),
        `expense account ${acc.code} must not be classified as income`,
      ).toBe(false);
    }
  });

  it('5800 keeps a clean name (no debug literal)', async () => {
    const chart = await seedChart();
    const a5800 = Object.values(chart).find((a) => a.code === '5800')!;
    // "cj.Throwhhhd" was reported in the audit as being present in this name.
    // It is not, and the test pins the real value so a regression is visible.
    expect(a5800.name).toBe('مصروف الإهلاك');
    expect(String(a5800.name)).not.toMatch(/Throwhhhd/);
  });

  it('5800 stays OUT of the cash-flow statement (depreciation is non-cash)', async () => {
    const chart = await seedChart();
    const a5800 = Object.values(chart).find((a) => a.code === '5800')!;
    // getCashFlow builds operating OUTFLOWS from `cashFlowCategory === 'operating'
    // && accountType === 'expense'` using debitMap, so tagging it operating would
    // report a non-cash charge as cash leaving the business. Absent is correct.
    // seedDefaultChart persists absent fields as explicit nulls, so the stored value is null.
    expect(a5800.cashFlowCategory).toBeNull();
  });

  it('5900 stays other_expense (a genuinely non-operating disposal loss)', async () => {
    const chart = await seedChart();
    expect(Object.values(chart).find((a) => a.code === '5900')!.category).toBe('other_expense');
  });

  it('createAccount persists category, cashFlowCategory and isInventory', async () => {
    const chart = await seedChart();
    const expensesParent = Object.values(chart).find((a) => a.code === '5000')!;
    await accountingService.createAccount({
      code: '9110', name: 'Depreciation', accountType: 'expense', isGroup: false, allowPosting: true,
      parentId: expensesParent.id,
      category: 'operating_expense', cashFlowCategory: 'investing', isInventory: true,
    }, 'u1', 'u@test.com');
    const created = Object.values(mockStore.data[COLLECTIONS.ACCOUNTS]!).find((a) => a.code === '9110')!;
    expect(created.category).toBe('operating_expense');
    expect(created.cashFlowCategory).toBe('investing');
    expect(created.isInventory).toBe(true);
  });

  it('createAccount leaves unset classifications null (reports fall back by accountType)', async () => {
    const chart = await seedChart();
    const assetsParent = Object.values(chart).find((a) => a.code === '1000')!;
    await accountingService.createAccount({
      code: '9111', name: 'Plain', accountType: 'asset', isGroup: false, allowPosting: true,
      parentId: assetsParent.id,
    }, 'u1', 'u@test.com');
    const created = Object.values(mockStore.data[COLLECTIONS.ACCOUNTS]!).find((a) => a.code === '9111')!;
    expect(created.category).toBeNull();
    expect(created.cashFlowCategory).toBeNull();
    expect(created.isInventory).toBeNull();
  });

  it('updateAccount can change the classification of an existing account', async () => {
    seedAccount('acc-class', { code: '9112', name: 'Classy', parentId: 'root', level: 2 });
    await accountingService.updateAccount('acc-class', { category: 'cogs' }, 'u1', 'u@test.com');
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-class']!.category).toBe('cogs');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// §4 usage detection
// ═══════════════════════════════════════════════════════════════════════════

describe('Phase 4 — findAccountUsages reference coverage', () => {
  it('reports a payment that references the account', async () => {
    seed(COLLECTIONS.PAYMENTS, 'pay-1', { id: 'pay-1', paymentNumber: 'PAY-001', accountId: 'acc-free', deletedAt: null });
    const u = await accountingService.findAccountUsages('acc-free');
    expect(u.documents.join()).toMatch(/دفعة PAY-001/);
  });

  it('reports a bank statement that references the account', async () => {
    seed(COLLECTIONS.BANK_STATEMENTS, 'bs-1', { id: 'bs-1', statementNumber: 'BS-001', bankAccountId: 'acc-free', deletedAt: null });
    const u = await accountingService.findAccountUsages('acc-free');
    expect(u.documents.join()).toMatch(/كشف حساب BS-001/);
  });

  it('reports a bank transaction that references the account', async () => {
    seed(COLLECTIONS.BANK_TRANSACTIONS, 'bt-1', { id: 'bt-1', reference: 'TX-9', bankAccountId: 'acc-free', deletedAt: null });
    const u = await accountingService.findAccountUsages('acc-free');
    expect(u.documents.join()).toMatch(/حركة بنكية TX-9/);
  });

  it('reports a live asset that links the account', async () => {
    seed(COLLECTIONS.ASSETS, 'as-1', { id: 'as-1', assetTag: 'AST-001', name: 'Press', linkedAccountId: 'acc-free', deletedAt: null });
    const u = await accountingService.findAccountUsages('acc-free');
    expect(u.assets).toEqual(['AST-001']);
  });

  it('ignores a SOFT-DELETED asset (it is no longer a live reference)', async () => {
    seed(COLLECTIONS.ASSETS, 'as-2', { id: 'as-2', assetTag: 'AST-OLD', name: 'Retired press', linkedAccountId: 'acc-free', deletedAt: new Date() });
    const u = await accountingService.findAccountUsages('acc-free');
    expect(u.assets).toEqual([]);
  });

  it('still counts a RETIRED asset: it remains on the balance sheet and linked', async () => {
    // `status: 'retired'` is an operational status, not a deletion. Excluding it
    // would permit deleting an account a live asset still points at, which is
    // the dangling-reference outcome the guard exists to prevent.
    seed(COLLECTIONS.ASSETS, 'as-3', { id: 'as-3', assetTag: 'AST-RET', name: 'Retired', linkedAccountId: 'acc-free', status: 'retired', deletedAt: null });
    const u = await accountingService.findAccountUsages('acc-free');
    expect(u.assets).toEqual(['AST-RET']);
  });

  it('ignores a soft-deleted payment', async () => {
    seed(COLLECTIONS.PAYMENTS, 'pay-2', { id: 'pay-2', paymentNumber: 'PAY-OLD', accountId: 'acc-free', deletedAt: new Date() });
    const u = await accountingService.findAccountUsages('acc-free');
    expect(u.documents).toEqual([]);
  });

  it('still reports the settings mapping (unchanged behaviour)', async () => {
    mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!['default'] = { currency: 'SAR', defaultCashAccountId: 'acc-cash' };
    const u = await accountingService.findAccountUsages('acc-cash');
    expect(u.settings.length).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// §5 / §6 deletion and deactivation
// ═══════════════════════════════════════════════════════════════════════════

describe('Phase 4 — deleteAccount refuses every prohibited reference', () => {
  it('refuses a journal-referenced account', async () => {
    hasJournalLineReference.mockResolvedValue(true);
    await expect(accountingService.deleteAccount('acc-free', 'u1', 'u@test.com')).rejects.toThrow(/مرتبط بقيود محاسبية/);
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-free']!.deletedAt).toBeNull();
  });

  it('refuses a payment-referenced account', async () => {
    seed(COLLECTIONS.PAYMENTS, 'pay-1', { id: 'pay-1', paymentNumber: 'PAY-001', accountId: 'acc-free', deletedAt: null });
    await expect(accountingService.deleteAccount('acc-free', 'u1', 'u@test.com')).rejects.toThrow(/PAY-001/);
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-free']!.deletedAt).toBeNull();
  });

  it('refuses a bank-statement-referenced account', async () => {
    seed(COLLECTIONS.BANK_STATEMENTS, 'bs-1', { id: 'bs-1', statementNumber: 'BS-001', bankAccountId: 'acc-free', deletedAt: null });
    await expect(accountingService.deleteAccount('acc-free', 'u1', 'u@test.com')).rejects.toThrow(/BS-001/);
  });

  it('refuses a bank-transaction-referenced account', async () => {
    seed(COLLECTIONS.BANK_TRANSACTIONS, 'bt-1', { id: 'bt-1', reference: 'TX-9', bankAccountId: 'acc-free', deletedAt: null });
    await expect(accountingService.deleteAccount('acc-free', 'u1', 'u@test.com')).rejects.toThrow(/TX-9/);
  });

  it('refuses a live-asset-linked account', async () => {
    seed(COLLECTIONS.ASSETS, 'as-1', { id: 'as-1', assetTag: 'AST-001', linkedAccountId: 'acc-free', deletedAt: null });
    await expect(accountingService.deleteAccount('acc-free', 'u1', 'u@test.com')).rejects.toThrow(/AST-001/);
  });

  it('refuses a non-zero-balance account', async () => {
    hasNonZeroBalance.mockResolvedValue(true);
    await expect(accountingService.deleteAccount('acc-free', 'u1', 'u@test.com')).rejects.toThrow(/أرصدة/);
  });

  it('no longer queries sourceDocumentId, which was never an account id', async () => {
    const getEntriesBySource = journalService.getEntriesBySource as ReturnType<typeof vi.fn>;
    await accountingService.deleteAccount('acc-free', 'u1', 'u@test.com');
    // Phase 3 finding: getEntriesBySource searches `sourceDocumentId` (a business
    // document id). It could only produce a false positive on an id collision.
    expect(getEntriesBySource).not.toHaveBeenCalled();
  });

  it('a soft-deleted payment stops counting as a usage', async () => {
    seedDocument(COLLECTIONS.PAYMENTS, 'pay-live', { accountId: 'acc-cash', deletedAt: null });
    await expect(accountingService.deleteAccount('acc-cash', 'u1', 'u@test.com')).rejects.toThrow();
    // The soft-deleted row must NOT be what blocks it.
    delete mockStore.data[COLLECTIONS.PAYMENTS]!['pay-live'];
    seedDocument(COLLECTIONS.PAYMENTS, 'pay-dead', { accountId: 'acc-cash', deletedAt: new Date() });
    const usages = await accountingService.findAccountUsages('acc-cash');
    expect(usages.documents).toEqual([]);
  });

  it('a LEGACY payment with no deletedAt field still blocks (missing != deleted)', async () => {
    // A Firestore `== null` equality does not match a missing field, so a
    // query-side filter would silently drop pre-soft-delete rows and let a
    // live financial record be deleted out from under itself.
    seedDocument(COLLECTIONS.PAYMENTS, 'pay-legacy', { accountId: 'acc-cash' });
    expect(mockStore.data[COLLECTIONS.PAYMENTS]!['pay-legacy']).not.toHaveProperty('deletedAt');
    const usages = await accountingService.findAccountUsages('acc-cash');
    expect(usages.documents).toHaveLength(1);
    await expect(accountingService.deleteAccount('acc-cash', 'u1', 'u@test.com')).rejects.toThrow();
  });

  it('each reference collection is scanned by its own reference field', async () => {
    seedDocument(COLLECTIONS.PAYMENTS, 'p1', { accountId: 'acc-cash', paymentNumber: 'PAY-1', deletedAt: null });
    seedDocument(COLLECTIONS.BANK_STATEMENTS, 'b1', { bankAccountId: 'acc-cash', statementNumber: 'ST-1', deletedAt: null });
    seedDocument(COLLECTIONS.BANK_TRANSACTIONS, 't1', { bankAccountId: 'acc-cash', reference: 'TX-1', deletedAt: null });
    const usages = await accountingService.findAccountUsages('acc-cash');
    expect(usages.documents).toEqual(
      expect.arrayContaining([expect.stringContaining('PAY-1'), expect.stringContaining('ST-1'), expect.stringContaining('TX-1')]),
    );
  });

  it('the usage queries use a SINGLE equality, so they need no composite index', () => {
    // Two equality fields require a composite that is not deployed (see
    // BaseEntityService.getAllActive); that read fails and reports the account
    // as unused, which is the exact bug this phase closes.
    seedDocument(COLLECTIONS.PAYMENTS, 'p1', { accountId: 'acc-cash', deletedAt: null });
    void accountingService.findAccountUsages('acc-cash');
    for (const call of dbQuery.mock.calls) {
      const constraints = (call[call.length - 1] as Array<{ field: string }>);
      const equalityFields = constraints.filter((c) => 'field' in c).map((c) => c.field);
      expect(equalityFields).not.toContain('deletedAt');
    }
  });

  it('deletes an account with no prohibited usages (existing behaviour preserved)', async () => {
    await accountingService.deleteAccount('acc-free', 'u1', 'u@test.com');
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-free']!.deletedAt).not.toBeNull();
  });
});

describe('Phase 4 — account isActive transition guard', () => {
  it('refuses to deactivate a settings-wired account', async () => {
    mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!['default'] = { currency: 'SAR', defaultCashAccountId: 'acc-cash' };
    await expect(
      accountingService.updateAccount('acc-cash', { isActive: false }, 'u1', 'u@test.com'),
    ).rejects.toThrow(/تعطيل/);
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-cash']!.isActive).toBe(true);
  });

  it('refuses to deactivate an account referenced by a payment', async () => {
    seed(COLLECTIONS.PAYMENTS, 'pay-1', { id: 'pay-1', paymentNumber: 'PAY-001', accountId: 'acc-free', deletedAt: null });
    await expect(
      accountingService.updateAccount('acc-free', { isActive: false }, 'u1', 'u@test.com'),
    ).rejects.toThrow(/PAY-001/);
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-free']!.isActive).toBe(true);
  });

  it('refuses to deactivate a journal-referenced account', async () => {
    hasJournalLineReference.mockResolvedValue(true);
    await expect(
      accountingService.updateAccount('acc-free', { isActive: false }, 'u1', 'u@test.com'),
    ).rejects.toThrow(/مرتبط بقيود محاسبية/);
  });

  it('allows deactivating an unused account', async () => {
    await accountingService.updateAccount('acc-free', { isActive: false }, 'u1', 'u@test.com');
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-free']!.isActive).toBe(false);
  });

  it('allows REACTIVATING an inactive account (reactivation is never blocked)', async () => {
    seedAccount('acc-off', { code: '9220', isActive: false, parentId: 'root', level: 2 });
    await accountingService.updateAccount('acc-off', { isActive: true }, 'u1', 'u@test.com');
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-off']!.isActive).toBe(true);
  });

  it('does not block an unrelated update to an account that has usages', async () => {
    seed(COLLECTIONS.PAYMENTS, 'pay-1', { id: 'pay-1', paymentNumber: 'PAY-001', accountId: 'acc-free', deletedAt: null });
    // Renaming must still work: the guard is on the deactivation TRANSITION only.
    await accountingService.updateAccount('acc-free', { name: 'Renamed' }, 'u1', 'u@test.com');
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-free']!.name).toBe('Renamed');
  });
});
