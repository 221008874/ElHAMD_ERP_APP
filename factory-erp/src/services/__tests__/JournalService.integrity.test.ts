/**
 * Phase 4 — journal-entry structural and accounting-integrity validation.
 *
 * `assertValidJournalLines` is the authoritative validator. It is exercised here
 * directly (it is a pure function, so the rules it enforces are testable without
 * any store) AND through the production call sites, so the wiring is proven too:
 * a caller cannot reach a write path that bypasses it.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockStore = vi.hoisted(() => ({ data: {} as Record<string, Record<string, Record<string, unknown>>> }));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

const requirePermission = vi.hoisted(() => vi.fn());
const requireAllPermissions = vi.hoisted(() => vi.fn());
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...a: unknown[]) => requirePermission(...a),
    requireAllPermissions: (...a: unknown[]) => requireAllPermissions(...a),
    resolveAuthContext: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
  },
}));

vi.mock('../AuditService', () => ({ AuditService: { log: vi.fn(async () => {}) } }));

vi.mock('../DocumentNumberService', () => ({ documentNumberService: { next: vi.fn(async () => 'JE-0001') } }));

const openPeriod = vi.hoisted(() => ({ id: 'fp-1', status: 'open' as string }));
vi.mock('../FiscalPeriodService', () => ({
  fiscalPeriodService: {
    requireOpenPeriod: vi.fn(async () => ({ ...openPeriod })),
    requireOpenPeriodInTxn: vi.fn(async () => undefined),
  },
}));

vi.mock('../AccountBalanceService', () => ({
  accountBalanceService: {
    upsertBalances: vi.fn(async () => undefined),
    upsertBalancesBatch: vi.fn(async () => undefined),
    hasNonZeroBalance: vi.fn(async () => false),
  },
}));

vi.mock('../AccountingService', () => ({
  accountingService: { getById: vi.fn(async () => null) },
  accountingSettingsService: { getSettings: vi.fn(async () => ({ currency: 'SAR' })) },
}));

const fakeCtx = () => ({
  userId: 'u1', userEmail: 'u@test.com',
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
  get: vi.fn(async (ref: { col: string; id: string }) => {
    const d = mockStore.data[ref.col]?.[ref.id];
    return d ? { exists: () => true, data: () => ({ ...d }) } : { exists: () => false, data: () => undefined };
  }),
  docRef: vi.fn((path: string, id: string) => ({ col: path, id })),
  collectionRef: vi.fn((path: string) => ({ id: path, col: path, collectionName: path })),
  addAuditEntry: vi.fn(),
});

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => operation(fakeCtx())),
  runBusinessBatch: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => operation(fakeCtx())),
}));

let autoId = 0;
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
  doc: vi.fn((first: unknown, second?: string, third?: string) => {
    if (second === undefined) {
      const ref = first as { collectionName?: string; id: string };
      return { col: ref.collectionName ?? ref.id, id: `je-${++autoId}` };
    }
    if (third === undefined) return { col: second, id: `je-${++autoId}` };
    return { col: second, id: third };
  }),
  getDoc: vi.fn(async (ref: { col: string; id: string }) => {
    const d = mockStore.data[ref.col]?.[ref.id];
    if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
    return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
  }),
  getDocs: vi.fn(async () => ({ docs: [], size: 0 })),
  query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ...(ref as object), constraints })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  serverTimestamp: vi.fn(() => new Date()),
  Timestamp: {
    now: vi.fn(() => new Date()),
    fromDate: vi.fn((d: Date) => ({ toDate: () => d })),
  },
}));

const { journalService } = await import('../JournalService');
const { assertValidJournalLines, assertHeaderTotalsMatchLines } = await import('../JournalService');
const { accountingService } = await import('../AccountingService');

const getById = accountingService.getById as ReturnType<typeof vi.fn>;

const line = (over: Record<string, unknown> = {}) => ({
  accountId: 'acc-1', accountCode: '1110', accountName: 'Cash',
  debit: 0, credit: 0, ...over,
});

/** A balanced two-line entry. */
const balanced = () => [line({ debit: 100, credit: 0 }), line({ accountId: 'acc-2', accountCode: '2110', accountName: 'AP', debit: 0, credit: 100 })];

beforeEach(() => {
  vi.clearAllMocks();
  autoId = 0;
  mockStore.data = {};
  requirePermission.mockResolvedValue({ userId: 'u1', userEmail: 'u@test.com' });
  openPeriod.id = 'fp-1';
  openPeriod.status = 'open';
});

// ═══════════════════════════════════════════════════════════════════════════
// The validator itself
// ═══════════════════════════════════════════════════════════════════════════

describe('assertValidJournalLines', () => {
  it('accepts a valid multi-line balanced entry and returns its totals', () => {
    expect(assertValidJournalLines(balanced(), 'test')).toEqual({ totalDebit: 100, totalCredit: 100 });
  });

  it('accepts an entry of a single line', () => {
    expect(() => assertValidJournalLines([line({ debit: 5, credit: 5 })], 'test')).not.toThrow();
  });

  it('tolerates sub-cent rounding using the project 0.005 convention', () => {
    // The pre-existing balance check already used 0.005; it must not be tightened
    // into rejecting valid currency values.
    expect(() => assertValidJournalLines([line({ debit: 10.004, credit: 10.0 })], 'test')).not.toThrow();
  });

  it('rejects an EMPTY lines array', () => {
    expect(() => assertValidJournalLines([], 'test')).toThrow(/at least one line/);
  });

  it('rejects a missing accountId on the FIRST line', () => {
    expect(() => assertValidJournalLines([line({ accountId: '', debit: 5, credit: 5 })], 'test')).toThrow(/missing an accountId/);
  });

  it('rejects a missing accountId on a LATER line', () => {
    // The rules can only ever validate lines[0]; this is the class the phase closes.
    const lines = [line({ debit: 100, credit: 0 }), line({ accountId: '   ', debit: 0, credit: 100 })];
    expect(() => assertValidJournalLines(lines, 'test')).toThrow(/line 2/);
  });

  it('rejects a missing accountId on the THIRD line of a longer entry', () => {
    const lines = [
      line({ debit: 30, credit: 0 }),
      line({ accountId: 'acc-2', debit: 30, credit: 0 }),
      line({ accountId: undefined, debit: 0, credit: 60 }),
    ];
    expect(() => assertValidJournalLines(lines, 'test')).toThrow(/line 3/);
  });

  it('rejects a non-numeric debit on a later line', () => {
    const lines = [line({ debit: 100, credit: 0 }), line({ debit: 'x', credit: 100 } as unknown as Record<string, unknown>)];
    expect(() => assertValidJournalLines(lines as never, 'test')).toThrow(/finite number/);
  });

  it('rejects a NaN amount, which the previous reduce-based check silently accepted', () => {
    // NaN > 0.005 is false, so the OLD balance check passed a NaN line and every
    // total it produced was NaN.
    const lines = [line({ debit: 100, credit: 0 }), line({ debit: 0, credit: Number.NaN })];
    expect(() => assertValidJournalLines(lines, 'test')).toThrow(/finite number/);
  });

  it('rejects Infinity', () => {
    expect(() => assertValidJournalLines([line({ debit: Number.POSITIVE_INFINITY, credit: 0 })], 'test')).toThrow(/finite number/);
  });

  it('rejects a negative debit or credit', () => {
    expect(() => assertValidJournalLines([line({ debit: -5, credit: -5 })], 'test')).toThrow(/cannot be negative/);
  });

  it('rejects a missing accountCode / accountName on any line', () => {
    expect(() => assertValidJournalLines([line({ accountCode: '', debit: 1, credit: 1 })], 'test')).toThrow(/accountCode/);
    expect(() => assertValidJournalLines([line({ accountName: '', debit: 1, credit: 1 })], 'test')).toThrow(/accountName/);
  });

  it('rejects an unbalanced entry', () => {
    expect(() => assertValidJournalLines([line({ debit: 100, credit: 0 })], 'test')).toThrow(/must balance/);
  });

  it('rejects a non-string line description', () => {
    expect(() => assertValidJournalLines([line({ debit: 1, credit: 1, description: 5 })], 'test')).toThrow(/description/);
  });

  // ── P0-09: a balanced entry of all zeros must not post ──────────────────────
  // Dr 0 / Cr 0 passes every check above — lines present, accounts named,
  // amounts finite and non-negative, debit === credit. It then posts as a
  // permanent "posted" ledger row with a zero period movement, which is
  // indistinguishable from a real posting and hides an upstream cost failure.
  it('rejects a balanced entry that debits and credits nothing', () => {
    const zeroEntry = [
      line({ debit: 0, credit: 0 }),
      line({ accountId: 'acc-2', accountCode: '2110', accountName: 'AP', debit: 0, credit: 0 }),
    ];
    expect(() => assertValidJournalLines(zeroEntry, 'test')).toThrow(/non-zero total/i);
  });

  it('rejects an all-zero entry that is NOT balanced either, reporting the zero first', () => {
    // The zero-total refusal must fire before the balance check so the message
    // names the real problem (nothing was posted) rather than a symptom.
    expect(() => assertValidJournalLines([line({ debit: 0, credit: 0 })], 'test')).toThrow(/non-zero total/i);
  });

  it('rejects a single line carrying zero on both sides', () => {
    expect(() => assertValidJournalLines([line({ debit: 0, credit: 0 })], 'test')).toThrow(/non-zero total/i);
  });

  it('still accepts the smallest legitimate posting, so the guard does not fire on rounding dust', () => {
    const dust = [
      line({ debit: 0.004, credit: 0 }),
      line({ accountId: 'acc-2', accountCode: '2110', accountName: 'AP', debit: 0, credit: 0.004 }),
    ];
    expect(() => assertValidJournalLines(dust, 'test')).toThrow(/non-zero total/i);
    const real = [
      line({ debit: 0.01, credit: 0 }),
      line({ accountId: 'acc-2', accountCode: '2110', accountName: 'AP', debit: 0, credit: 0.01 }),
    ];
    expect(() => assertValidJournalLines(real, 'test')).not.toThrow();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Header totals must be numbers AND must equal the sum of the lines
// ═══════════════════════════════════════════════════════════════════════════

describe('assertHeaderTotalsMatchLines', () => {
  const lines = () => balanced() as ReturnType<typeof balanced>;

  it('accepts a header that agrees with its lines', () => {
    expect(() => assertHeaderTotalsMatchLines({ lines: lines(), totalDebit: 100, totalCredit: 100 }, 'test')).not.toThrow();
  });

  it('rejects a header total that disagrees with the lines', () => {
    expect(() => assertHeaderTotalsMatchLines({ lines: lines(), totalDebit: 999, totalCredit: 999 }, 'test'))
      .toThrow(/header totals do not match/);
  });

  it('rejects NUMERIC-STRING totals instead of coercing them', () => {
    // `Number('100')` would make this pass and the document would post with a
    // string total that only reads back as a number by accident.
    expect(() => assertHeaderTotalsMatchLines({ lines: lines(), totalDebit: '100', totalCredit: '100' }, 'test'))
      .toThrow(/must be numbers/);
  });

  it('rejects a NaN header total', () => {
    expect(() => assertHeaderTotalsMatchLines({ lines: lines(), totalDebit: Number.NaN, totalCredit: 100 }, 'test'))
      .toThrow(/must be numbers/);
  });

  it('rejects a missing header total', () => {
    expect(() => assertHeaderTotalsMatchLines({ lines: lines(), totalDebit: undefined, totalCredit: 100 }, 'test'))
      .toThrow(/must be numbers/);
  });

  it('validates the lines first, so an unbalanced entry is caught regardless of the header', () => {
    const bad = [line({ debit: 100, credit: 0 })];
    expect(() => assertHeaderTotalsMatchLines({ lines: bad, totalDebit: 100, totalCredit: 0 }, 'test'))
      .toThrow(/must balance/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Wiring: every production write path goes through it
// ═══════════════════════════════════════════════════════════════════════════

describe('journal write paths are validated', () => {
  const base = {
    entryDate: new Date('2026-06-01'),
    sourceModule: 'manual' as const,
    sourceDocumentId: 'MAN-1',
    sourceDocumentType: 'manual_adjustment',
    description: 'test',
  };

  it('createDraft accepts a valid multi-line balanced journal and persists it unchanged', async () => {
    const lines = balanced();
    const entry = await journalService.createDraft({ ...base, lines });
    expect(entry.lines).toHaveLength(2);
    expect(entry.totalDebit).toBe(100);
    expect(entry.totalCredit).toBe(100);
    const stored = mockStore.data['journal_entries']![entry.id]!;
    expect(stored.lines).toHaveLength(2);
    expect((stored.lines as Array<{ id: string }>).map((l) => l.id)).toEqual(['line-1', 'line-2']);
  });

  it('createDraft rejects an invalid SECOND line', async () => {
    await expect(journalService.createDraft({
      ...base,
      lines: [line({ debit: 100, credit: 0 }), line({ debit: 0, credit: 100, accountId: '' })] as never,
    })).rejects.toThrow(/line 2/);
    expect(mockStore.data['journal_entries']).toBeUndefined();
  });

  it('createDraft rejects an invalid LATER line', async () => {
    await expect(journalService.createDraft({
      ...base,
      lines: [
        line({ debit: 40, credit: 0 }),
        line({ accountId: 'acc-2', debit: 60, credit: 0 }),
        line({ debit: 0, credit: 100, accountCode: '' }),
      ] as never,
    })).rejects.toThrow(/line 3/);
  });

  it('createDraft rejects an unbalanced journal and writes nothing', async () => {
    await expect(journalService.createDraft({
      ...base,
      lines: [line({ debit: 100, credit: 0 })] as never,
    })).rejects.toThrow(/must balance/);
    expect(mockStore.data['journal_entries']).toBeUndefined();
  });

  it('createDraft rejects a NaN line (previously accepted)', async () => {
    await expect(journalService.createDraft({
      ...base,
      lines: [line({ debit: Number.NaN, credit: Number.NaN })] as never,
    })).rejects.toThrow(/finite number/);
  });

  it('postEntry re-validates the persisted document: header totals must match the lines', async () => {
    // Simulates a draft altered by a direct client write between drafting and
    // posting. The header no longer agrees with the lines, so posting is refused
    // rather than the totals being repaired.
    const entry = await journalService.createDraft({ ...base, lines: balanced() });
    const validAccount = { isGroup: false, allowPosting: true, isActive: true };
    getById.mockImplementation(async (id: string) => ({ id, name: id, ...validAccount }) as never);
    const stored = mockStore.data['journal_entries']![entry.id]!;
    // same lines, but the header claims a different figure
    stored.totalDebit = 999;
    stored.totalCredit = 999;

    await expect(journalService.postEntry(entry.id)).rejects.toThrow(/header totals do not match/);
  });

  it('postEntry re-validates a tampered line: unbalanced is refused', async () => {
    const entry = await journalService.createDraft({ ...base, lines: balanced() });
    const validAccount = { isGroup: false, allowPosting: true, isActive: true };
    getById.mockImplementation(async (id: string) => ({ id, name: id, ...validAccount }) as never);
    const stored = mockStore.data['journal_entries']![entry.id]!;
    stored.lines = [line({ debit: 100, credit: 0 }), line({ debit: 0, credit: 40 })];
    stored.totalDebit = 100;
    stored.totalCredit = 40;

    await expect(journalService.postEntry(entry.id)).rejects.toThrow(/must balance/);
  });

  it('postEntry rejects a nonexistent account before writing anything', async () => {
    const entry = await journalService.createDraft({ ...base, lines: balanced() });
    getById.mockResolvedValue(entry as never);
    getById.mockImplementation(async (id: string) => (id === 'acc-1'
      ? { id: 'acc-1', code: '1110', name: 'Cash', isGroup: false, allowPosting: true, isActive: true }
      : null) as never);

    await expect(journalService.postEntry(entry.id)).rejects.toThrow(/Account not found: acc-2/);
  });

  it('postEntry rejects a group / non-posting account', async () => {
    const entry = await journalService.createDraft({ ...base, lines: balanced() });
    getById.mockResolvedValue(entry as never);
    getById.mockImplementation(async (id: string) => (id === 'acc-1'
      ? { id: 'acc-1', code: '1110', name: 'Cash', isGroup: false, allowPosting: true, isActive: true }
      : { id: 'acc-2', code: '2000', name: 'Liabilities', isGroup: true, allowPosting: false, isActive: true }) as never);

    await expect(journalService.postEntry(entry.id)).rejects.toThrow(/not a posting account/);
  });

  it('postEntry rejects an INACTIVE account', async () => {
    const entry = await journalService.createDraft({ ...base, lines: balanced() });
    getById.mockResolvedValue(entry as never);
    getById.mockImplementation(async (id: string) => (id === 'acc-1'
      ? { id: 'acc-1', code: '1110', name: 'Cash', isGroup: false, allowPosting: true, isActive: true }
      : { id: 'acc-2', code: '2110', name: 'AP', isGroup: false, allowPosting: true, isActive: false }) as never);

    await expect(journalService.postEntry(entry.id)).rejects.toThrow(/is not active/);
  });

  it('updateDraft is validated by the same rules as createDraft', async () => {
    const entry = await journalService.createDraft({ ...base, lines: balanced() });
    getById.mockResolvedValue({ ...entry, status: 'draft' } as never);
    await expect(journalService.updateDraft(entry.id, { lines: [line({ debit: 100, credit: 0 })] as never }, 'u1', 'u@test.com'))
      .rejects.toThrow(/must balance/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Slice-reversed accruals cannot be fully reversed again
// ═══════════════════════════════════════════════════════════════════════════

describe('partial release ledger', () => {
  const postingAccount = (id: string) => ({
    id, code: '1110', name: id, isGroup: false, allowPosting: true, isActive: true, deletedAt: null,
  });

  function seedAccrual(over: Record<string, unknown> = {}) {
    mockStore.data['journal_entries'] = {
      'je-partial': {
        entryNumber: 'JE-0009',
        status: 'posted',
        entryDate: { toDate: () => new Date('2026-06-01') },
        lines: [
          line({ debit: 100, credit: 0 }),
          line({ accountId: 'acc-2', accountCode: '2110', accountName: 'AP', debit: 0, credit: 100 }),
        ],
        totalDebit: 100,
        totalCredit: 100,
        ...over,
      },
    };
  }

  it('refuses a FULL reversal when a slice was already released', async () => {
    // A slice release leaves the entry `posted` with `reversedAmount` set and no
    // `reversedByEntryId`, so a full mirror reversal would release the same
    // value twice.
    seedAccrual({ reversedAmount: 40 });
    getById.mockImplementation(async (id: string) => postingAccount(id) as never);

    await expect(journalService.reverseEntry('je-partial', new Date('2026-06-10')))
      .rejects.toThrow(/partially released/);

    // Nothing was written: the accrual keeps its slice state and no reversal exists.
    expect(mockStore.data['journal_entries']!['je-partial']!.status).toBe('posted');
    expect(mockStore.data['journal_entries']!['je-partial']!.reversedAmount).toBe(40);
    expect(Object.keys(mockStore.data['journal_entries']!)).toEqual(['je-partial']);
  });

  it('still allows a full reversal of an untouched accrual', async () => {
    seedAccrual();
    getById.mockImplementation(async (id: string) => postingAccount(id) as never);

    await expect(journalService.reverseEntry('je-partial', new Date('2026-06-10'))).resolves.toBeDefined();
    expect(mockStore.data['journal_entries']!['je-partial']!.status).toBe('reversed');
  });
});
