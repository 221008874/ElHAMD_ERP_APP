/**
 * WI-3: wired-account deletion guard.
 *
 * findAccountUsages reports settings defaults + asset links; deleteAccount
 * hard-blocks while any remain (no override).
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
    resolveAuthContext: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
  },
}));

vi.mock('../AuditService', () => ({
  AuditService: { log: vi.fn(async () => {}) },
}));

vi.mock('firebase/firestore', () => {
  const matches = (docVal: Record<string, unknown>, cs: Array<{ field: string; op: string; value: unknown }>) =>
    cs.every((c) => (c.op === '==' ? docVal[c.field] === c.value : true));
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
      // Plain collection ref (getChart/getAll paths use query() -> same shape).
      const cs = qObj.constraints ?? [];
      const entries = Object.entries(mockStore.data[colName] ?? {}).filter(([, d]) =>
        matches(d as Record<string, unknown>, cs),
      );
      return { docs: entries.map(([id, d]) => ({ id, data: () => ({ ...d }) })), size: entries.length };
    }),
    query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ...(ref as object), constraints })),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => new Date('2026-06-01')),
    Timestamp: { now: () => new Date('2026-06-01'), fromDate: (d: Date) => d },
    setDoc: vi.fn(async () => {}),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
      }
    }),
    addDoc: vi.fn(async () => ({ id: 'new', col: 'x' })),
    deleteDoc: vi.fn(async () => {}),
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: never) => Promise<unknown>) => cb({} as never)),
    writeBatch: vi.fn(() => ({ set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}) })),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { accountingService } = await import('../AccountingService');

function seed() {
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-cash': { id: 'acc-cash', code: '1110', name: 'النقدية', deletedAt: null },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'الموردين', deletedAt: null },
    'acc-free': { id: 'acc-free', code: '9999', name: 'حر', deletedAt: null },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default',
      autoPostEnabled: true,
      currency: 'SAR',
      defaultCashAccountId: 'acc-cash',
      defaultPayablesAccountId: 'acc-ap',
    },
  };
  mockStore.data[COLLECTIONS.ASSETS] = {
    'asset-1': { id: 'asset-1', assetTag: 'ASSET-001', name: 'Compressor', linkedAccountId: 'acc-ap', deletedAt: null },
  };
  mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {};
  mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] = {};
}

beforeEach(() => {
  mockStore.data = {};
  seed();
});

describe('findAccountUsages (WI-3)', () => {
  it('reports settings labels using the account', async () => {
    const u = await accountingService.findAccountUsages('acc-cash');
    expect(u.settings).toContain('حساب النقدية');
    expect(u.assets).toHaveLength(0);
  });

  it('reports asset tags linked to the account', async () => {
    const u = await accountingService.findAccountUsages('acc-ap');
    expect(u.settings).toContain('حساب الموردين (دفع)');
    expect(u.assets).toContain('ASSET-001');
  });

  it('returns empty usages for an unwired account', async () => {
    const u = await accountingService.findAccountUsages('acc-free');
    expect(u).toEqual({ settings: [], assets: [] });
  });
});

describe('deleteAccount hard-block (WI-3)', () => {
  it('refuses a settings-wired account and names the setting', async () => {
    await expect(accountingService.deleteAccount('acc-cash', 'u1', 'u@test.com')).rejects.toThrow(
      /حساب النقدية/,
    );
    // Not soft-deleted.
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-cash']!.deletedAt).toBeNull();
  });

  it('refuses an asset-linked account and names the asset', async () => {
    await expect(accountingService.deleteAccount('acc-ap', 'u1', 'u@test.com')).rejects.toThrow(
      /ASSET-001/,
    );
  });

  it('deletes an unwired account', async () => {
    await accountingService.deleteAccount('acc-free', 'u1', 'u@test.com');
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-free']!.deletedAt).not.toBeNull();
  });
});
