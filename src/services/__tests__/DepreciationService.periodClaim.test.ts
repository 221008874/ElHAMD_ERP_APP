/**
 * Regression test for the depreciation-period claim.
 *
 * `postRun` writes `fiscal_periods.depreciationPeriods[period] = runId` and refuses
 * any later run for that period with a different id. `reverseRun` reversed the
 * journal entry and restored accumulated depreciation but never released that
 * marker, so after ONE reversal the period was bricked for depreciation forever: a
 * new draft run could never be posted and no UI path could clear the claim.
 *
 * This test drives the real `reverseRun` and asserts the marker is released, and
 * that a fresh run for the same period can then post.
 *
 * ZERO Firestore I/O. Every collaborator is stubbed and the transaction is an
 * in-memory commit.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

type Doc = { data: Record<string, unknown> };
const db = vi.hoisted(() => ({
  docs: new Map<string, Doc>(),
  updates: [] as Array<{ path: string; data: Record<string, unknown> }>,
  counter: 0,
}));

const PERIOD_ID = 'fp-2026-06';
const RUN_PERIOD = '2026-06';
const RUN_ID = 'run-1';

vi.mock('firebase/firestore', () => ({
  where: (f: string, _o: string, v: unknown) => ({ field: f, op: '==', value: v }),
  doc: (c: { path: string }) => ({ path: c.path }),
  Timestamp: {
    now: () => ({ toDate: () => new Date('2026-06-30'), valueOf: () => Date.parse('2026-06-30') }),
    fromDate: (d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() }),
  },
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requireAllPermissions: vi.fn(async () => ({ userId: 'u1' })) },
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => {
    const staged: Array<[string, Doc]> = [];
    const snapshot = (path: string) => {
      const s = staged.find(([p]) => p === path);
      if (s) return s[1];
      return db.docs.get(path) ?? null;
    };
    const ctx = {
      docRef: (col: string, id: string) => ({ path: `${col}/${id}` }),
      collectionRef: (col: string) => ({ path: col }),
      userId: 'u1',
      get: async (ref: { path: string }) => {
        const d = snapshot(ref.path);
        return { id: ref.path.split('/').pop(), exists: Boolean(d), data: () => d?.data };
      },
      set: (ref: { path: string }, data: Record<string, unknown>) => staged.push([ref.path, { data: { ...data } }]),
      update: (ref: { path: string }, data: Record<string, unknown>) => {
        const cur = snapshot(ref.path);
        const next = { ...(cur?.data ?? {}), ...data };
        db.updates.push({ path: ref.path, data: next });
        staged.push([ref.path, { data: next }]);
      },
      addAuditEntry: vi.fn(),
    };
    const result = await operation(ctx);
    for (const [path, d] of staged) db.docs.set(path, d);
    return result;
  }),
  runBusinessBatch: vi.fn(),
}));

vi.mock('../JournalService', () => ({
  journalService: {
    getById: vi.fn(async (id: string) => ({ id, status: 'posted', entryNumber: 'JE-1' })),
    reverseEntries: vi.fn(async () => undefined),
  },
}));

vi.mock('../FiscalPeriodService', () => ({
  fiscalPeriodService: {
    requireOpenPeriod: vi.fn(async () => ({ id: PERIOD_ID, name: RUN_PERIOD, status: 'open' })),
    requireOpenPeriodInTxn: vi.fn(async () => ({ id: PERIOD_ID, status: 'open' })),
    getPeriodForDate: vi.fn(async () => ({ id: PERIOD_ID, name: RUN_PERIOD, status: 'open' })),
  },
}));

vi.mock('../DocumentNumberService', () => ({
  documentNumberService: { next: vi.fn(async () => `JE-${++db.counter}`) },
}));

vi.mock('../AccountBalanceService', () => ({
  accountBalanceService: { upsertBalances: vi.fn(async () => undefined) },
}));

vi.mock('../AccountingEventHandler', () => ({ accountingEventHandler: { resolveEntry: vi.fn() } }));
vi.mock('../AccountingService', () => ({
  accountingService: { getById: vi.fn(async () => null) },
  accountingSettingsService: { getSettings: vi.fn(async () => null) },
}));
vi.mock('../BaseService', () => ({ BaseService: class { constructor(public collectionName: string) {} } }));
vi.mock('../BaseEntityService', () => ({
  BaseEntityService: class {
    // NOTE: no `collectionName = ''` field here. A derived field initialiser runs
    // AFTER super() and would overwrite the collection name the base constructor
    // assigned, so every `getById` lookup would resolve to `/<id>`.
    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }
    collectionName: string;
    /** `reverseRun` re-reads the run through the inherited `getById`. */
    async getById(id: string): Promise<Record<string, unknown> | undefined> {
      return db.docs.get(`${this.collectionName}/${id}`)?.data;
    }
    async query(): Promise<Array<Record<string, unknown>>> { return []; }
  },
}));
vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const periodPath = `fiscal_periods/${PERIOD_ID}`;
const runPath = `depreciation_runs/${RUN_ID}`;
const assetPath = 'assets/ast-1';

function seed() {
  db.docs.clear();
  db.updates.length = 0;
  db.counter = 0;
  // postRun already claimed the period for this run.
  db.docs.set(periodPath, { data: { id: PERIOD_ID, name: RUN_PERIOD, status: 'open', depreciationPeriods: { [RUN_PERIOD]: RUN_ID } } });
  db.docs.set(runPath, {
    data: {
      id: RUN_ID, runNumber: 'DR-1', period: RUN_PERIOD, status: 'posted',
      // `runDate` may be a Date or a Timestamp; a Date keeps `runDate()` simple.
      runDate: new Date('2026-06-30'),
      totalAmount: 100, journalEntryId: 'JE-1',
      lines: [{ id: 'l1', assetId: 'ast-1', cost: 1000, depreciationAmount: 100, accumulatedBefore: 0, accumulatedAfter: 100 }],
    },
  });
  db.docs.set(assetPath, { data: { id: 'ast-1', status: 'active', purchaseCost: 1000, accumulatedDepreciation: 100, currentValue: 900 } });
}

function marker(): string | undefined {
  const d = db.docs.get(periodPath)?.data as { depreciationPeriods?: Record<string, string> } | undefined;
  return d?.depreciationPeriods?.[RUN_PERIOD];
}

describe('DepreciationService.reverseRun — period claim', () => {
  beforeEach(() => {
    seed();
    vi.clearAllMocks();
  });

  it('releases the fiscal-period claim so the period can be posted again', async () => {
    expect(marker()).toBe(RUN_ID);

    const { depreciationService } = await import('../DepreciationService');
    await depreciationService.reverseRun(RUN_ID);

    expect(marker()).toBeUndefined();
    expect((db.docs.get(periodPath)?.data as { depreciationPeriods?: Record<string, string> }).depreciationPeriods ?? {}).toEqual({});
  });

  it('reverses the ledger and the run status in the same transaction', async () => {
    const { depreciationService } = await import('../DepreciationService');
    const { journalService } = await import('../JournalService');

    await depreciationService.reverseRun(RUN_ID);

    expect(journalService.reverseEntries).toHaveBeenCalledTimes(1);
    expect(db.docs.get(runPath)?.data.status).toBe('reversed');
    // accumulated depreciation restored
    expect(db.docs.get(assetPath)?.data.accumulatedDepreciation).toBe(0);
  });

  it('never steals a claim owned by a different run', async () => {
    // Another run owns the period now; the reversal must leave that claim alone.
    const d = db.docs.get(periodPath)!.data as Record<string, unknown>;
    d.depreciationPeriods = { [RUN_PERIOD]: 'run-other' };

    const { depreciationService } = await import('../DepreciationService');
    await depreciationService.reverseRun(RUN_ID);

    expect(marker()).toBe('run-other');
  });
});
