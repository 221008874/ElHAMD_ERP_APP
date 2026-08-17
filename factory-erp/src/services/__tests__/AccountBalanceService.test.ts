import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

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
  };
});

const { AccountBalanceService } = await import('../AccountBalanceService');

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
        accounts as any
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
        accounts as any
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
        accounts as any
      );

      const updated = await service.getById('acc-1_period-1');
      expect(updated!.periodDebit).toBe(1500);
      expect(updated!.closingDebit).toBe(1500);
      expect(updated!.netBalance).toBe(1500);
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
});
