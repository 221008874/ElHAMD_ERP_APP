/**
 * H3 / H4 — production stage lifecycle guards.
 *
 * `updateStage` was a bare field write: no permission check, no audit, and no
 * lifecycle guard, so a completed stage's actual times and quantities could be
 * restated at will. `failStage` / `skipStage` had no status precondition, and
 * `recordDowntime` accepted negative minutes. Every mutation now goes through
 * `runBusinessTransaction` (which stamps the actor) and refuses the illegal
 * moves, and every mutation leaves an audit entry.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'production-supervisor',
  permissions: ['production:write'] as string[],
}));

const requirePermissionMock = vi.hoisted(() => vi.fn());

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...args: unknown[]) => requirePermissionMock(...args),
    requireAnyPermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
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
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async () => ({ docs: [], size: 0 })),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => ({
      col: colRef.id,
      collectionGroup: colRef.id,
      constraints: cs.filter((c) => c && typeof c === 'object' && 'field' in (c as object)),
    })),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    getCountFromServer: vi.fn(),
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: unknown) => Promise<unknown>) => {
      const staged: Array<() => void> = [];
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          staged.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          staged.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
            }
          });
        },
        delete: (ref: { col: string; id: string }) => { staged.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
      };
      const result = await cb(txn);
      staged.forEach((op) => op());
      return result;
    }),
    writeBatch: vi.fn(() => {
      const ops: Array<() => void> = [];
      return {
        set: () => {},
        update: () => {},
        delete: () => {},
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { productionStageService } = await import('../ProductionStageService');
const { Permissions } = await import('../../constants/permissions');

function seedStage(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.PRODUCTION_STAGES;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id,
    productionOrderId: 'po-1',
    orderNumber: 'PO-000001',
    routingId: 'rt-1',
    stepNumber: 1,
    name: 'Cut',
    workCenterId: 'wc-1',
    status: 'pending',
    quantityStarted: 0,
    quantityCompleted: 0,
    quantityScrapped: 0,
    scheduledDate: mockTimestamp,
    startedAt: mockTimestamp,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    createdBy: 'user-1',
    ...overrides,
  };
}

function stageDoc(id: string): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.PRODUCTION_STAGES]![id] as Record<string, unknown>;
}

function auditActions(): string[] {
  return Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}).map((e) => String(e.action));
}

function auditFor(action: string): Record<string, unknown> {
  const entries = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
  const found = entries.find((e) => e.action === action);
  expect(found, `no audit entry for ${action}`).toBeDefined();
  return found as Record<string, unknown>;
}

beforeEach(() => {
  mockStore.data = {};
  mockStore.docCounter = 0;
  requirePermissionMock.mockReset();
  requirePermissionMock.mockResolvedValue(mockAuthCtx);
});

describe('updateStage', () => {
  it('requires production:write', async () => {
    requirePermissionMock.mockRejectedValue(new Error('Missing required permission: production:write'));
    seedStage('st-1');

    await expect(productionStageService.updateStage('st-1', { operatorNotes: 'x' })).rejects.toThrow(/production:write/);

    expect(requirePermissionMock).toHaveBeenCalledWith(Permissions.PRODUCTION_WRITE);
    expect(auditActions()).toHaveLength(0);
  });

  it('audits the edit and stamps the actor', async () => {
    seedStage('st-1', { status: 'in_progress' });

    await productionStageService.updateStage('st-1', { operatorNotes: 'shift A' });

    const audit = auditFor('PRODUCTION_STAGE_UPDATED');
    expect(audit.resource).toBe(COLLECTIONS.PRODUCTION_STAGES);
    expect(audit.resourceId).toBe('st-1');
    expect(audit.userId).toBe('user-1');
    expect((audit.details as Record<string, unknown>).fields).toEqual(['operatorNotes']);
    expect(stageDoc('st-1').updatedBy).toBe('user-1');
    expect(stageDoc('st-1').operatorNotes).toBe('shift A');
  });

  it('rejects actual-time and cost edits on a completed stage', async () => {
    seedStage('st-1', { status: 'completed', actualRunTimeMinutes: 30, quantityCompleted: 10 });

    await expect(
      productionStageService.updateStage('st-1', { actualRunTimeMinutes: 5 }),
    ).rejects.toThrow(/actualRunTimeMinutes/);
    await expect(
      productionStageService.updateStage('st-1', { quantityCompleted: 999 }),
    ).rejects.toThrow(/quantityCompleted/);
    await expect(
      productionStageService.updateStage('st-1', { downtimeMinutes: 10 }),
    ).rejects.toThrow(/downtimeMinutes/);

    expect(stageDoc('st-1').actualRunTimeMinutes).toBe(30);
    expect(stageDoc('st-1').quantityCompleted).toBe(10);
  });

  it('rejects the same edits on a failed or skipped stage', async () => {
    seedStage('st-failed', { status: 'failed' });
    seedStage('st-skipped', { status: 'skipped' });

    await expect(productionStageService.updateStage('st-failed', { actualSetupTimeMinutes: 3 })).rejects.toThrow();
    await expect(productionStageService.updateStage('st-skipped', { quantityScrapped: 3 })).rejects.toThrow();
  });

  it('still allows notes and a quality verdict on a closed stage', async () => {
    seedStage('st-1', { status: 'completed' });

    await productionStageService.updateStage('st-1', { supervisorNotes: 'reworked', qualityStatus: 'passed' });

    expect(stageDoc('st-1').supervisorNotes).toBe('reworked');
    expect(stageDoc('st-1').qualityStatus).toBe('passed');
  });

  it('allows actual-time edits while the stage is still running', async () => {
    seedStage('st-1', { status: 'in_progress' });

    await productionStageService.updateStage('st-1', { actualRunTimeMinutes: 42 });

    expect(stageDoc('st-1').actualRunTimeMinutes).toBe(42);
  });

  it('fails when the stage does not exist and writes no audit entry', async () => {
    await expect(productionStageService.updateStage('ghost', { operatorNotes: 'x' })).rejects.toThrow(/not found/);
    expect(auditActions()).toHaveLength(0);
  });
});

describe('completeStage', () => {
  it('audits the completion quantities', async () => {
    seedStage('st-1', { status: 'in_progress', quantityStarted: 10 });

    await productionStageService.completeStage('st-1', 9, 1);

    expect(stageDoc('st-1').status).toBe('completed');
    const audit = auditFor('PRODUCTION_STAGE_COMPLETED');
    expect((audit.details as Record<string, unknown>).quantityCompleted).toBe(9);
    expect((audit.details as Record<string, unknown>).quantityScrapped).toBe(1);
  });

  it('rejects a negative completed quantity', async () => {
    seedStage('st-1', { status: 'in_progress' });
    await expect(productionStageService.completeStage('st-1', -1)).rejects.toThrow(/finite, non-negative/);
  });

  it('rejects a negative scrapped quantity', async () => {
    seedStage('st-1', { status: 'in_progress' });
    await expect(productionStageService.completeStage('st-1', 1, -2)).rejects.toThrow(/finite, non-negative/);
  });

  it('rejects non-finite quantities', async () => {
    seedStage('st-1', { status: 'in_progress' });
    await expect(productionStageService.completeStage('st-1', Number.NaN)).rejects.toThrow(/finite, non-negative/);
    await expect(productionStageService.completeStage('st-1', Number.POSITIVE_INFINITY)).rejects.toThrow(/finite, non-negative/);
  });

  it('rejects a completion larger than the started quantity', async () => {
    seedStage('st-1', { status: 'in_progress', quantityStarted: 10 });

    await expect(productionStageService.completeStage('st-1', 9, 5)).rejects.toThrow(/exceed the started quantity/);
    expect(stageDoc('st-1').status).toBe('in_progress');
    expect(auditActions()).toHaveLength(0);
  });

  it('allows a completion when the stage recorded no started quantity', async () => {
    seedStage('st-1', { status: 'in_progress', quantityStarted: 0 });

    await productionStageService.completeStage('st-1', 25);

    expect(stageDoc('st-1').status).toBe('completed');
  });

  it('allows completing BEFORE the scheduled date (finishing early is good)', async () => {
    seedStage('st-1', { status: 'in_progress', quantityStarted: 5, scheduledDate: new Date('2099-01-01') });

    await productionStageService.completeStage('st-1', 5);

    expect(stageDoc('st-1').status).toBe('completed');
  });

  it('still refuses a stage that is not in progress', async () => {
    seedStage('st-1', { status: 'pending' });
    await expect(productionStageService.completeStage('st-1', 1)).rejects.toThrow(/in-progress/);
  });
});

describe('failStage / skipStage', () => {
  it('fails an open stage and audits the reason', async () => {
    seedStage('st-1', { status: 'in_progress' });

    await productionStageService.failStage('st-1', 'machine breakdown');

    expect(stageDoc('st-1').status).toBe('failed');
    expect(stageDoc('st-1').supervisorNotes).toBe('machine breakdown');
    const audit = auditFor('PRODUCTION_STAGE_FAILED');
    expect((audit.details as Record<string, unknown>).previousStatus).toBe('in_progress');
  });

  it('refuses to fail a stage that already reached a terminal status', async () => {
    seedStage('st-1', { status: 'completed' });
    seedStage('st-2', { status: 'failed' });
    seedStage('st-3', { status: 'skipped' });

    await expect(productionStageService.failStage('st-1', 'late report')).rejects.toThrow(/already completed/);
    await expect(productionStageService.failStage('st-2', 'again')).rejects.toThrow(/already failed/);
    await expect(productionStageService.failStage('st-3', 'again')).rejects.toThrow(/already skipped/);
    expect(auditActions()).toHaveLength(0);
  });

  it('requires a failure reason', async () => {
    seedStage('st-1', { status: 'in_progress' });
    await expect(productionStageService.failStage('st-1', '   ')).rejects.toThrow(/reason is required/);
  });

  it('skips a pending stage and audits it', async () => {
    seedStage('st-1', { status: 'pending' });

    await productionStageService.skipStage('st-1', 'no material');

    expect(stageDoc('st-1').status).toBe('skipped');
    expect((auditFor('PRODUCTION_STAGE_SKIPPED').details as Record<string, unknown>).previousStatus).toBe('pending');
  });

  it('refuses to skip a completed stage', async () => {
    seedStage('st-1', { status: 'completed' });
    await expect(productionStageService.skipStage('st-1')).rejects.toThrow(/already completed/);
    expect(stageDoc('st-1').status).toBe('completed');
  });
});

describe('recordDowntime', () => {
  it('accrues downtime on a running stage and audits it', async () => {
    seedStage('st-1', { status: 'in_progress', downtimeMinutes: 10 });

    await productionStageService.recordDowntime('st-1', 15, 'tool change');

    expect(stageDoc('st-1').downtimeMinutes).toBe(25);
    const details = auditFor('PRODUCTION_STAGE_DOWNTIME_RECORDED').details as Record<string, unknown>;
    expect(details.previousDowntimeMinutes).toBe(10);
    expect(details.downtimeMinutes).toBe(25);
  });

  it('rejects negative minutes', async () => {
    seedStage('st-1', { status: 'in_progress', downtimeMinutes: 10 });

    await expect(productionStageService.recordDowntime('st-1', -5, 'typo')).rejects.toThrow(/finite, non-negative/);
    expect(stageDoc('st-1').downtimeMinutes).toBe(10);
    expect(auditActions()).toHaveLength(0);
  });

  it('rejects non-finite minutes', async () => {
    seedStage('st-1', { status: 'in_progress' });
    await expect(productionStageService.recordDowntime('st-1', Number.NaN, 'x')).rejects.toThrow(/finite, non-negative/);
  });

  it('refuses to accrue downtime on a stage that is not running', async () => {
    seedStage('st-pending', { status: 'pending' });
    seedStage('st-done', { status: 'completed' });

    await expect(productionStageService.recordDowntime('st-pending', 5, 'x')).rejects.toThrow(/in progress/);
    await expect(productionStageService.recordDowntime('st-done', 5, 'x')).rejects.toThrow(/in progress/);
    expect(auditActions()).toHaveLength(0);
  });

  it('requires a downtime reason', async () => {
    seedStage('st-1', { status: 'in_progress' });
    await expect(productionStageService.recordDowntime('st-1', 5, '')).rejects.toThrow(/reason is required/);
  });
});

describe('startStage', () => {
  it('audits the start and stamps the actor', async () => {
    seedStage('st-1');

    await productionStageService.startStage('st-1', 'user-1', 'User One', 12);

    expect(stageDoc('st-1').status).toBe('in_progress');
    expect(stageDoc('st-1').quantityStarted).toBe(12);
    expect(stageDoc('st-1').updatedBy).toBe('user-1');
    const details = auditFor('PRODUCTION_STAGE_STARTED').details as Record<string, unknown>;
    expect(details.quantityStarted).toBe(12);
  });

  it('rejects a negative started quantity', async () => {
    seedStage('st-1');
    await expect(productionStageService.startStage('st-1', 'user-1', 'User One', -1)).rejects.toThrow(/finite, non-negative/);
  });

  it('allows starting BEFORE the scheduled date (the plan is not a floor)', async () => {
    seedStage('st-1', { scheduledDate: new Date('2099-01-01') });

    await productionStageService.startStage('st-1', 'user-1', 'User One', 5);

    expect(stageDoc('st-1').status).toBe('in_progress');
  });
});
