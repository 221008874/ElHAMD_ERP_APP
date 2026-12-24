/**
 * M9 / M13 — production support services: BOM revision supersede integrity and
 * permission gates on the master-data services that feed the plant.
 *
 * M9  BomRevisionService.approveRevision must supersede the previously approved
 *     siblings inside the SAME transaction, with a status re-read, instead of
 *     post-transaction `update(...).catch(() => {})` calls that swallowed
 *     failures and could leave two "approved" revisions driving one BOM.
 * M13 RoutingService mutations and ALL WorkCenterService mutations must go
 *     through AuthorizationService — a work center's costPerHour feeds labor
 *     costing and overheadRate feeds overhead allocation, so an ungated write is
 *     a direct path to restating the ledger.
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
  permissions: ['production:write', 'production:approve'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAnyPermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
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
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (cs.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, cs));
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
      return { col: colRef.id, collectionGroup: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const staged: Array<() => void> = [];
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          staged.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          staged.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } });
        },
        delete: (ref: { col: string; id: string }) => { staged.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
      };
      // Writes are staged and only applied on commit, so a throw inside the
      // callback leaves the store untouched — Firestore transaction semantics.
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
vi.mock('firebase/auth', () => ({ getAuth: () => ({ currentUser: null }) }));

vi.mock('../AccountingService', () => ({
  accountingSettingsService: { getSettings: vi.fn().mockResolvedValue({ currency: 'SAR' }) },
}));

const { AuthorizationService } = await import('../AuthorizationService');
const { bomRevisionService } = await import('../BomRevisionService');
const { routingService } = await import('../RoutingService');
const { workCenterService } = await import('../WorkCenterService');

const step = { stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', setupTimeMinutes: 1, runTimeMinutes: 1, quantityPerStep: 1 };

function doc(col: string, id: string): Record<string, unknown> | undefined {
  return mockStore.data[col]?.[id] as Record<string, unknown> | undefined;
}

function seedRevision(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.BOM_REVISIONS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, bomId: 'bom-1', version: '2.0', revisionNumber: 1, status: 'draft',
    items: [{ productId: 'c1', productCode: 'C1', productName: 'C', quantity: 1, unit: 'pcs', unitCost: 5 }],
    totalCost: 5, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedBom() {
  const col = COLLECTIONS.BOMS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]!['bom-1'] = {
    id: 'bom-1', productId: 'p', name: 'BOM', version: '1.0', status: 'active',
    items: [], totalCost: 0, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedWorkCenter(id: string) {
  const col = COLLECTIONS.WORK_CENTERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, code: id, name: id, costPerHour: 10, overheadRate: 1, capacity: 1, setupTimeMinutes: 0, efficiency: 100,
    status: 'active', createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  return id;
}

function deny() {
  vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));
}

describe('production support services', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
  });

  // ── M9 ───────────────────────────────────────────────────────────────────
  describe('M9 BOM revision supersede is transactional', () => {
    it('promotes the revision and supersedes its approved siblings in one commit', async () => {
      seedBom();
      seedRevision('rev-old', { status: 'approved', version: '1.5' });
      seedRevision('rev-new', { version: '2.0' });

      await bomRevisionService.approveRevision('rev-new');

      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-new')!.status).toBe('approved');
      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-old')!.status).toBe('superseded');
      expect(doc(COLLECTIONS.BOMS, 'bom-1')!.version).toBe('2.0');
    });

    it('leaves non-approved siblings alone', async () => {
      seedBom();
      seedRevision('rev-draft', { status: 'draft' });
      seedRevision('rev-superseded', { status: 'superseded' });
      seedRevision('rev-new');

      await bomRevisionService.approveRevision('rev-new');

      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-draft')!.status).toBe('draft');
      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-superseded')!.status).toBe('superseded');
    });

    /**
     * I3 — revision approval is the SECOND entrance to BOM content, so it must
     * enforce the same boundary `createBom` does.
     *
     * It previously promoted `items` and a client-supplied `totalCost` verbatim
     * with no validation, which made a revision the one way to write a BOM that
     * `createBom` would refuse.
     */
    it('refuses to promote a revision carrying an unpriced line', async () => {
      seedBom();
      seedRevision('rev-new', {
        items: [{ productId: 'c1', productCode: 'C1', productName: 'C', quantity: 1, unit: 'pcs' }],
        totalCost: 5,
      });

      await expect(bomRevisionService.approveRevision('rev-new')).rejects.toThrow(/a unit cost is required/);

      // Nothing committed: the revision stays a draft and the BOM is untouched.
      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-new')!.status).toBe('draft');
      expect(doc(COLLECTIONS.BOMS, 'bom-1')!.version).toBe('1.0');
    });

    it('re-derives totalCost from the items instead of trusting the revision', async () => {
      seedBom();
      seedRevision('rev-new', {
        items: [{ productId: 'c1', productCode: 'C1', productName: 'C', quantity: 4, unit: 'pcs', unitCost: 5 }],
        // Deliberately inconsistent with its own items.
        totalCost: 999999,
      });

      await bomRevisionService.approveRevision('rev-new');

      // 4 × 5 = 20, not the 999999 the revision claimed.
      expect(doc(COLLECTIONS.BOMS, 'bom-1')!.totalCost).toBe(20);
    });

    it('never promotes a NaN total, even from a revision that already holds one', async () => {
      seedBom();
      seedRevision('rev-new', { totalCost: Number.NaN });

      await bomRevisionService.approveRevision('rev-new');

      const stored = doc(COLLECTIONS.BOMS, 'bom-1')!.totalCost as number;
      expect(Number.isNaN(stored)).toBe(false);
      expect(stored).toBe(5); // derived: 1 × 5
    });

    it('accepts an explicitly free component (unitCost 0) in a revision', async () => {
      seedBom();
      seedRevision('rev-new', {
        items: [{ productId: 'c1', productCode: 'C1', productName: 'C', quantity: 2, unit: 'pcs', unitCost: 0 }],
        totalCost: 999999,
      });

      await bomRevisionService.approveRevision('rev-new');

      expect(doc(COLLECTIONS.BOMS, 'bom-1')!.totalCost).toBe(0);
    });

    it('rolls the whole commit back when the parent BOM is missing', async () => {
      seedRevision('rev-old', { status: 'approved', bomId: 'bom-missing' });
      seedRevision('rev-new', { bomId: 'bom-missing' });

      await expect(bomRevisionService.approveRevision('rev-new')).rejects.toThrow('Parent BOM not found');

      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-new')!.status).toBe('draft');
      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-old')!.status).toBe('approved');
    });

    it('records the superseded ids in the audit entry', async () => {
      seedBom();
      seedRevision('rev-old', { status: 'approved' });
      seedRevision('rev-new');
      await bomRevisionService.approveRevision('rev-new');

      const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, unknown>[];
      const entry = audits.find((a) => a.action === 'BOM_REVISION_APPROVED');
      expect(entry).toBeDefined();
      expect((entry!.details as Record<string, unknown>).superseded).toEqual(['rev-old']);
    });

    it('supersedeRevision only transitions a draft or approved revision', async () => {
      seedRevision('rev-1', { status: 'approved' });
      await bomRevisionService.supersedeRevision('rev-1');
      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-1')!.status).toBe('superseded');
    });

    it('supersedeRevision still cancels a draft, the path the revisions dialog uses', async () => {
      seedRevision('rev-draft', { status: 'draft' });
      await bomRevisionService.supersedeRevision('rev-draft');
      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-draft')!.status).toBe('superseded');
    });

    it('supersedeRevision refuses an already superseded revision and commits nothing', async () => {
      seedRevision('rev-1', { status: 'superseded' });
      await expect(bomRevisionService.supersedeRevision('rev-1'))
        .rejects.toThrow(/Only draft or approved revisions can be superseded/);
      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-1')!.status).toBe('superseded');
    });

    it('supersedeRevision refuses a missing revision', async () => {
      await expect(bomRevisionService.supersedeRevision('nope')).rejects.toThrow('Revision not found');
    });

    it('gates both revision mutations on production:write', async () => {
      seedBom();
      seedRevision('rev-new');
      deny();
      await expect(bomRevisionService.approveRevision('rev-new')).rejects.toThrow('PERMISSION_DENIED');
      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-new')!.status).toBe('draft');

      seedRevision('rev-appr', { status: 'approved' });
      deny();
      await expect(bomRevisionService.supersedeRevision('rev-appr')).rejects.toThrow('PERMISSION_DENIED');
      expect(doc(COLLECTIONS.BOM_REVISIONS, 'rev-appr')!.status).toBe('approved');
    });
  });

  // ── M13: RoutingService ───────────────────────────────────────────────────
  describe('M13 RoutingService mutations are permission-gated', () => {
    it('gates createRouting', async () => {
      deny();
      await expect(routingService.createRouting({ productId: 'p', name: 'R', version: '1', steps: [step] }))
        .rejects.toThrow('PERMISSION_DENIED');
      expect(Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_ROUTINGS] ?? {})).toHaveLength(0);
    });

    it('gates updateRouting', async () => {
      const routing = await routingService.createRouting({ productId: 'p', name: 'R', version: '1', steps: [step] });
      deny();
      await expect(routingService.updateRouting(routing.id, { standardLaborCostPerUnit: 9 }))
        .rejects.toThrow('PERMISSION_DENIED');
      expect(doc(COLLECTIONS.PRODUCTION_ROUTINGS, routing.id)!.standardLaborCostPerUnit).toBeUndefined();
    });

    it('gates activateRouting', async () => {
      const routing = await routingService.createRouting({ productId: 'p', name: 'R', version: '1', steps: [step] });
      deny();
      await expect(routingService.activateRouting(routing.id)).rejects.toThrow('PERMISSION_DENIED');
      expect(doc(COLLECTIONS.PRODUCTION_ROUTINGS, routing.id)!.status).toBe('draft');
    });

    it('gates archiveRouting', async () => {
      const routing = await routingService.createRouting({ productId: 'p', name: 'R', version: '1', steps: [step] });
      deny();
      await expect(routingService.archiveRouting(routing.id)).rejects.toThrow('PERMISSION_DENIED');
      expect(doc(COLLECTIONS.PRODUCTION_ROUTINGS, routing.id)!.status).toBe('draft');
    });

    it('gates cloneRouting', async () => {
      const routing = await routingService.createRouting({ productId: 'p', name: 'R', version: '1', steps: [step] });
      deny();
      await expect(routingService.cloneRouting(routing.id, '2.0')).rejects.toThrow('PERMISSION_DENIED');
      expect(Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_ROUTINGS] ?? {})).toHaveLength(1);
    });

    it('leaves the read paths open', async () => {
      await routingService.createRouting({ productId: 'p', name: 'R', version: '1', steps: [step] });
      await expect(routingService.listRoutings()).resolves.toBeTruthy();
      await expect(routingService.getRoutingsByProduct('p')).resolves.toBeTruthy();
      await expect(routingService.getActiveRoutings()).resolves.toBeTruthy();
    });
  });

  // ── M13: WorkCenterService ────────────────────────────────────────────────
  describe('M13 every WorkCenterService mutation is permission-gated', () => {
    it('gates createWorkCenter', async () => {
      deny();
      await expect(workCenterService.createWorkCenter({ code: 'WC-9', name: 'New' }))
        .rejects.toThrow('PERMISSION_DENIED');
      expect(Object.keys(mockStore.data[COLLECTIONS.WORK_CENTERS] ?? {})).toHaveLength(0);
    });

    it('gates updateWorkCenter, so a costPerHour restatement cannot bypass the check', async () => {
      const id = seedWorkCenter('wc-existing');
      deny();
      await expect(workCenterService.updateWorkCenter(id, { costPerHour: 9999, overheadRate: 9999 }))
        .rejects.toThrow('PERMISSION_DENIED');
      expect(doc(COLLECTIONS.WORK_CENTERS, id)!.costPerHour).toBe(10);
      expect(doc(COLLECTIONS.WORK_CENTERS, id)!.overheadRate).toBe(1);
    });

    it('gates updateStatus', async () => {
      const id = seedWorkCenter('wc-existing');
      deny();
      await expect(workCenterService.updateStatus(id, 'inactive' as never)).rejects.toThrow('PERMISSION_DENIED');
      expect(doc(COLLECTIONS.WORK_CENTERS, id)!.status).toBe('active');
    });

    it('gates recordMaintenance', async () => {
      const id = seedWorkCenter('wc-existing');
      deny();
      await expect(workCenterService.recordMaintenance(id, new Date('2027-01-01')))
        .rejects.toThrow('PERMISSION_DENIED');
      expect(doc(COLLECTIONS.WORK_CENTERS, id)!.lastMaintenanceDate).toBeUndefined();
    });

    it('still writes when the permission is granted', async () => {
      const created = await workCenterService.createWorkCenter({ code: 'WC-9', name: 'New' });
      expect(created.status).toBe('active');
      await workCenterService.updateWorkCenter(created.id, { costPerHour: 42 });
      expect(doc(COLLECTIONS.WORK_CENTERS, created.id)!.costPerHour).toBe(42);
      await workCenterService.updateStatus(created.id, 'maintenance' as never);
      expect(doc(COLLECTIONS.WORK_CENTERS, created.id)!.status).toBe('maintenance');
      await workCenterService.recordMaintenance(created.id, new Date('2027-01-01'));
      expect(doc(COLLECTIONS.WORK_CENTERS, created.id)!.status).toBe('active');
    });

    it('leaves the read paths open', async () => {
      seedWorkCenter('wc-read');
      await expect(workCenterService.listWorkCenters()).resolves.toBeTruthy();
      await expect(workCenterService.getAvailableWorkCenters()).resolves.toBeTruthy();
      await expect(workCenterService.getWorkCenterByCode('wc-read')).resolves.toBeTruthy();
    });
  });
});
