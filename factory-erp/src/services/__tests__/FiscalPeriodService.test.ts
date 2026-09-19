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
      getPostedEntriesByDateRange: vi.fn().mockResolvedValue({ data: [], hasMore: false }),
      getPostedEntriesByDateRangeSimple: vi.fn().mockResolvedValue([]),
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
    getSettings: vi.fn().mockResolvedValue(undefined),
  },
  accountingService: {
    getById: vi.fn(),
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
const { journalService } = await import('../JournalService');
const { accountingService, accountingSettingsService } = await import('../AccountingService');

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

function seedAccount(id: string, code: string, name: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, code, name, accountType: 'equity', level: 2,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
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
    // accountService.getById reads the seeded ACCOUNTS collection like the real service
    vi.mocked(accountingService.getById).mockImplementation(async (id: string) => {
      const acc = mockStore.data[COLLECTIONS.ACCOUNTS]?.[id] as Record<string, unknown> | undefined;
      return acc ? ({ id, ...acc } as any) : null;
    });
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

  describe('requireOpenPeriodInTxn', () => {
    function makeCtx() {
      return {
        docRef: (col: string, id: string) => ({ col, id }),
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { exists: () => false, data: () => undefined };
          return { exists: () => true, data: () => ({ ...d }) };
        },
      } as any;
    }

    it('passes when the period is still open inside the transaction', async () => {
      seedPeriod('p1', {
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-01-31'),
        status: 'open',
      });

      await expect(
        service.requireOpenPeriodInTxn(makeCtx(), { id: 'p1' }, new Date('2026-01-15')),
      ).resolves.toBeUndefined();
    });

    it('throws when the period was closed between the pre-check and the transaction', async () => {
      seedPeriod('p1', {
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-01-31'),
        status: 'closed',
      });

      await expect(
        service.requireOpenPeriodInTxn(makeCtx(), { id: 'p1' }, new Date('2026-01-15')),
      ).rejects.toThrow(/was just closed\/locked/);
    });

    it('throws when the period no longer exists', async () => {
      await expect(
        service.requireOpenPeriodInTxn(makeCtx(), { id: 'gone' }, new Date('2026-01-15')),
      ).rejects.toThrow(/no longer exists/);
    });

    it('throws when the period no longer covers the posting date', async () => {
      seedPeriod('p1', {
        startDate: new Date('2026-02-01'),
        endDate: new Date('2026-02-28'),
        status: 'open',
      });

      await expect(
        service.requireOpenPeriodInTxn(makeCtx(), { id: 'p1' }, new Date('2026-01-15')),
      ).rejects.toThrow(/no longer covers/);
    });
  });

  describe('closePeriod', () => {
    const journalLines = (entry: any) => (entry as any).lines;

    function seedPostedEntry(id: string, lines: any[], date = new Date('2026-01-15')) {
      const col = COLLECTIONS.JOURNAL_ENTRIES;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col][id] = {
        id,
        entryDate: { toDate: () => date, valueOf: () => date.getTime() },
        status: 'posted',
        lines,
        createdAt: mockTimestamp,
        updatedAt: mockTimestamp,
      };
      return mockStore.data[col][id];
    }

    function setupNetIncome(revenue: number, expense: number) {
      const entries = [
        seedPostedEntry('je-sales', [
          { accountId: 'rev-1', accountCode: '4100', accountName: 'إيرادات المبيعات', debit: 0, credit: revenue },
        ]),
        seedPostedEntry('je-exp', [
          { accountId: 'exp-1', accountCode: '5100', accountName: 'المصروفات', debit: expense, credit: 0 },
        ]),
      ];
      vi.mocked(journalService.getPostedEntriesByDateRange).mockResolvedValue({ data: entries, hasMore: false } as any);
      vi.mocked(journalService.getPostedEntriesByDateRangeSimple).mockResolvedValue(entries as any);
    }

    it('uses the configured default retained earnings account metadata', async () => {
      seedPeriod('p1');
      seedAccount('re-1', '3200', 'الأرباح المحتجزة');
      vi.mocked(accountingSettingsService.getSettings).mockResolvedValue({
        defaultRetainedEarningsAccountId: 're-1',
      } as any);
      setupNetIncome(1000, 600);

      const entryId = await service.closePeriod('p1', 'user-1', 'user@test.com');

      const draft = vi.mocked(journalService.createDraft).mock.calls[0][0] as any;
      const reLine = journalLines(draft).find((l: any) => l.accountId === 're-1');
      expect(reLine).toBeDefined();
      expect(reLine.accountCode).toBe('3200');
      expect(reLine.accountName).toBe('الأرباح المحتجزة');
      expect(reLine.debit).toBe(0);
      expect(reLine.credit).toBe(400);
      expect(entryId).toBeTruthy();
    });

    it('uses the actual code/name when the retained earnings account has a non-3200 code', async () => {
      seedPeriod('p1');
      seedAccount('re-custom', '3998', 'أرباح الفترات السابقة');
      vi.mocked(accountingSettingsService.getSettings).mockResolvedValue({
        defaultRetainedEarningsAccountId: 're-custom',
      } as any);
      setupNetIncome(1000, 600);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const draft = vi.mocked(journalService.createDraft).mock.calls[0][0] as any;
      const reLine = journalLines(draft).find((l: any) => l.accountId === 're-custom');
      expect(reLine).toBeDefined();
      expect(reLine.accountCode).toBe('3998');
      expect(reLine.accountName).toBe('أرباح الفترات السابقة');
    });

    it('rejects closing when retained earnings is not configured', async () => {
      seedPeriod('p1');
      vi.mocked(accountingSettingsService.getSettings).mockResolvedValue({} as any);
      setupNetIncome(1000, 600);

      await expect(service.closePeriod('p1', 'user-1', 'user@test.com'))
        .rejects.toThrow('لم يتم تحديد حساب الأرباح المحتجزة');
      expect(journalService.createDraft).not.toHaveBeenCalled();
    });

    it('rejects closing when the configured retained earnings account does not exist', async () => {
      seedPeriod('p1');
      vi.mocked(accountingSettingsService.getSettings).mockResolvedValue({
        defaultRetainedEarningsAccountId: 'missing-re',
      } as any);
      setupNetIncome(1000, 600);

      await expect(service.closePeriod('p1', 'user-1', 'user@test.com'))
        .rejects.toThrow('غير موجود في شجرة الحسابات');
      expect(journalService.createDraft).not.toHaveBeenCalled();
    });

    it('produces a balanced closing entry', async () => {
      seedPeriod('p1');
      seedAccount('re-1', '3200', 'الأرباح المحتجزة');
      vi.mocked(accountingSettingsService.getSettings).mockResolvedValue({
        defaultRetainedEarningsAccountId: 're-1',
      } as any);
      setupNetIncome(1000, 600);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const draft = vi.mocked(journalService.createDraft).mock.calls[0][0] as any;
      const lines = journalLines(draft);
      const totalDebit = lines.reduce((s: number, l: any) => s + (l.debit ?? 0), 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + (l.credit ?? 0), 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
      // Net income (1000 - 600 = 400) lands on the retained earnings line
      const reLine = lines.find((l: any) => l.accountId === 're-1');
      expect(reLine.credit).toBeCloseTo(400);
    });

    it('protects against repeated closing of the same period', async () => {
      seedPeriod('p1');
      seedAccount('re-1', '3200', 'الأرباح المحتجزة');
      vi.mocked(accountingSettingsService.getSettings).mockResolvedValue({
        defaultRetainedEarningsAccountId: 're-1',
      } as any);
      setupNetIncome(1000, 600);

      await service.closePeriod('p1', 'user-1', 'user@test.com');
      expect(journalService.createDraft).toHaveBeenCalledTimes(1);

      await expect(service.closePeriod('p1', 'user-1', 'user@test.com'))
        .rejects.toThrow('يمكن إغلاق الفترات المفتوحة فقط');
      expect(journalService.createDraft).toHaveBeenCalledTimes(1);

      const period = await service.getById('p1');
      expect(period!.status).toBe('closed');
    });
  });
});
