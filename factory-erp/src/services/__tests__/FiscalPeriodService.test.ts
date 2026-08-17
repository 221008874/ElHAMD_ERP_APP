import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['accounting:read', 'accounting:write', 'accounting:post'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockResolvedValue('FP-001'),
  },
}));

vi.mock('../JournalService', () => {
  const journalEntries: Record<string, Record<string, unknown>> = {};
  return {
    journalService: {
      getPostedEntriesByDateRange: vi.fn().mockResolvedValue([]),
      createDraft: vi.fn().mockImplementation(async (data: any) => {
        const id = `je-${++mockStore.docCounter}`;
        journalEntries[id] = { id, ...data, status: 'draft' };
        return journalEntries[id];
      }),
      postEntry: vi.fn().mockImplementation(async (id: string) => {
        const entry = journalEntries[id] ?? { id, entryNumber: 'JE-001', lines: [] };
        entry.status = 'posted';
        return { entry, affectedAccounts: [] };
      }),
    },
  };
});

vi.mock('../AccountBalanceService', () => ({
  accountBalanceService: {
    upsertBalances: vi.fn().mockResolvedValue(undefined),
    getByPeriod: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('../AccountingService', () => ({
  accountingSettingsService: {
    getSettings: vi.fn().mockResolvedValue({
      defaultRetainedEarningsAccountId: 'retained-earnings',
    }),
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
        commit: async () => { ops.forEach(op => op()); },
      };
    }),
  };
});

const { FiscalPeriodService } = await import('../FiscalPeriodService');

function seedPeriod(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.FISCAL_PERIODS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const start = (overrides.startDate as Date) ?? new Date('2026-01-01');
  const end = (overrides.endDate as Date) ?? new Date('2026-01-31');
  mockStore.data[col][id] = {
    id,
    periodNumber: 'FP-001',
    name: 'January 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'monthly',
    status: 'open',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
    // Ensure startDate/endDate always have toDate()
    ...(overrides.startDate ? { startDate: { toDate: () => overrides.startDate as Date, valueOf: () => (overrides.startDate as Date).getTime() } } : {}),
    ...(overrides.endDate ? { endDate: { toDate: () => overrides.endDate as Date, valueOf: () => (overrides.endDate as Date).getTime() } } : {}),
  };
}

describe('FiscalPeriodService', () => {
  let service: InstanceType<typeof FiscalPeriodService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new FiscalPeriodService();
  });

  describe('createPeriod', () => {
    it('should create a period with open status', async () => {
      const period = await service.createPeriod({
        name: 'January 2026',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-01-31'),
        granularity: 'monthly',
      }, 'user-1', 'user@test.com');

      expect(period.name).toBe('January 2026');
      expect(period.status).toBe('open');
      expect(period.granularity).toBe('monthly');
    });

    it('should reject overlapping periods', async () => {
      seedPeriod('p1', {
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-01-31'),
      });

      await expect(service.createPeriod({
        name: 'Mid-Jan',
        startDate: new Date('2026-01-15'),
        endDate: new Date('2026-02-15'),
        granularity: 'monthly',
      }, 'user-1', 'user@test.com')).rejects.toThrow('تداخل');
    });

    it('should reject end before start', async () => {
      await expect(service.createPeriod({
        name: 'Bad',
        startDate: new Date('2026-01-31'),
        endDate: new Date('2026-01-01'),
        granularity: 'monthly',
      }, 'user-1', 'user@test.com')).rejects.toThrow('تاريخ النهاية');
    });

    it('should allow non-overlapping periods', async () => {
      seedPeriod('p1', {
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-01-31'),
      });

      const period = await service.createPeriod({
        name: 'February 2026',
        startDate: new Date('2026-02-01'),
        endDate: new Date('2026-02-28'),
        granularity: 'monthly',
      }, 'user-1', 'user@test.com');

      expect(period.name).toBe('February 2026');
    });
  });

  describe('updatePeriod', () => {
    it('should allow open → closed transition', async () => {
      seedPeriod('p1', { status: 'open' });

      await service.updatePeriod('p1', { status: 'closed' });

      const updated = await service.getById('p1');
      expect(updated!.status).toBe('closed');
    });

    it('should reject open → locked transition', async () => {
      seedPeriod('p1', { status: 'open' });

      await expect(service.updatePeriod('p1', { status: 'locked' }))
        .rejects.toThrow('لا يمكن تغيير الحالة');
    });

    it('should reject locked → any transition', async () => {
      seedPeriod('p1', { status: 'locked' });

      await expect(service.updatePeriod('p1', { status: 'open' }))
        .rejects.toThrow('لا يمكن تغيير الحالة');
      await expect(service.updatePeriod('p1', { status: 'closed' }))
        .rejects.toThrow('لا يمكن تغيير الحالة');
    });

    it('should allow closed → locked', async () => {
      seedPeriod('p1', { status: 'closed' });

      await service.updatePeriod('p1', { status: 'locked' });

      const updated = await service.getById('p1');
      expect(updated!.status).toBe('locked');
    });

    it('should allow closed → open (re-open)', async () => {
      seedPeriod('p1', { status: 'closed' });

      await service.updatePeriod('p1', { status: 'open' });

      const updated = await service.getById('p1');
      expect(updated!.status).toBe('open');
    });
  });

  describe('lockPeriod', () => {
    it('should lock a closed period', async () => {
      seedPeriod('p1', { status: 'closed' });

      await service.lockPeriod('p1', 'user-1');

      const updated = await service.getById('p1');
      expect(updated!.status).toBe('locked');
    });

    it('should reject locking an open period', async () => {
      seedPeriod('p1', { status: 'open' });

      await expect(service.lockPeriod('p1', 'user-1'))
        .rejects.toThrow('يمكن قفل الفترات المغلقة فقط');
    });
  });

  describe('requireOpenPeriod', () => {
    it('should return period when date falls in open range', async () => {
      seedPeriod('p1', {
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-01-31'),
        status: 'open',
      });

      const period = await service.requireOpenPeriod(new Date('2026-01-15'));
      expect(period.id).toBe('p1');
    });

    it('should throw when no open period covers the date', async () => {
      seedPeriod('p1', {
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-01-31'),
        status: 'open',
      });

      await expect(service.requireOpenPeriod(new Date('2026-06-15')))
        .rejects.toThrow('لا توجد فترة محاسبية مفتوحة');
    });
  });
});
