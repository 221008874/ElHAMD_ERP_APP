/**
 * JournalService G10 — audit before/after snapshots.
 *
 * Verifies that the journal write paths that already emit audit entries now
 * include changed-field before/after maps (additive only — same action
 * names, same existing keys):
 *
 *   - postEntry: JOURNAL_ENTRY_POSTED with draft → posted (+ periodId).
 *   - reverseEntry: JOURNAL_ENTRY_REVERSED with posted → reversed
 *     (+ reversedByEntryId).
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

// ── Shared mock store ──────────────────────────────────────
const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['accounting:write', 'accounting:post'] as any,
}));

// ── Firebase mock (supports runTransaction + writeBatch) ──
vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  // `==` constraints filter; date-range constraints are ignored (the seeded
  // fp-1 is the only open period, same convention as the postPayment harness).
  function matchesConstraints(docVal: Record<string, unknown>, cs: { field: string; op: string; value: unknown }[]): boolean {
    for (const c of cs) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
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
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (cs.length > 0) {
        entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>, cs));
      }
      return {
        docs: entries.map(([id, d]) => {
          const { id: _id, ...rest } = d;
          return { id, data: () => rest };
        }),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }) => ({ id: genId(), col: colRef.id })),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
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
        commit: async () => { ops.forEach((op) => op()); },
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
      txOps.forEach((op) => op());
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

// ── Imports (after mocks) ──────────────────────────────────
const { JournalService } = await import('../JournalService');

// ── Seed helpers ───────────────────────────────────────────
function seedAccount(id: string, code: string, name: string) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][id] = {
    id, code, name, accountType: 'asset', level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedBase() {
  seedAccount('acc-inv', '1141', 'Inventory');
  seedAccount('acc-ap', '2110', 'Accounts Payable');
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', currency: 'SAR', autoPostEnabled: true,
      defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const s = new Date('2026-01-01');
  const e = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': {
      id: 'fp-1', periodNumber: 'FP-001', name: 'FY 2026',
      startDate: { toDate: () => s, valueOf: () => s.getTime() },
      endDate: { toDate: () => e, valueOf: () => e.getTime() },
      granularity: 'yearly', status: 'open',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}
function seedDraftEntry() {
  const d = new Date('2026-06-15');
  mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {
    'je-1': {
      id: 'je-1', entryNumber: 'JE-0001',
      entryDate: { toDate: () => d, valueOf: () => d.getTime() },
      status: 'draft', sourceModule: 'manual', sourceDocumentId: '', sourceDocumentType: 'manual',
      description: 'Manual adjustment', currency: 'SAR',
      lines: [
        { id: 'line-1', accountId: 'acc-inv', accountCode: '1141', accountName: 'Inventory', debit: 100, credit: 0 },
        { id: 'line-2', accountId: 'acc-ap', accountCode: '2110', accountName: 'AP', debit: 0, credit: 100 },
      ],
      totalDebit: 100, totalCredit: 100,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}
function getAudits(): Record<string, any>[] {
  return Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, any>[];
}

describe('JournalService G10 — audit before/after snapshots', () => {
  let service: JournalService;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    vi.restoreAllMocks();
    seedBase();
    seedDraftEntry();
    service = JournalService.getInstance();
  });

  it('postEntry: JOURNAL_ENTRY_POSTED carries draft → posted (+ periodId)', async () => {
    await service.postEntry('je-1');

    expect(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['je-1']!.status).toBe('posted');
    expect(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['je-1']!.postedBy).toBe('user-1');
    expect(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['je-1']!.postedAt).toBeDefined();

    const posted = getAudits().filter((a) => a.action === 'JOURNAL_ENTRY_POSTED');
    expect(posted).toHaveLength(1);
    // Existing keys intact.
    expect(posted[0]!.details.entryNumber).toBe('JE-0001');
    expect(posted[0]!.details.totalDebit).toBe(100);
    expect(posted[0]!.details.periodId).toBe('fp-1');
    expect(posted[0]!.details.affectedAccounts).toHaveLength(2);
    // Changed-field snapshots.
    expect(posted[0]!.details.before).toEqual({ status: 'draft' });
    expect(posted[0]!.details.after).toEqual({ status: 'posted', periodId: 'fp-1' });
  });

  it('reverseEntry: JOURNAL_ENTRY_REVERSED carries posted → reversed (+ reversedByEntryId)', async () => {
    await service.postEntry('je-1');
    const reversal = await service.reverseEntry('je-1', new Date('2026-06-22'), undefined, 'Duplicate entry');

    // Original marked reversed and linked; reversal lines swapped.
    const original = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['je-1']!;
    expect(original.status).toBe('reversed');
    expect(original.reversedByEntryId).toBe(reversal.id);
    expect(original.reversedBy).toBe('user-1');
    expect(original.reversedAt).toBeDefined();
    expect(original.reversalReason).toBe('Duplicate entry');
    expect(reversal.reversesEntryId).toBe('je-1');
    expect(reversal.postedBy).toBe('user-1');
    expect(reversal.postedAt).toBeDefined();
    expect(reversal.reversalReason).toBe('Duplicate entry');
    expect(reversal.lines[0]).toMatchObject({ debit: 0, credit: 100 });

    const reversed = getAudits().filter((a) => a.action === 'JOURNAL_ENTRY_REVERSED');
    expect(reversed).toHaveLength(1);
    // Existing keys intact.
    expect(reversed[0]!.details.originalEntryNumber).toBe('JE-0001');
    expect(reversed[0]!.details.reversalEntryNumber).toBe(reversal.entryNumber);
    // Changed-field snapshots.
    expect(reversed[0]!.details.before).toEqual({ status: 'posted' });
    expect(reversed[0]!.details.after).toEqual({ status: 'reversed', reversedByEntryId: reversal.id });
  });

  it('no new audit actions are invented on these paths', async () => {
    await service.postEntry('je-1');
    await service.reverseEntry('je-1', new Date('2026-06-22'));

    const actions = new Set(getAudits().map((a) => a.action as string));
    expect(actions).toEqual(new Set(['JOURNAL_ENTRY_POSTED', 'JOURNAL_ENTRY_REVERSED']));
  });
});
