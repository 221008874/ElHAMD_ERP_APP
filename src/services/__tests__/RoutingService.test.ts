/**
 * H3 / H4 — routing standard costs and activation.
 *
 * H4  createRouting persists the standard material/labor/overhead cost per unit
 *     and an estimated cost per unit (previously hardcoded 0), rejecting
 *     negative / non-finite money values.
 * H3  activateRouting promotes a draft routing and blocks an overlapping
 *     active routing for the same product+plant+window.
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
  roleId: 'admin',
  permissions: ['production:write'] as any,
}));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
  function matches(v: Record<string, unknown>, cs: { field: string; op: string; value: unknown }[]) {
    for (const c of cs) {
      if (c.op === '==') { if (v[c.field] !== c.value) return false; }
      else if (c.op === 'in') { if (!(c.value as unknown[]).includes(v[c.field])) return false; }
    }
    return true;
  }
  return {
    collection: (_db: unknown, name: string) => { if (!mockStore.data[name]) mockStore.data[name] = {}; return { id: name, col: name, collectionName: name }; },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: genId() }; }
      if (third === undefined) return { col: second, id: genId() };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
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
      if (activeConstraints.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, activeConstraints));
      return {
        docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _i, ...rest } = d; return rest; } })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    }),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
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
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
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
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

const { routingService } = await import('../RoutingService');

const step = { stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 20, quantityPerStep: 1 };

function stored(id: string): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.PRODUCTION_ROUTINGS]![id]!;
}

describe('RoutingService standard costs', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
  });

  // ── H4: standard costs are persisted, not hardcoded to 0 ────────────────────
  it('persists the three standard per-unit costs and the estimated cost', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
      standardMaterialCostPerUnit: 10,
      standardLaborCostPerUnit: 4.5,
      standardOverheadCostPerUnit: 2.25,
    });
    expect(routing.standardMaterialCostPerUnit).toBe(10);
    expect(routing.standardLaborCostPerUnit).toBe(4.5);
    expect(routing.standardOverheadCostPerUnit).toBe(2.25);
    expect(routing.estimatedCostPerUnit).toBe(16.75);
    const doc = stored(routing.id);
    expect(doc.standardMaterialCostPerUnit).toBe(10);
    expect(doc.estimatedCostPerUnit).toBe(16.75);
  });

  it('honours an explicit estimatedCostPerUnit over the computed sum', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
      standardMaterialCostPerUnit: 10, estimatedCostPerUnit: 99,
    });
    expect(routing.estimatedCostPerUnit).toBe(99);
  });

  it('keeps estimatedCostPerUnit at 0 when no standard cost is configured', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
    });
    expect(routing.estimatedCostPerUnit).toBe(0);
  });

  it('rejects a negative standard cost', async () => {
    await expect(routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
      standardMaterialCostPerUnit: -1,
    })).rejects.toThrow(/standardMaterialCostPerUnit cannot be negative/);
  });

  it('rejects a non-finite standard cost', async () => {
    await expect(routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
      standardLaborCostPerUnit: Number.NaN,
    })).rejects.toThrow(/standardLaborCostPerUnit must be a finite number/);
  });

  it('rejects a negative estimated cost', async () => {
    await expect(routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
      estimatedCostPerUnit: -5,
    })).rejects.toThrow(/estimatedCostPerUnit cannot be negative/);
  });

  it('accepts a zero standard cost (a cost component that is genuinely free)', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
      standardOverheadCostPerUnit: 0, standardMaterialCostPerUnit: 3,
    });
    expect(routing.standardOverheadCostPerUnit).toBe(0);
    expect(routing.estimatedCostPerUnit).toBe(3);
  });

  it('recomputes the estimated cost when a standard cost is edited', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
      standardMaterialCostPerUnit: 10, standardLaborCostPerUnit: 5,
    });
    await routingService.updateRouting(routing.id, { standardMaterialCostPerUnit: 20 });
    expect(stored(routing.id).estimatedCostPerUnit).toBe(25);
  });

  it('rejects a negative standard cost on update', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
    });
    await expect(routingService.updateRouting(routing.id, { standardOverheadCostPerUnit: -2 }))
      .rejects.toThrow(/standardOverheadCostPerUnit cannot be negative/);
  });

  it('carries the standard costs onto a clone', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
      standardMaterialCostPerUnit: 7, standardLaborCostPerUnit: 3,
    });
    const clone = await routingService.cloneRouting(routing.id, '2.0');
    expect(clone.standardMaterialCostPerUnit).toBe(7);
    expect(clone.standardLaborCostPerUnit).toBe(3);
    expect(clone.estimatedCostPerUnit).toBe(10);
  });

  // ── H3: activation is reachable and guarded ─────────────────────────────────
  it('activates a draft routing', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
    });
    await routingService.activateRouting(routing.id);
    expect(stored(routing.id).status).toBe('active');
  });

  it('refuses to activate an already active routing', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
    });
    await routingService.activateRouting(routing.id);
    await expect(routingService.activateRouting(routing.id)).rejects.toThrow(/already active/);
  });

  it('blocks a second overlapping active routing for the same product+plant', async () => {
    const first = await routingService.createRouting({
      productId: 'prod-1', name: 'A', version: '1.0', steps: [step],
    });
    const second = await routingService.createRouting({
      productId: 'prod-1', name: 'B', version: '1.0', steps: [step],
    });
    await routingService.activateRouting(first.id);
    await expect(routingService.activateRouting(second.id)).rejects.toThrow(/already has an active routing/);
    expect(stored(second.id).status).toBe('draft');
  });

  it('allows a non-overlapping window for the same product', async () => {
    const first = await routingService.createRouting({
      productId: 'prod-1', name: 'A', version: '1.0', steps: [step],
      effectiveFrom: new Date('2026-01-01'), effectiveTo: new Date('2026-06-30'),
    });
    const second = await routingService.createRouting({
      productId: 'prod-1', name: 'B', version: '1.0', steps: [step],
      effectiveFrom: new Date('2026-07-01'), effectiveTo: new Date('2026-12-31'),
    });
    await routingService.activateRouting(first.id);
    await routingService.activateRouting(second.id);
    expect(stored(second.id).status).toBe('active');
  });

  it('frees the slot after archiving the active routing', async () => {
    const first = await routingService.createRouting({
      productId: 'prod-1', name: 'A', version: '1.0', steps: [step],
    });
    const second = await routingService.createRouting({
      productId: 'prod-1', name: 'B', version: '1.0', steps: [step],
    });
    await routingService.activateRouting(first.id);
    await routingService.archiveRouting(first.id);
    await routingService.activateRouting(second.id);
    expect(stored(second.id).status).toBe('active');
  });

  // ── H3: activation is serialised through a contention document ─────────────
  it('writes an activation claim and releases it on archive', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
    });
    await routingService.activateRouting(routing.id);

    const claimId = `prod-1__global`;
    const claim = mockStore.data[COLLECTIONS.ROUTING_ACTIVATION_CLAIMS]![claimId] as { claims: Array<{ routingId: string }> };
    expect(claim.claims.map((c) => c.routingId)).toEqual([routing.id]);

    await routingService.archiveRouting(routing.id);
    const after = mockStore.data[COLLECTIONS.ROUTING_ACTIVATION_CLAIMS]![claimId] as { claims: unknown[] };
    expect(after.claims).toEqual([]);
  });

  it('blocks an activation that overlaps a committed claim, even with no active routing visible', async () => {
    // The claim is the authority a concurrent activation collides on: the
    // winner may not be visible through the (non-transactional) query yet.
    mockStore.data[COLLECTIONS.ROUTING_ACTIVATION_CLAIMS] = {
      'prod-1__global': {
        id: 'prod-1__global', productId: 'prod-1', plantId: null,
        claims: [{ routingId: 'other', name: 'Concurrent', version: '9.0', fromMs: -Number.MAX_SAFE_INTEGER, toMs: Number.MAX_SAFE_INTEGER }],
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Mine', version: '1.0', steps: [step],
    });
    await expect(routingService.activateRouting(routing.id))
      .rejects.toThrow(/already has an active routing.*Concurrent v9\.0/);
    expect(stored(routing.id).status).toBe('draft');
  });

  it('refuses to move an ACTIVE routing\'s plant or window in place', async () => {
    const routing = await routingService.createRouting({
      productId: 'prod-1', name: 'Main', version: '1.0', steps: [step],
    });
    await routingService.activateRouting(routing.id);
    await expect(routingService.updateRouting(routing.id, { effectiveTo: mockTimestamp as never }))
      .rejects.toThrow(/is active: archive it before changing its plant or effective window/);
    // Content edits are still allowed.
    await routingService.updateRouting(routing.id, { notes: 'tuned' });
    expect(stored(routing.id).notes).toBe('tuned');
  });
});
