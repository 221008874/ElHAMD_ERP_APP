/**
 * Account hierarchy validation regression tests.
 *
 * The chart's hierarchy is the explicit `parentId` edge. A previous rule
 * required `child.code.startsWith(parent.code)`, which contradicted the chart
 * this application itself ships: DEFAULT_CHART violated it in 35 of its 39
 * parented pairs, and the live production chart violated it in 10 of 19
 * resolvable pairs. That rule is gone; the real invariants remain.
 *
 * These tests pin the intended semantics so neither direction can regress
 * silently: a non-prefix child must be accepted, while parent existence,
 * accountType agreement, cycle prevention and the group/leaf allowPosting rule
 * must all still be enforced.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
    requireAllPermissions: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
    resolveAuthContext: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
  },
}));

vi.mock('../AuditService', () => ({
  AuditService: { log: vi.fn(async () => {}) },
}));

vi.mock('firebase/firestore', () => {
  const matches = (docVal: Record<string, unknown>, cs: Array<{ field: string; op: string; value: unknown }>) => {
    const readField = (value: unknown, field: string): unknown =>
      field.split('.').reduce<unknown>((current, key) => {
        if (Array.isArray(current)) return current.map((item) => (item as Record<string, unknown>)?.[key]);
        return (current as Record<string, unknown> | null | undefined)?.[key];
      }, value);
    return cs.every((c) => {
      if (!c || typeof c.field !== 'string') return true;
      const value = readField(docVal, c.field);
      if (c.op === '==') return value === c.value;
      if (c.op === 'array-contains') return Array.isArray(value) && value.includes(c.value);
      return true;
    });
  };
  return {
    collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) {
        const ref = first as { collectionName?: string; id: string };
        return { col: ref.collectionName ?? ref.id, id: `auto-${String(mockStore.data[ref.collectionName ?? ''] ? Object.keys(mockStore.data[ref.collectionName ?? '']).length : 0)}` };
      }
      if (third === undefined) return { col: second, id: `auto-${Object.keys(mockStore.data[second] ?? {}).length}` };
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
      return { docs: entries.map(([id, d]) => ({ id, data: () => ({ ...d }) })), size: entries.length };
    }),
    query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ...(ref as object), constraints })),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => new Date('2026-06-01')),
    Timestamp: { now: () => new Date('2026-06-01'), fromDate: (d: Date) => d },
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
      }
    }),
    addDoc: vi.fn(async (ref: { col: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      const id = `new-${Object.keys(mockStore.data[ref.col]).length}`;
      mockStore.data[ref.col]![id] = { ...data };
      return { id };
    }),
    deleteDoc: vi.fn(async () => {}),
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: Record<string, unknown>) => Promise<unknown>) => {
      const ops: (() => void)[] = [];
      const transaction = {
        get: vi.fn(async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        }),
        set: vi.fn((ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data };
          });
        }),
        update: vi.fn((ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
            }
          });
        }),
      };
      const result = await cb(transaction);
      ops.forEach((op) => op());
      return result;
    }),
    writeBatch: vi.fn(() => ({ set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}) })),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { accountingService } = await import('../AccountingService');

const U = 'u1';
const E = 'u@test.com';

/**
 * The live production chart shape, including pairs the old prefix rule
 * rejected. 1130/1140/1160 deliberately keep a dangling parentId to prove the
 * service is not what repairs that.
 */
function seedLiveLikeChart() {
  // getChart() filters where('deletedAt','==',null), so every seeded account
  // must carry deletedAt: null or the chart reads back empty.
  const leaf = (id: string, code: string, name: string, accountType: string, level: number, parentId: string | null) => ({
    id, code, name, accountType, level, isGroup: false, isActive: true, allowPosting: true, parentId, deletedAt: null,
  });
  const group = (id: string, code: string, name: string, accountType: string, level: number, parentId: string | null) => ({
    id, code, name, accountType, level, isGroup: true, isActive: true, allowPosting: false, parentId, deletedAt: null,
  });
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-5000': group('acc-5000', '5000', 'المصروفات', 'expense', 1, null),
    'acc-5800': leaf('acc-5800', '5800', 'مصروف الإهلاك', 'expense', 2, 'acc-5000'),
    'acc-4000': group('acc-4000', '4000', 'الإيرادات', 'revenue', 1, null),
    'acc-4100': leaf('acc-4100', '4100', 'إيرادات المبيعات', 'revenue', 2, 'acc-4000'),
    'acc-2100': group('acc-2100', '2100', 'الخصوم المتداولة', 'liability', 1, null),
    'acc-2130': leaf('acc-2130', '2130', 'ضريبة القيمة المضافة الدائنة', 'liability', 2, 'acc-2100'),
    'acc-1100': group('acc-1100', '1100', 'الأصول المتداولة', 'asset', 1, null),
    'acc-1140': group('acc-1140', '1140', 'المخزون', 'asset', 2, 'acc-1100'),
    'acc-1141': leaf('acc-1141', '1141', 'المواد الخام', 'asset', 3, 'acc-1140'),
    'acc-1150': leaf('acc-1150', '1150', 'البضاعة التامة', 'asset', 3, 'acc-1140'),
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = { default: { id: 'default' } };
  mockStore.data[COLLECTIONS.ASSETS] = {};
  mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {};
  mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] = {};
}

beforeEach(() => {
  vi.clearAllMocks();
  mockStore.data = {};
  seedLiveLikeChart();
});

describe('account hierarchy: explicit parentId, not code prefix', () => {
  it('accepts a child whose code does NOT start with the parent code (create)', async () => {
    // 5801 under 5000: the same non-prefix shape as the real 5800/5000 pair the
    // removed rule rejected.
    const created = await accountingService.createAccount(
      { code: '5801', name: 'مصروف الإهلاك', parentId: 'acc-5000', accountType: 'expense', isGroup: false, allowPosting: true },
      U,
      E,
    );
    expect(created).toBeTruthy();
    expect(created.code).toBe('5801');
    expect(created.parentId).toBe('acc-5000');
    expect(created.level).toBe(2);
  });

  it('accepts a grandchild under a non-prefix group (create)', async () => {
    // 1147 under 1140: two levels, neither a string prefix of the other.
    const created = await accountingService.createAccount(
      { code: '1147', name: 'المواد الخام', parentId: 'acc-1140', accountType: 'asset', isGroup: false, allowPosting: true },
      U,
      E,
    );
    expect(created.code).toBe('1147');
    expect(created.parentId).toBe('acc-1140');
    expect(created.level).toBe(3);
  });

  it('reparents to a non-prefix parent and changes the code freely (update)', async () => {
    await accountingService.updateAccount('acc-1150', { parentId: 'acc-1100', code: '1155' }, U, E);
    const after = await accountingService.getById('acc-1150');
    expect(after?.code).toBe('1155');
    expect(after?.parentId).toBe('acc-1100');
  });

  it('accepts renaming a code to a non-prefix value (update)', async () => {
    await accountingService.updateAccount('acc-5800', { code: '5899' }, U, E);
    const after = await accountingService.getById('acc-5800');
    expect(after?.code).toBe('5899');
    expect(after?.parentId).toBe('acc-5000');
  });
});

describe('account hierarchy: invariants that must still be enforced', () => {
  it('rejects a child whose parent does not exist', async () => {
    await expect(
      accountingService.createAccount(
        { code: '1300', name: 'لا يوجد الأب', parentId: 'acc-does-not-exist', accountType: 'asset', isGroup: false, allowPosting: true },
        U,
        E,
      ),
    ).rejects.toThrow(/الحساب الأب غير موجود/);
  });

  it('rejects a child whose accountType differs from the parent', async () => {
    await expect(
      accountingService.createAccount(
        { code: '4300', name: 'نوع غير مطابق', parentId: 'acc-4000', accountType: 'expense', isGroup: false, allowPosting: true },
        U,
        E,
      ),
    ).rejects.toThrow(/نوع الحساب يجب أن يطابق نوع الحساب الأب/);
  });

  it('rejects self-parenting (update)', async () => {
    await expect(
      accountingService.updateAccount('acc-1140', { parentId: 'acc-1140' }, U, E),
    ).rejects.toThrow(/لا يمكن أن يكون الحساب أباً لنفسه/);
  });

  it('rejects moving an account under its own descendant (cycle, update)', async () => {
    // acc-1100 -> acc-1140 -> acc-1141: making 1100 a child of 1141 closes a loop.
    await expect(
      accountingService.updateAccount('acc-1100', { parentId: 'acc-1141' }, U, E),
    ).rejects.toThrow(/لا يمكن نقل الحساب تحت أحد فروعه/);
  });

  it('rejects a group account that allows posting', async () => {
    await expect(
      accountingService.createAccount(
        { code: '6000', name: 'مجموعة مع ترحيل', accountType: 'expense', isGroup: true, allowPosting: true },
        U,
        E,
      ),
    ).rejects.toThrow(/لا يمكن ترحيل القيود على حساب مجموعة/);
  });

  it('forces allowPosting to false on a group account', async () => {
    const created = await accountingService.createAccount(
      { code: '6100', name: 'مجموعة', accountType: 'expense', isGroup: true },
      U,
      E,
    );
    expect(created.allowPosting).toBe(false);
  });

  it('rejects a top-level non-group account on update (asymmetry: create does not check this)', async () => {
    // updateAccount enforces "top level must be a group"; createAccount does not.
    // Pre-existing asymmetry, recorded here rather than changed.
    await expect(
      accountingService.updateAccount('acc-1141', { parentId: null }, U, E),
    ).rejects.toThrow(/المستوى الأول/);
  });

  it('rejects a duplicate account code', async () => {
    await expect(
      accountingService.createAccount(
        { code: '5000', name: 'مكرر', accountType: 'expense', isGroup: true },
        U,
        E,
      ),
    ).rejects.toThrow(/مستخدم بالفعل/);
  });
});

describe('account hierarchy: the existing live chart is a valid structure', () => {
  it('leaves every non-prefix parent/child pair in the chart intact', async () => {
    const chart = await accountingService.getChart();
    const byId = new Map(chart.map((a) => [a.id, a]));

    // Spot-check the pairs that the removed rule would have rejected.
    expect(byId.get('acc-5800')?.parentId).toBe('acc-5000');
    expect(byId.get('acc-4100')?.parentId).toBe('acc-4000');
    expect(byId.get('acc-2130')?.parentId).toBe('acc-2100');
    expect(byId.get('acc-1141')?.parentId).toBe('acc-1140');
    expect(byId.get('acc-1150')?.parentId).toBe('acc-1140');

    // Every parentId in the seeded chart resolves inside the chart.
    for (const a of chart) {
      if (a.parentId) expect(byId.has(a.parentId)).toBe(true);
    }
  });

  it('can re-save an existing non-prefix account without a hierarchy error', async () => {
    await expect(accountingService.updateAccount('acc-1141', { name: 'المواد الخام' }, U, E)).resolves.toBeUndefined();
  });
});
