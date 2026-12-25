import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { Permissions } from '../../constants/permissions';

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
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(async (prefix: string) => `${prefix}-001`),
  },
}));

vi.mock('../NotificationFanout', () => ({
  notifyUsers: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../JournalService', () => {
  const journalEntries: Record<string, Record<string, unknown>> = {};
  return {
    journalService: {
      getById: vi.fn().mockResolvedValue(null),
      getPostedEntriesByDateRange: vi.fn().mockResolvedValue({ data: [], hasMore: false }),
      getPostedEntriesByDateRangeSimple: vi.fn().mockResolvedValue([]),
      getEntriesBySource: vi.fn().mockImplementation(async (sourceDocumentId: string) =>
        Object.values(journalEntries).filter((e) => e.sourceDocumentId === sourceDocumentId),
      ),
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
    upsertBalancesBatch: vi.fn().mockResolvedValue(undefined),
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
    deleteField: vi.fn(() => ({ _methodName: 'deleteField' })),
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
            if (!mockStore.data[ref.col]?.[ref.id]) return;
            const target = mockStore.data[ref.col]![ref.id]!;
            for (const [k, v] of Object.entries(data)) {
              // Real Firestore removes a key written with deleteField().
              if (v && typeof v === 'object' && (v as { _methodName?: string })._methodName === 'deleteField') delete target[k];
              else target[k] = v;
            }
            target.updatedAt = mockTimestamp;
          });
        },
        delete: (ref: { col: string; id: string }) => {
          txOps.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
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

const { FiscalPeriodService } = await import('../FiscalPeriodService');
const { journalService } = await import('../JournalService');
const { accountingService, accountingSettingsService } = await import('../AccountingService');
const { accountBalanceService } = await import('../AccountBalanceService');
const { AuthorizationService } = await import('../AuthorizationService');
const { notifyUsers } = await import('../NotificationFanout');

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

function seedPostedEntries(entries: Array<{ id: string; lines: any[]; sourceDocumentType?: string; date?: Date }>) {
  vi.mocked(journalService.getPostedEntriesByDateRangeSimple).mockImplementation(async () =>
    entries.map((entry) => ({
      id: entry.id,
      entryNumber: entry.id.toUpperCase(),
      status: 'posted',
      entryDate: entry.date ?? new Date('2026-01-15'),
      sourceDocumentType: entry.sourceDocumentType ?? 'manual',
      lines: entry.lines,
      totalDebit: entry.lines.reduce((s, l) => s + l.debit, 0),
      totalCredit: entry.lines.reduce((s, l) => s + l.credit, 0),
    })) as any,
  );
}

function seedRetainedEarnings(id = 're-1', code = '3200', name = 'الأرباح المحتجزة') {
  seedAccount(id, code, name, { accountType: 'equity', category: 'equity' });
  vi.mocked(accountingSettingsService.getSettings).mockResolvedValue({
    currency: 'SAR',
    defaultRetainedEarningsAccountId: id,
  } as any);
}

function getPeriod(id = 'p1') {
  return mockStore.data[COLLECTIONS.FISCAL_PERIODS]![id];
}

function seedBalance(accountId: string, periodId: string, periodDebit: number, periodCredit: number) {
  const col = COLLECTIONS.ACCOUNT_BALANCES;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][`${accountId}_${periodId}`] = {
    id: `${accountId}_${periodId}`,
    accountId,
    periodId,
    openingDebit: 0,
    openingCredit: 0,
    periodDebit,
    periodCredit,
    closingDebit: periodDebit,
    closingCredit: periodCredit,
    netBalance: periodDebit - periodCredit,
    balanceSide: periodDebit - periodCredit >= 0 ? 'debit' : 'credit',
  };
}

function getClosingEntries() {  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  return col
    ? Object.values(col).filter((e) => e.sourceDocumentType === 'period_closing')
    : [];
}

function getAudits(action: string) {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  return col ? Object.values(col).filter((a) => a.action === action) : [];
}

describe('FiscalPeriodService', () => {
  let service: InstanceType<typeof FiscalPeriodService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(mockAuthCtx as any);
    vi.mocked(AuthorizationService.requireAllPermissions).mockResolvedValue(mockAuthCtx as any);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(mockAuthCtx as any);
    vi.mocked(accountBalanceService.upsertBalances).mockResolvedValue(undefined);
    vi.mocked(journalService.getPostedEntriesByDateRangeSimple).mockResolvedValue([] as any);
    vi.mocked(journalService.getEntriesBySource).mockResolvedValue([] as any);
    vi.mocked(journalService.createDraft).mockResolvedValue({ id: 'je-1' } as any);
    vi.mocked(journalService.postEntry).mockResolvedValue({ entry: { id: 'je-1' } } as any);
    vi.mocked(notifyUsers).mockResolvedValue(undefined as any);
    service = new FiscalPeriodService();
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

  describe('updatePeriod — status changes are refused', () => {
    it('renames a period', async () => {
      seedPeriod('p1', { status: 'open' });

      await service.updatePeriod('p1', { name: 'Renamed' });

      expect(getPeriod().name).toBe('Renamed');
      expect(getPeriod().status).toBe('open');
    });

    it('refuses a direct open → closed transition (no closing entry, no audit)', async () => {
      seedPeriod('p1', { status: 'open' });

      await expect(service.updatePeriod('p1', { status: 'closed' }))
        .rejects.toThrow('لا يمكن تغيير حالة الفترة مباشرة');

      expect(getPeriod().status).toBe('open');
      expect(getClosingEntries().length).toBe(0);
    });

    it('refuses a direct open → locked transition', async () => {
      seedPeriod('p1', { status: 'open' });

      await expect(service.updatePeriod('p1', { status: 'locked' }))
        .rejects.toThrow('لا يمكن تغيير حالة الفترة مباشرة');

      expect(getPeriod().status).toBe('open');
    });

    it('refuses reopening a closed period through a generic update', async () => {
      seedPeriod('p1', { status: 'closed' });

      await expect(service.updatePeriod('p1', { status: 'open' }))
        .rejects.toThrow('لا يمكن تغيير حالة الفترة مباشرة');

      expect(getPeriod().status).toBe('closed');
    });

    it('refuses a direct closed → locked transition', async () => {
      seedPeriod('p1', { status: 'closed' });

      await expect(service.updatePeriod('p1', { status: 'locked' }))
        .rejects.toThrow('لا يمكن تغيير حالة الفترة مباشرة');

      expect(getPeriod().status).toBe('closed');
    });
  });

  describe('lockPeriod', () => {
    it('locks a closed period, records the locker and does not overwrite the closer', async () => {
      seedPeriod('p1', { status: 'closed', closedBy: 'closer-1', closedAt: mockTimestamp });

      await service.lockPeriod('p1', 'user-1');

      const period = getPeriod();
      expect(period.status).toBe('locked');
      expect(period.lockedBy).toBe('user-1');
      expect(period.lockedAt).toBeDefined();
      expect(period.closedBy).toBe('closer-1');
      expect(getAudits('FISCAL_PERIOD_LOCKED').length).toBeGreaterThan(0);
    });

    it('requires accounting:post', async () => {
      seedPeriod('p1', { status: 'closed' });

      await service.lockPeriod('p1', 'user-1');
      expect(AuthorizationService.requirePermission).toHaveBeenCalledWith(Permissions.ACCOUNTING_POST);
    });

    it('writes nothing when accounting:post is denied', async () => {
      seedPeriod('p1', { status: 'closed' });
      vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(
        new Error('Permission denied: accounting:post'),
      );

      await expect(service.lockPeriod('p1', 'user-1')).rejects.toThrow('Permission denied');

      expect(getPeriod().status).toBe('closed');
      expect(getPeriod().lockedBy).toBeUndefined();
    });

    it('should reject locking an open period', async () => {
      seedPeriod('p1', { status: 'open' });

      await expect(service.lockPeriod('p1', 'user-1'))
        .rejects.toThrow('لا يمكن تغيير الحالة');

      expect(getPeriod().status).toBe('open');
    });

    it('is idempotent for an already-locked period', async () => {
      seedPeriod('p1', { status: 'locked', lockedBy: 'user-1' });

      await service.lockPeriod('p1', 'user-1');

      expect(getPeriod().status).toBe('locked');
      expect(getAudits('FISCAL_PERIOD_LOCKED').length).toBe(0);
    });

    it('throws when the period does not exist', async () => {
      await expect(service.lockPeriod('nope', 'user-1')).rejects.toThrow('الفترة المحاسبية غير موجودة');
    });
  });

  describe('reopenPeriod', () => {
    it('reopens a closed period that carries no closing entry', async () => {
      seedPeriod('p1', { status: 'closed', closedBy: 'closer-1' });

      await service.reopenPeriod('p1', 'user-1', 'user@test.com');

      const period = getPeriod();
      expect(period.status).toBe('open');
      expect(period.reopenedBy).toBe('user-1');
      expect(period.reopenedAt).toBeDefined();
      expect(getAudits('FISCAL_PERIOD_REOPENED').length).toBeGreaterThan(0);
    });

    it('refuses to reopen a period with a posted closing entry (stranded closing entry)', async () => {
      seedPeriod('p1', { status: 'closed', closingEntryId: 'je-77' });
      vi.mocked(journalService.getById).mockResolvedValue({ id: 'je-77', status: 'posted' } as any);

      await expect(service.reopenPeriod('p1', 'user-1', 'user@test.com'))
        .rejects.toThrow('قيد إقفال منشور');

      expect(getPeriod().status).toBe('closed');
      expect(getAudits('FISCAL_PERIOD_REOPENED').length).toBe(0);
    });

    it('reopens a period whose closing entry was REVERSED, clearing the closing link', async () => {
      // The error message tells the user to reverse the closing entry first;
      // doing exactly that used to change nothing because the reopen guard
      // looked at `closingEntryId` alone.
      seedPeriod('p1', { status: 'closed', closingEntryId: 'je-77' });
      vi.mocked(journalService.getById).mockResolvedValue({ id: 'je-77', status: 'reversed' } as any);

      await service.reopenPeriod('p1', 'user-1', 'user@test.com');

      const period = getPeriod();
      expect(period.status).toBe('open');
      // Cleared, so a future reopen is not blocked by the reversed entry.
      expect(period.closingEntryId).toBeUndefined();
      expect(getAudits('FISCAL_PERIOD_REOPENED').length).toBeGreaterThan(0);
    });

    it('refuses to reopen when a posted period_closing entry exists but the period lost its closingEntryId', async () => {
      seedPeriod('p1', { status: 'closed' });
      vi.mocked(journalService.getEntriesBySource).mockResolvedValue([
        { id: 'je-88', entryNumber: 'JE-000088', status: 'posted' },
      ] as any);

      await expect(service.reopenPeriod('p1', 'user-1', 'user@test.com'))
        .rejects.toThrow('JE-000088');

      expect(getPeriod().status).toBe('closed');
    });

    it('allows reopening when a DRAFT period_closing entry exists', async () => {
      seedPeriod('p1', { status: 'closed' });
      vi.mocked(journalService.getEntriesBySource).mockResolvedValue([
        { id: 'je-88', entryNumber: 'JE-000088', status: 'draft' },
      ] as any);

      await service.reopenPeriod('p1', 'user-1', 'user@test.com');

      expect(getPeriod().status).toBe('open');
    });

    it('never reopens a locked period', async () => {
      seedPeriod('p1', { status: 'locked' });

      await expect(service.reopenPeriod('p1', 'user-1', 'user@test.com'))
        .rejects.toThrow('لا يمكن تغيير الحالة');

      expect(getPeriod().status).toBe('locked');
    });

    it('requires accounting:write and accounting:post', async () => {
      seedPeriod('p1', { status: 'closed' });

      await service.reopenPeriod('p1', 'user-1', 'user@test.com');

      expect(AuthorizationService.requireAllPermissions).toHaveBeenCalledWith([
        Permissions.ACCOUNTING_WRITE,
        Permissions.ACCOUNTING_POST,
      ]);
    });

    it('writes nothing when the permission is denied', async () => {
      seedPeriod('p1', { status: 'closed' });
      vi.mocked(AuthorizationService.requireAllPermissions).mockRejectedValueOnce(
        new Error('Permission denied: accounting:post'),
      );

      await expect(service.reopenPeriod('p1', 'user-1', 'user@test.com')).rejects.toThrow('Permission denied');

      expect(getPeriod().status).toBe('closed');
    });
  });

  describe('closePeriod', () => {
    const journalLines = (entry: any) => (entry as any).lines;

    function setupNetIncome(revenue: number, expense: number) {
      seedAccount('rev-1', '4100', 'إيرادات المبيعات', { accountType: 'revenue', category: 'revenue' });
      seedAccount('exp-1', '5100', 'المصروفات', { accountType: 'expense', category: 'operating_expense' });
      seedPostedEntries([
        { id: 'je-sales', lines: [{ accountId: 'rev-1', accountCode: '4100', accountName: 'إيرادات المبيعات', debit: 0, credit: revenue }] },
        { id: 'je-exp', lines: [{ accountId: 'exp-1', accountCode: '5100', accountName: 'المصروفات', debit: expense, credit: 0 }] },
      ]);
    }

    it('closes the period with an inline posted closing entry, balances and audit in one transaction', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);

      const entryId = await service.closePeriod('p1', 'user-1', 'user@test.com');

      expect(entryId).toMatch(/^mock-\d+$/);
      const period = getPeriod();
      expect(period.status).toBe('closed');
      expect(period.closingEntryId).toBe(entryId);
      expect(period.closedBy).toBe('user-1');
      expect(period.closedAt).toBeDefined();

      const closing = getClosingEntries();
      expect(closing.length).toBe(1);
      expect(closing[0].status).toBe('posted');
      expect(closing[0].periodId).toBe('p1');
      expect(closing[0].entryNumber).toBe('JE-001');
      expect(closing[0].sourceDocumentId).toBe('closing-p1');
      expect(closing[0].currency).toBe('SAR');
      expect(closing[0].totalDebit).toBe(closing[0].totalCredit);

      expect(accountBalanceService.upsertBalances).toHaveBeenCalledTimes(1);
      const [, lines] = vi.mocked(accountBalanceService.upsertBalances).mock.calls[0];
      expect(lines).toHaveLength(closing[0].lines.length);

      expect(getAudits('FISCAL_PERIOD_CLOSED').length).toBeGreaterThan(0);
      expect(getAudits('JOURNAL_ENTRY_POSTED').length).toBeGreaterThan(0);
    });

    it('no longer creates a draft-then-post pair outside the close transaction', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      expect(journalService.createDraft).not.toHaveBeenCalled();
      expect(journalService.postEntry).not.toHaveBeenCalled();
    });

    // The transfer of current earnings into retained earnings happens HERE and
    // only here. `AccountingReportService.getBalanceSheet` presents unclosed
    // profit as a separate credit-normal `currentPeriodEarnings` line precisely
    // so that closing a period is the single event that moves it into equity;
    // this test pins the shape of that move so the two cannot drift apart.
    it('credits retained earnings with the period net income and zeroes the P&L accounts', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const lines = journalLines(getClosingEntries()[0]);
      // Revenue is debited out and expenses credited out, so both P&L accounts
      // end the period at zero.
      const rev = lines.find((l: any) => l.accountId === 'rev-1')!;
      const exp = lines.find((l: any) => l.accountId === 'exp-1')!;
      expect(rev.debit).toBe(1000);
      expect(rev.credit).toBe(0);
      expect(exp.debit).toBe(0);
      expect(exp.credit).toBe(600);
      // Net income 400 is credited to retained earnings.
      const re = lines.find((l: any) => l.accountId === 're-1')!;
      expect(re.credit).toBe(400);
      expect(re.debit).toBe(0);
    });

    it('debits retained earnings for a net loss, on the same rule', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(600, 1000);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const lines = journalLines(getClosingEntries()[0]);
      const re = lines.find((l: any) => l.accountId === 're-1')!;
      expect(re.debit).toBe(400);
      expect(re.credit).toBe(0);
    });

    it('uses the configured default retained earnings account metadata', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);

      const entryId = await service.closePeriod('p1', 'user-1', 'user@test.com');

      const draft = getClosingEntries()[0];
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
      seedRetainedEarnings('re-custom', '3998', 'أرباح الفترات السابقة');
      setupNetIncome(1000, 600);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const reLine = journalLines(getClosingEntries()[0]).find((l: any) => l.accountId === 're-custom');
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
      expect(getPeriod().status).toBe('open');
      expect(getClosingEntries().length).toBe(0);
    });

    it('rejects closing when the configured retained earnings account does not exist', async () => {
      seedPeriod('p1');
      vi.mocked(accountingSettingsService.getSettings).mockResolvedValue({
        defaultRetainedEarningsAccountId: 'missing-re',
      } as any);
      setupNetIncome(1000, 600);

      await expect(service.closePeriod('p1', 'user-1', 'user@test.com'))
        .rejects.toThrow('غير موجود في شجرة الحسابات');
      expect(getPeriod().status).toBe('open');
    });

    it('produces a balanced closing entry', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const lines = journalLines(getClosingEntries()[0]);
      const totalDebit = lines.reduce((s: number, l: any) => s + (l.debit ?? 0), 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + (l.credit ?? 0), 0);
      expect(totalDebit).toBeCloseTo(totalCredit);
      const reLine = lines.find((l: any) => l.accountId === 're-1');
      expect(reLine.credit).toBeCloseTo(400);
    });

    it('requires accounting:post', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      expect(AuthorizationService.requirePermission).toHaveBeenCalledWith(Permissions.ACCOUNTING_POST);
    });

    it('writes nothing when accounting:post is denied', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);
      vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(
        new Error('Permission denied: accounting:post'),
      );

      await expect(service.closePeriod('p1', 'user-1', 'user@test.com')).rejects.toThrow('Permission denied');

      expect(getPeriod().status).toBe('open');
      expect(getClosingEntries().length).toBe(0);
    });

    it('rolls back the closing entry and the status change when the transaction fails', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);
      vi.mocked(accountBalanceService.upsertBalances).mockRejectedValueOnce(
        new Error('balance write failed'),
      );

      await expect(service.closePeriod('p1', 'user-1', 'user@test.com')).rejects.toThrow('balance write failed');

      expect(getPeriod().status).toBe('open');
      expect(getPeriod().closingEntryId).toBeUndefined();
      expect(getClosingEntries().length).toBe(0);
    });

    it('aborts when a posting landed during the close (balance cache disagrees with the journals)', async () => {
      // The closing lines come from a query taken before the transaction; the
      // balance cache is written by every posting in ITS OWN transaction, so a
      // disagreement means the period moved after the lines were computed.
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);
      seedBalance('rev-1', 'p1', 0, 1200); // 200 more revenue than the lines know about
      seedBalance('exp-1', 'p1', 600, 0);

      await expect(service.closePeriod('p1', 'user-1', 'user@test.com'))
        .rejects.toThrow(/تغيّرت حركة الفترة/);

      expect(getPeriod().status).toBe('open');
      expect(getPeriod().closingEntryId).toBeUndefined();
      expect(getClosingEntries().length).toBe(0);
    });

    it('closes when the balance cache agrees with the journal-derived movements', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);
      seedBalance('rev-1', 'p1', 0, 1000);
      seedBalance('exp-1', 'p1', 600, 0);

      const entryId = await service.closePeriod('p1', 'user-1', 'user@test.com');

      expect(entryId).toBeTruthy();
      expect(getPeriod().status).toBe('closed');
      expect(getClosingEntries().length).toBe(1);
    });

    it('closes a period with no revenue/expense activity without creating a closing entry', async () => {      seedPeriod('p1');
      seedRetainedEarnings();
      seedPostedEntries([]);

      const entryId = await service.closePeriod('p1', 'user-1', 'user@test.com');

      expect(entryId).toBe('');
      expect(getPeriod().status).toBe('closed');
      expect(getClosingEntries().length).toBe(0);
      expect(accountBalanceService.upsertBalances).not.toHaveBeenCalled();
    });

    it('is idempotent: a second close returns the same entry id and posts nothing new', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);

      const first = await service.closePeriod('p1', 'user-1', 'user@test.com');
      const second = await service.closePeriod('p1', 'user-1', 'user@test.com');

      expect(second).toBe(first);
      expect(getClosingEntries().length).toBe(1);
      expect(getPeriod().status).toBe('closed');
      expect(notifyUsers).toHaveBeenCalledTimes(1);
    });

    it('is idempotent for a locked period', async () => {
      seedPeriod('p1', { status: 'locked', closingEntryId: 'je-9' });

      await expect(service.closePeriod('p1', 'user-1', 'user@test.com')).resolves.toBe('je-9');
      expect(getClosingEntries().length).toBe(0);
    });

    it('is idempotent inside the transaction when a concurrent close won the race', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(1000, 600);
      const { runTransaction } = await import('firebase/firestore');
      vi.mocked(runTransaction).mockImplementationOnce((async (
        _db: unknown,
        cb: (tx: unknown) => Promise<unknown>,
      ) => {
        getPeriod().status = 'closed';
        getPeriod().closingEntryId = 'je-race';
        return cb({
          get: async (ref: { col: string; id: string }) => {
            const d = mockStore.data[ref.col]?.[ref.id];
            return { id: ref.id, exists: () => !!d, data: () => (d ? { ...d } : undefined) };
          },
          set: () => {},
          update: () => {},
          delete: () => {},
        });
      }) as never);

      const entryId = await service.closePeriod('p1', 'user-1', 'user@test.com');

      expect(entryId).toBe('je-race');
      expect(getClosingEntries().length).toBe(0);
      expect(accountBalanceService.upsertBalances).not.toHaveBeenCalled();
    });

    it('classifies closing lines by account metadata, not by account-code prefix', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      seedAccount('rev-x', 'REV-1', 'إيراد برمز غير قياسي', { accountType: 'revenue' });
      seedAccount('exp-x', 'COGS-9', 'تكلفة برمز غير قياسي', { accountType: 'expense' });
      seedAccount('ast-x', '1000-9', 'أصل', { accountType: 'asset' });
      seedAccount('lia-x', '2000-9', 'التزام', { accountType: 'liability' });
      seedPostedEntries([
        {
          id: 'je-mixed',
          lines: [
            { accountId: 'rev-x', accountCode: 'REV-1', accountName: 'إيراد', debit: 0, credit: 900 },
            { accountId: 'exp-x', accountCode: 'COGS-9', accountName: 'تكلفة', debit: 400, credit: 0 },
            { accountId: 'ast-x', accountCode: '1000-9', accountName: 'أصل', debit: 5000, credit: 0 },
            { accountId: 'lia-x', accountCode: '2000-9', accountName: 'التزام', debit: 0, credit: 3000 },
          ],
        },
      ]);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const lines = journalLines(getClosingEntries()[0]);
      const revLine = lines.find((l: any) => l.accountId === 'rev-x');
      const expLine = lines.find((l: any) => l.accountId === 'exp-x');
      expect(revLine.debit).toBe(900);
      expect(revLine.credit).toBe(0);
      expect(expLine.credit).toBe(400);
      expect(expLine.debit).toBe(0);
      expect(lines.find((l: any) => l.accountId === 'ast-x')).toBeUndefined();
      expect(lines.find((l: any) => l.accountId === 'lia-x')).toBeUndefined();
      expect(lines.find((l: any) => l.accountId === 're-1').credit).toBe(500);
    });

    it('classifies by accountType even when the category metadata disagrees with the code class', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      seedAccount('exp-y', '4100', 'مصروف برمز في نطاق الإيرادات', {
        accountType: 'expense',
        category: 'revenue',
      });
      seedPostedEntries([
        { id: 'je-y', lines: [{ accountId: 'exp-y', accountCode: '4100', accountName: 'مصروف', debit: 250, credit: 0 }] },
      ]);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const lines = journalLines(getClosingEntries()[0]);
      const expLine = lines.find((l: any) => l.accountId === 'exp-y');
      expect(expLine.credit).toBe(250);
      expect(expLine.debit).toBe(0);
      const reLine = lines.find((l: any) => l.accountId === 're-1');
      expect(reLine.debit).toBe(250);
      expect(reLine.credit).toBe(0);
    });

    it('excludes a previously posted period_closing entry from the net income aggregation', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      seedAccount('rev-1', '4100', 'إيرادات', { accountType: 'revenue' });
      seedAccount('exp-1', '5100', 'مصروفات', { accountType: 'expense' });
      seedPostedEntries([
        { id: 'je-sales', lines: [{ accountId: 'rev-1', accountCode: '4100', accountName: 'إيرادات', debit: 0, credit: 1000 }] },
        { id: 'je-exp', lines: [{ accountId: 'exp-1', accountCode: '5100', accountName: 'مصروفات', debit: 400, credit: 0 }] },
        {
          id: 'je-old-closing',
          sourceDocumentType: 'period_closing',
          lines: [
            { accountId: 'rev-1', accountCode: '4100', accountName: 'إيرادات', debit: 600, credit: 0 },
            { accountId: 'exp-1', accountCode: '5100', accountName: 'مصروفات', debit: 0, credit: 400 },
            { accountId: 're-1', accountCode: '3200', accountName: 'الأرباح المحتجزة', debit: 0, credit: 600 },
          ],
        },
      ]);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const reLine = journalLines(getClosingEntries()[0]).find((l: any) => l.accountId === 're-1');
      expect(reLine.credit).toBe(600);
    });

    it('fails loudly when a posted line references an account missing from the chart', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      seedPostedEntries([
        { id: 'je-orphan', lines: [{ accountId: 'ghost-1', accountCode: '9999', accountName: 'محذوف', debit: 0, credit: 100 }] },
      ]);

      await expect(service.closePeriod('p1', 'user-1', 'user@test.com'))
        .rejects.toThrow('تعذر تصنيف حسابات');

      expect(getPeriod().status).toBe('open');
      expect(getClosingEntries().length).toBe(0);
    });

    it('closes a net loss by debiting retained earnings', async () => {
      seedPeriod('p1');
      seedRetainedEarnings();
      setupNetIncome(300, 900);

      await service.closePeriod('p1', 'user-1', 'user@test.com');

      const reLine = journalLines(getClosingEntries()[0]).find((l: any) => l.accountId === 're-1');
      expect(reLine.debit).toBe(600);
      expect(reLine.credit).toBe(0);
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
});
