/**
 * PHASE 6 - fiscal-period payload validation and lifecycle, at the SERVICE
 * boundary.
 *
 * `firestore.rules` now carries `validFiscalPeriodSchema` and an immutable
 * window, but the rules are the DATABASE boundary. These tests cover the
 * authoritative service (`FiscalPeriodService`), which is what a caller reaches
 * that never goes near Firestore rules at all, and they pin the lifecycle table
 * that the rules were realigned to:
 *
 *     open   -> closed          (closePeriod, accounting:post)
 *     closed -> open            (reopenPeriod, accounting:write + post)
 *     closed -> locked          (lockPeriod, accounting:post)
 *     locked -> (terminal)
 *
 * Note `open -> locked` is deliberately absent: `lockPeriod` asserts the
 * transition, so a period must be closed first (which posts the closing entry and
 * computes net income).
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockStore = vi.hoisted(() => ({ data: {} as Record<string, Record<string, Record<string, unknown>>> }));
const requirePermission = vi.hoisted(() => vi.fn());
const requireAllPermissions = vi.hoisted(() => vi.fn());
const nextNumber = vi.hoisted(() => vi.fn(async () => 'FP-000001'));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...a: unknown[]) => requirePermission(...a),
    requireAllPermissions: (...a: unknown[]) => requireAllPermissions(...a),
    resolveAuthContext: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
  },
}));

vi.mock('../DocumentNumberService', () => ({ documentNumberService: { next: (...a: unknown[]) => nextNumber(...a) } }));
vi.mock('../AuditService', () => ({ AuditService: { log: vi.fn(async () => {}) } }));

const requireOpenPeriodInTxn = vi.hoisted(() => vi.fn());
vi.mock('../FiscalPeriodService.deps', () => ({}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) =>
    operation({
      get: async (ref: { col: string; id: string }) => {
        const d = mockStore.data[ref.col]?.[ref.id];
        return d ? { exists: () => true, id: ref.id, data: () => ({ ...d }) } : { exists: () => false, id: ref.id, data: () => undefined };
      },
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
      docRef: (path: string, id: string) => ({ col: path, id }),
      collectionRef: (path: string) => ({ id: path, col: path, collectionName: path }),
      addAuditEntry: vi.fn(),
      userId: 'u1',
      userEmail: 'u@test.com',
    })),
  runBusinessBatch: vi.fn(),
}));

let autoId = 0;
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
  doc: vi.fn((first: unknown, second?: string, third?: string) => {
    if (second === undefined) {
      const ref = first as { collectionName?: string; id: string };
      return { col: ref.collectionName ?? ref.id, id: `fp-${++autoId}` };
    }
    if (third === undefined) return { col: second, id: `fp-${++autoId}` };
    return { col: second, id: third };
  }),
  getDoc: vi.fn(async (ref: { col: string; id: string }) => {
    const d = mockStore.data[ref.col]?.[ref.id];
    if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
    return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
  }),
  getDocs: vi.fn(async (q: { col?: string; collectionName?: string }) => {
    const col = q.col ?? q.collectionName ?? '';
    return {
      docs: Object.entries(mockStore.data[col] ?? {}).map(([id, v]) => ({ id, data: () => ({ ...v }) })),
      size: Object.keys(mockStore.data[col] ?? {}).length,
      empty: Object.keys(mockStore.data[col] ?? {}).length === 0,
    };
  }),
  query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ...(ref as object), constraints })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  serverTimestamp: vi.fn(() => 'NOW'),
  addDoc: vi.fn(async (ref: { col: string }, data: Record<string, unknown>) => {
    const id = `fp-${++autoId}`;
    if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
    mockStore.data[ref.col]![id] = { ...data };
    // The collection is carried on the ref, exactly like the real DocumentReference,
    // because `BaseService.create` reads the document straight back through it.
    return { id, col: ref.col };
  }),
  updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
    mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
  }),
  getCountFromServer: vi.fn(async () => ({ data: () => ({ count: 0 }) })),
  Timestamp: {
    now: vi.fn(() => new Date('2026-06-01T00:00:00Z')),
    fromDate: vi.fn((d: Date) => ({ toDate: () => d, __date: d })),
  },
}));

const { fiscalPeriodService } = await import('../FiscalPeriodService');

const VALID = {
  name: 'February 2026',
  startDate: new Date('2026-02-01T00:00:00Z'),
  endDate: new Date('2026-02-28T23:59:59Z'),
  granularity: 'monthly' as const,
};

const seedPeriod = (id: string, over: Record<string, unknown> = {}) => {
  if (!mockStore.data['fiscal_periods']) mockStore.data['fiscal_periods'] = {};
  mockStore.data['fiscal_periods']![id] = {
    id,
    periodNumber: `FP-${id}`,
    name: id,
    startDate: { toDate: () => new Date('2026-02-01T00:00:00Z') },
    endDate: { toDate: () => new Date('2026-02-28T23:59:59Z') },
    granularity: 'monthly',
    status: 'open',
    createdAt: 'x', updatedAt: 'x', createdBy: 'seed',
    ...over,
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  autoId = 0;
  mockStore.data = {};
  requirePermission.mockResolvedValue({ userId: 'u1', userEmail: 'u@test.com' });
  requireAllPermissions.mockResolvedValue({ userId: 'u1', userEmail: 'u@test.com' });
  nextNumber.mockResolvedValue('FP-000001');
});

// ═══════════════════════════════════════════════════════════════════════════
// createPeriod payload validation (SERVICE boundary)
// ═══════════════════════════════════════════════════════════════════════════

describe('FiscalPeriodService.createPeriod validation', () => {
  it('requires accounting:write', async () => {
    await fiscalPeriodService.createPeriod(VALID, 'u1', 'u@test.com');
    expect(requirePermission).toHaveBeenCalledWith('accounting:write');
  });

  it('rejects an unauthorized caller before reading or writing', async () => {
    requirePermission.mockRejectedValue(new Error('Missing permission: accounting:write'));
    await expect(fiscalPeriodService.createPeriod(VALID, 'u1', 'u@test.com')).rejects.toThrow(/accounting:write/);
    expect(nextNumber).not.toHaveBeenCalled();
    expect(mockStore.data['fiscal_periods']).toBeUndefined();
  });

  it('accepts a valid payload', async () => {
    const created = await fiscalPeriodService.createPeriod(VALID, 'u1', 'u@test.com');
    expect(created.status).toBe('open');
    expect(created.periodNumber).toBe('FP-000001');
  });

  it('rejects an empty or whitespace-only name', async () => {
    for (const name of ['', '   ']) {
      await expect(fiscalPeriodService.createPeriod({ ...VALID, name }, 'u1', 'u@test.com'))
        .rejects.toThrow(/اسم الفترة/);
    }
    expect(nextNumber).not.toHaveBeenCalled();
  });

  it('rejects an unsupported granularity', async () => {
    await expect(
      fiscalPeriodService.createPeriod({ ...VALID, granularity: 'fortnightly' as never }, 'u1', 'u@test.com'),
    ).rejects.toThrow(/نوع الفترة/);
  });

  it('accepts every supported granularity', async () => {
    for (const granularity of ['monthly', 'quarterly', 'yearly'] as const) {
      mockStore.data = {};
      await expect(
        fiscalPeriodService.createPeriod({ ...VALID, granularity }, 'u1', 'u@test.com'),
      ).resolves.toBeTruthy();
    }
  });

  it('rejects a missing or invalid startDate', async () => {
    for (const startDate of [undefined, new Date('nope')] as unknown as Date[]) {
      await expect(fiscalPeriodService.createPeriod({ ...VALID, startDate }, 'u1', 'u@test.com'))
        .rejects.toThrow(/بداية الفترة/);
    }
  });

  it('rejects a missing or invalid endDate', async () => {
    for (const endDate of [undefined, new Date('nope')] as unknown as Date[]) {
      await expect(fiscalPeriodService.createPeriod({ ...VALID, endDate }, 'u1', 'u@test.com'))
        .rejects.toThrow(/نهاية الفترة/);
    }
  });

  it('rejects an inverted date range', async () => {
    await expect(fiscalPeriodService.createPeriod({
      ...VALID,
      startDate: new Date('2026-02-28T00:00:00Z'),
      endDate: new Date('2026-02-01T00:00:00Z'),
    }, 'u1', 'u@test.com')).rejects.toThrow(/بعد تاريخ البداية/);
  });

  it('rejects an overlapping period', async () => {
    seedPeriod('existing');
    await expect(fiscalPeriodService.createPeriod(VALID, 'u1', 'u@test.com')).rejects.toThrow(/تتداخل/);
  });

  it('server-controls periodNumber and status, ignoring anything a caller supplies', async () => {
    const created = await fiscalPeriodService.createPeriod(
      { ...VALID, ...({ periodNumber: 'FP-SMUGGLED', status: 'closed' } as Record<string, unknown>) } as never,
      'u1', 'u@test.com',
    );
    expect(created.periodNumber).toBe('FP-000001');
    expect(created.status).toBe('open');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// The lifecycle table the rules were realigned to
// ═══════════════════════════════════════════════════════════════════════════

describe('FiscalPeriodService lifecycle', () => {
  it('updatePeriod refuses a status change outright and names the allowed moves', async () => {
    seedPeriod('p-open', { status: 'open' });
    await expect(fiscalPeriodService.updatePeriod('p-open', { status: 'closed' }))
      .rejects.toThrow(/لا يمكن تغيير حالة الفترة مباشرة/);
  });

  it('updatePeriod can still rename - the name is the one mutable field', async () => {
    seedPeriod('p-rename', { status: 'open' });
    await fiscalPeriodService.updatePeriod('p-rename', { name: 'Renamed' });
    expect(mockStore.data['fiscal_periods']!['p-rename']!.name).toBe('Renamed');
  });

  it('updatePeriod cannot move the window even if the payload type is bypassed', async () => {
    // `FiscalPeriodUpdate` is `{name?, status?}` so TypeScript already forbids it;
    // this asserts the SERVICE drops anything else rather than forwarding it.
    seedPeriod('p-window', { status: 'open' });
    await fiscalPeriodService.updatePeriod('p-window', {
      startDate: new Date('2030-01-01T00:00:00Z'),
      periodNumber: 'FP-999',
    } as never);
    const stored = mockStore.data['fiscal_periods']!['p-window']!;
    expect(stored.startDate).toEqual({ toDate: expect.any(Function) });
    expect(stored.periodNumber).toBe('FP-p-window');
  });

  it('lockPeriod refuses open -> locked (the transition the rules no longer allow)', async () => {
    seedPeriod('p-lock-open', { status: 'open' });
    await expect(fiscalPeriodService.lockPeriod('p-lock-open', 'u1')).rejects.toThrow();
    expect(mockStore.data['fiscal_periods']!['p-lock-open']!.status).toBe('open');
  });

  it('lockPeriod accepts closed -> locked', async () => {
    seedPeriod('p-lock-closed', { status: 'closed' });
    await fiscalPeriodService.lockPeriod('p-lock-closed', 'u1');
    expect(mockStore.data['fiscal_periods']!['p-lock-closed']!.status).toBe('locked');
  });

  it('lockPeriod requires accounting:post', async () => {
    seedPeriod('p-lock-perm', { status: 'closed' });
    requirePermission.mockRejectedValue(new Error('Missing permission: accounting:post'));
    await expect(fiscalPeriodService.lockPeriod('p-lock-perm', 'u1')).rejects.toThrow(/accounting:post/);
  });

  it('lockPeriod on an already-locked period is a no-op', async () => {
    seedPeriod('p-lock-twice', { status: 'locked' });
    await expect(fiscalPeriodService.lockPeriod('p-lock-twice', 'u1')).resolves.toBeUndefined();
  });

  it('reopenPeriod refuses locked -> open (locked is terminal)', async () => {
    seedPeriod('p-reopen-locked', { status: 'locked' });
    await expect(fiscalPeriodService.reopenPeriod('p-reopen-locked', 'u1', 'u@test.com')).rejects.toThrow();
    expect(mockStore.data['fiscal_periods']!['p-reopen-locked']!.status).toBe('locked');
  });

  it('closePeriod requires accounting:post', async () => {
    seedPeriod('p-close-perm', { status: 'open' });
    requirePermission.mockRejectedValue(new Error('Missing permission: accounting:post'));
    await expect(fiscalPeriodService.closePeriod('p-close-perm', 'u1', 'u@test.com')).rejects.toThrow(/accounting:post/);
  });

  it('reopenPeriod requires accounting:write AND accounting:post together', async () => {
    seedPeriod('p-reopen-perm', { status: 'closed' });
    await fiscalPeriodService.reopenPeriod('p-reopen-perm', 'u1', 'u@test.com');
    // Each call passes ONE array argument, so a plain `.flat()` leaves the
    // nesting intact; flatten per call.
    const perms = requireAllPermissions.mock.calls.flatMap((call) => call[0] as string[]);
    expect(perms).toContain('accounting:write');
    expect(perms).toContain('accounting:post');
  });
});
