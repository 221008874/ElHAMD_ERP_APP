import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

// `carryForward` writes through `BaseService.createWithId`, which requires a
// resolvable actor: a business write with no nameable author is refused rather
// than stored with `createdBy: null`.
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    resolveAuthContext: vi.fn(async () => ({
      userId: 'actor-1',
      userEmail: 'actor@test.com',
      roleId: 'admin',
      permissions: [],
    })),
  },
}));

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
      if (third === undefined) {
        return { col: second, id: genId() };
      }
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const colData = mockStore.data[ref.col];
      const docData = colData?.[ref.id];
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
          data: () => {
            const { id: _id, ...rest } = d;
            return rest;
          },
        })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      const entry = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = entry;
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
      const parsedConstraints: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsedConstraints.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsedConstraints };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn((_field: string, _dir?: string) => ({})),
    limit: vi.fn((_n: number) => ({})),
    startAfter: vi.fn((_cursor: unknown) => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => date),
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
      const ops: (() => void)[] = [];
      const transaction = {
        get: vi.fn(async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        }),
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
            }
          });
        },
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
      };
      const result = await fn(transaction);
      ops.forEach(op => op());
      return result;
    }),
  };
});

const { AccountBalanceService } = await import('../AccountBalanceService');

// A fake TransactionContext that reads/writes the in-memory firestore mock.
// This mirrors the TransactionalContextImpl used by runBusinessTransaction
// (ctx.get reads the store; ctx.set/ctx.update write to it immediately in
// memory), so upsertBalances' transaction-context-only path is exercised.
function makeCtx() {
  return {
    userId: 'user-1',
    userEmail: 'user@test.com',
    get: async (ref: { col: string; id: string }) => {
      const docData = mockStore.data[ref.col]?.[ref.id] as
        | Record<string, unknown>
        | undefined;
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    },
    set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    },
    update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = {
          ...mockStore.data[ref.col]![ref.id],
          ...data,
          updatedAt: mockTimestamp,
        };
      }
    },
    query: async () => ({ docs: [], size: 0 }),
    delete: () => {},
    docRef: () => ({ col: '', id: '' }),
    collectionRef: () => ({ id: '', col: '', collectionName: '' }),
    addAuditEntry: () => {},
  } as any;
}

function seedBalance(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNT_BALANCES;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id,
    accountId: 'acc-1',
    accountCode: '1110',
    accountName: 'النقدية',
    periodId: 'period-1',
    openingDebit: 0,
    openingCredit: 0,
    periodDebit: 1000,
    periodCredit: 0,
    closingDebit: 1000,
    closingCredit: 0,
    netBalance: 1000,
    balanceSide: 'debit',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

describe('AccountBalanceService', () => {
  let service: InstanceType<typeof AccountBalanceService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new AccountBalanceService();
  });

  describe('upsertBalances', () => {
    it('should create new balance records when none exist', async () => {
      const accounts = [
        { id: 'acc-1', code: '1110', name: 'النقدية' },
        { id: 'acc-2', code: '4100', name: 'إيرادات المبيعات' },
      ];

      await service.upsertBalances(
        'period-1',
        [
          { accountId: 'acc-1', accountCode: '1110', accountName: 'النقدية', debit: 5000, credit: 0, id: 'l1' } as any,
          { accountId: 'acc-2', accountCode: '4100', accountName: 'إيرادات المبيعات', debit: 0, credit: 5000, id: 'l2' } as any,
        ],
        accounts as any,
        makeCtx(),
      );

      const balances = await service.getByPeriod('period-1');
      expect(balances).toHaveLength(2);

      const cashBal = balances.find(b => b.accountCode === '1110');
      expect(cashBal!.periodDebit).toBe(5000);
      expect(cashBal!.netBalance).toBe(5000);
      expect(cashBal!.balanceSide).toBe('debit');

      const revBal = balances.find(b => b.accountCode === '4100');
      expect(revBal!.periodCredit).toBe(5000);
      expect(revBal!.netBalance).toBe(-5000);
      expect(revBal!.balanceSide).toBe('credit');
    });

    it('should aggregate multiple lines for the same account', async () => {
      const accounts = [{ id: 'acc-1', code: '1110', name: 'النقدية' }];

      await service.upsertBalances(
        'period-1',
        [
          { accountId: 'acc-1', accountCode: '1110', accountName: 'النقدية', debit: 1000, credit: 0, id: 'l1' } as any,
          { accountId: 'acc-1', accountCode: '1110', accountName: 'النقدية', debit: 2000, credit: 0, id: 'l2' } as any,
        ],
        accounts as any,
        makeCtx(),
      );

      const balances = await service.getByPeriod('period-1');
      expect(balances).toHaveLength(1);
      expect(balances[0].periodDebit).toBe(3000);
    });

    it('should update existing balance records', async () => {
      seedBalance('acc-1_period-1', {
        periodDebit: 1000,
        periodCredit: 0,
        closingDebit: 1000,
        closingCredit: 0,
        netBalance: 1000,
      });

      const accounts = [{ id: 'acc-1', code: '1110', name: 'النقدية' }];

      await service.upsertBalances(
        'period-1',
        [
          { accountId: 'acc-1', accountCode: '1110', accountName: 'النقدية', debit: 500, credit: 0, id: 'l1' } as any,
        ],
        accounts as any,
        makeCtx(),
      );

      const updated = await service.getById('acc-1_period-1');
      expect(updated!.periodDebit).toBe(1500);
      expect(updated!.closingDebit).toBe(1500);
      expect(updated!.netBalance).toBe(1500);
    });

    it('should accumulate deltas across sequential posts (no lost updates in the transactional path)', async () => {
      const accounts = [{ id: 'acc-1', code: '1110', name: 'النقدية' }];

      // First post: 1000 debit
      await service.upsertBalances(
        'period-1',
        [{ accountId: 'acc-1', accountCode: '1110', accountName: 'النقدية', debit: 1000, credit: 0, id: 'l1' } as any],
        accounts as any,
        makeCtx(),
      );
      // Second post: 400 credit — reads the committed balance via ctx.get and
      // accumulates, rather than overwriting from a stale snapshot.
      await service.upsertBalances(
        'period-1',
        [{ accountId: 'acc-1', accountCode: '1110', accountName: 'النقدية', debit: 0, credit: 400, id: 'l2' } as any],
        accounts as any,
        makeCtx(),
      );

      const balance = await service.getByAccountAndPeriod('acc-1', 'period-1');
      expect(balance!.periodDebit).toBe(1000);
      expect(balance!.periodCredit).toBe(400);
      expect(balance!.netBalance).toBe(600);
      expect(balance!.balanceSide).toBe('debit');
    });

    it('should read the balance via the transaction context (ctx.get), not the standalone path', async () => {
      const ctx = makeCtx();
      const getSpy = vi.spyOn(ctx, 'get');
      const accounts = [{ id: 'acc-1', code: '1110', name: 'النقدية' }];
      seedBalance('acc-1_period-1', {
        periodDebit: 1000,
        periodCredit: 0,
        closingDebit: 1000,
        closingCredit: 0,
        netBalance: 1000,
      });

      await service.upsertBalances(
        'period-1',
        [{ accountId: 'acc-1', accountCode: '1110', accountName: 'النقدية', debit: 100, credit: 0, id: 'l1' } as any],
        accounts as any,
        ctx,
      );

      // The current balance must be read inside the transaction (ctx.get),
      // never via a standalone getDoc — that read-modify-write race is what
      // the transaction-context-only contract protects against.
      expect(getSpy).toHaveBeenCalled();
      const updated = await service.getByAccountAndPeriod('acc-1', 'period-1');
      expect(updated!.periodDebit).toBe(1100);
    });

    it('uses preloaded transaction snapshots without reading after the caller writes', async () => {
      seedBalance('acc-1_period-1', {
        periodDebit: 1000,
        periodCredit: 0,
        closingDebit: 1000,
        closingCredit: 0,
        netBalance: 1000,
      });

      const ctx = makeCtx();
      const initialSnapshot = await ctx.get({
        col: COLLECTIONS.ACCOUNT_BALANCES,
        id: 'acc-1_period-1',
      });
      const getSpy = vi.fn(async () => {
        throw new Error('transaction read-after-write');
      });
      ctx.get = getSpy;

      await service.upsertBalancesBatch(
        [{ periodId: 'period-1', lines: [
          { accountId: 'acc-1', accountCode: '1110', accountName: 'النقدية', debit: 100, credit: 0, id: 'l1' } as any,
        ] }],
        [{ id: 'acc-1', code: '1110', name: 'النقدية' } as any],
        ctx,
        new Map([['acc-1_period-1', initialSnapshot]]),
      );

      expect(getSpy).not.toHaveBeenCalled();
      const updated = await service.getByAccountAndPeriod('acc-1', 'period-1');
      expect(updated!.periodDebit).toBe(1100);
    });
  });

  describe('getByAccountAndPeriod', () => {
    it('should return balance for specific account and period', async () => {
      seedBalance('acc-1_period-1', { accountId: 'acc-1', periodId: 'period-1' });

      const bal = await service.getByAccountAndPeriod('acc-1', 'period-1');
      expect(bal!.id).toBe('acc-1_period-1');
    });

    it('should return null for non-existent balance', async () => {
      const bal = await service.getByAccountAndPeriod('acc-99', 'period-99');
      expect(bal).toBeNull();
    });
  });

  describe('hasNonZeroBalance', () => {
    it('should return true when account has a balance', async () => {
      seedBalance('acc-1_period-1', { accountId: 'acc-1', netBalance: 5000 });

      const has = await service.hasNonZeroBalance('acc-1');
      expect(has).toBe(true);
    });

    it('should return false when account has zero balance', async () => {
      seedBalance('acc-1_period-1', { accountId: 'acc-1', netBalance: 0 });

      const has = await service.hasNonZeroBalance('acc-1');
      expect(has).toBe(false);
    });

    it('should return false when no balances exist', async () => {
      const has = await service.hasNonZeroBalance('acc-99');
      expect(has).toBe(false);
    });
  });

  describe('getLatestBalance', () => {
    it('should return a balance when one exists', async () => {
      seedBalance('acc-1_period-1', { accountId: 'acc-1', periodId: 'period-1', netBalance: 1000 });

      const latest = await service.getLatestBalance('acc-1');
      expect(latest).not.toBeNull();
      expect(latest!.accountId).toBe('acc-1');
    });

    it('should return null when no balances exist', async () => {
      const latest = await service.getLatestBalance('acc-99');
      expect(latest).toBeNull();
    });
  });

  describe('reconcile', () => {
    function postedEntry(id: string, lines: any[]) {
      return { id, status: 'posted', lines } as any;
    }

    it('returns no mismatches when the cache matches the journals', async () => {
      seedBalance('acc-1_period-1', {
        accountId: 'acc-1', accountCode: '1110', periodId: 'period-1',
        openingDebit: 0, openingCredit: 0,
        periodDebit: 1000, periodCredit: 0,
        closingDebit: 1000, closingCredit: 0, netBalance: 1000,
      });

      const entries = [
        postedEntry('je-1', [
          { accountId: 'acc-1', debit: 400, credit: 0 },
          { accountId: 'acc-2', debit: 0, credit: 400 },
        ]),
        postedEntry('je-2', [
          { accountId: 'acc-1', debit: 600, credit: 0 },
        ]),
      ];

      const mismatches = await service.reconcile('period-1', entries);
      expect(mismatches).toEqual([]);
    });

    it('detects a mismatch when the cache period movement differs from the journals', async () => {
      // Cache says 1000 debit but journals only produce 600 for this account.
      seedBalance('acc-1_period-1', {
        accountId: 'acc-1', accountCode: '1110', periodId: 'period-1',
        openingDebit: 0, openingCredit: 0,
        periodDebit: 1000, periodCredit: 0,
        closingDebit: 1000, closingCredit: 0, netBalance: 1000,
      });

      const entries = [
        postedEntry('je-1', [
          { accountId: 'acc-1', debit: 600, credit: 0 },
          { accountId: 'acc-2', debit: 0, credit: 600 },
        ]),
      ];

      const mismatches = await service.reconcile('period-1', entries);
      expect(mismatches).toHaveLength(1);
      expect(mismatches[0].accountId).toBe('acc-1');
      expect(mismatches[0].expectedPeriodDebit).toBe(600);
      expect(mismatches[0].actualPeriodDebit).toBe(1000);
      expect(mismatches[0].expectedNetBalance).toBe(600);
      expect(mismatches[0].actualNetBalance).toBe(1000);
    });

    it('detects a credit/period mismatch separately from debit', async () => {
      seedBalance('acc-1_period-1', {
        accountId: 'acc-1', accountCode: '1110', periodId: 'period-1',
        openingDebit: 0, openingCredit: 0,
        periodDebit: 1000, periodCredit: 0,
        closingDebit: 1000, closingCredit: 0, netBalance: 1000,
      });

      const entries = [
        postedEntry('je-1', [
          { accountId: 'acc-1', debit: 0, credit: 300 },
          { accountId: 'acc-2', debit: 300, credit: 0 },
        ]),
      ];

      const mismatches = await service.reconcile('period-1', entries);
      expect(mismatches).toHaveLength(1);
      expect(mismatches[0].expectedPeriodCredit).toBe(300);
      expect(mismatches[0].actualPeriodCredit).toBe(0);
      expect(mismatches[0].expectedPeriodDebit).toBe(0);
      expect(mismatches[0].actualPeriodDebit).toBe(1000);
    });

    it('ignores non-posted (draft/reversed) entries', async () => {
      seedBalance('acc-1_period-1', {
        accountId: 'acc-1', accountCode: '1110', periodId: 'period-1',
        openingDebit: 0, openingCredit: 0,
        periodDebit: 0, periodCredit: 0,
        closingDebit: 0, closingCredit: 0, netBalance: 0,
      });

      const entries = [
        { id: 'draft-1', status: 'draft', lines: [{ accountId: 'acc-1', debit: 999, credit: 0 }] },
        { id: 'rev-1', status: 'reversed', lines: [{ accountId: 'acc-1', debit: 888, credit: 0 }] },
      ] as any;

      const mismatches = await service.reconcile('period-1', entries);
      expect(mismatches).toEqual([]);
    });

    it('flags a net balance that is inconsistent with its own opening + movement', async () => {
      // Opening 200 debit + 1000 period debit → expected closing 1200, but
      // the cached closing/net says 1300.
      seedBalance('acc-1_period-1', {
        accountId: 'acc-1', accountCode: '1110', periodId: 'period-1',
        openingDebit: 200, openingCredit: 0,
        periodDebit: 1000, periodCredit: 0,
        closingDebit: 1300, closingCredit: 0, netBalance: 1300,
      });

      const entries = [
        postedEntry('je-1', [
          { accountId: 'acc-1', debit: 1000, credit: 0 },
          { accountId: 'acc-2', debit: 0, credit: 1000 },
        ]),
      ];

      const mismatches = await service.reconcile('period-1', entries);
      expect(mismatches).toHaveLength(1);
      expect(mismatches[0].expectedNetBalance).toBe(1200);
      expect(mismatches[0].actualNetBalance).toBe(1300);
    });

    it('reports no mismatch for an account that has journals but no cached balance is not reported (journals are authoritative)', async () => {
      // No cached balance seeded — the cache simply has nothing to reconcile.
      const entries = [
        postedEntry('je-1', [
          { accountId: 'acc-1', debit: 500, credit: 0 },
        ]),
      ];

      const mismatches = await service.reconcile('period-1', entries);
      expect(mismatches).toEqual([]);
    });
  });

  describe('carryForward', () => {
    it('carries closing balances into the opening of the next period', async () => {
      seedBalance('acc-1_period-1', {
        accountId: 'acc-1', accountCode: '1110', periodId: 'period-1',
        openingDebit: 1000, openingCredit: 0,
        periodDebit: 500, periodCredit: 0,
        closingDebit: 1500, closingCredit: 0, netBalance: 1500,
      });

      await service.carryForward('period-1', 'period-2');

      const next = await service.getByAccountAndPeriod('acc-1', 'period-2');
      expect(next).not.toBeNull();
      expect(next!.openingDebit).toBe(1500);
      expect(next!.openingCredit).toBe(0);
      expect(next!.periodDebit).toBe(0);
      expect(next!.periodCredit).toBe(0);
      expect(next!.closingDebit).toBe(1500);
      expect(next!.netBalance).toBe(1500);
    });

    it('never overwrites a balance the next period already has (idempotent)', async () => {
      seedBalance('acc-1_period-1', {
        accountId: 'acc-1', accountCode: '1110', periodId: 'period-1',
        openingDebit: 1000, openingCredit: 0,
        periodDebit: 500, periodCredit: 0,
        closingDebit: 1500, closingCredit: 0, netBalance: 1500,
      });
      // The next period already carries live figures (e.g. a posting after a
      // first carry-forward): a blind setDoc would wipe them.
      seedBalance('acc-1_period-2', {
        accountId: 'acc-1', accountCode: '1110', periodId: 'period-2',
        openingDebit: 1500, openingCredit: 0,
        periodDebit: 250, periodCredit: 0,
        closingDebit: 1750, closingCredit: 0, netBalance: 1750,
      });

      await service.carryForward('period-1', 'period-2');

      const next = await service.getByAccountAndPeriod('acc-1', 'period-2');
      expect(next!.periodDebit).toBe(250);
      expect(next!.closingDebit).toBe(1750);
    });
  });
});
