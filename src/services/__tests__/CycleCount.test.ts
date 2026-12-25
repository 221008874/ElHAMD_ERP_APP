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
  permissions: ['inventory:write', 'inventory:transfer'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
  function matches(v: Record<string, unknown>, cs: { field: string; op: string; value: unknown }[], docId?: string) {
    for (const c of cs) {
      if (c.field === '__name__') {
        // documentId() queries compare against the document key, not a field.
        if (c.op === 'in' && !(c.value as unknown[]).includes(docId)) return false;
        if (c.op === '==' && docId !== c.value) return false;
      }
      else if (c.op === '==') { if (v[c.field] !== c.value) return false; }
      else if (c.op === 'in') { if (!(c.value as unknown[]).includes(v[c.field])) return false; }
    }
    return true;
  }
  return {
    collection: (_db: unknown, name: string) => { if (!mockStore.data[name]) mockStore.data[name] = {}; return { id: name, col: name, collectionName: name }; },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: genId() }; }
      if (third === undefined) return { col: second }; return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>; const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName]; if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData); if (cs.length) entries = entries.filter(([id, d]) => matches(d as Record<string, unknown>, cs, id));
      const docs = entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId(); if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    documentId: vi.fn(() => '__name__'),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => { const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined }; return { id: ref.id, exists: () => true, data: () => ({ ...d }) }; },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      }; return cb(txn);
    }),
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = []; return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { AuthorizationService } = await import('../AuthorizationService');
const { InventoryService } = await import('../InventoryService');

const DAY = 86_400_000;
const AS_OF = new Date('2026-06-21T00:00:00Z');
const ago = (days: number) => ({ toDate: () => new Date(AS_OF.getTime() - days * DAY), valueOf: () => AS_OF.getTime() - days * DAY });

function seedBase(cycleCountDays?: { A?: number; B?: number; C?: number }) {
  mockStore.data[COLLECTIONS.SETTINGS] = {
    general: { id: 'general', ...(cycleCountDays ? { cycleCountDays } : {}), createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-a': { id: 'prod-a', code: 'A', name: 'Fast', abcClass: 'A', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'prod-b': { id: 'prod-b', code: 'B', name: 'Mid', abcClass: 'B', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'prod-c': { id: 'prod-c', code: 'C', name: 'Slow', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'prod-fresh': { id: 'prod-fresh', code: 'F', name: 'Fresh', abcClass: 'A', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  // Parent doc the stocktake guards require.
  mockStore.data[COLLECTIONS.WAREHOUSES] = {
    'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  const level = (id: string, productId: string, lastCountedAt?: unknown) => ({
    id, productId, warehouseId: 'wh-1', productName: productId, productCode: productId,
    quantity: 10, reservedQuantity: 0, availableQuantity: 10,
    quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
    ...(lastCountedAt ? { lastCountedAt } : {}),
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  });
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'lvl-a': level('lvl-a', 'prod-a', ago(40)),   // A/30 → due, not overdue (needs 60)
    'lvl-b': level('lvl-b', 'prod-b', ago(200)),  // B/90 → overdue (≥180)
    'lvl-c': level('lvl-c', 'prod-c'),            // C never counted → due, not overdue
    'lvl-fresh': level('lvl-fresh', 'prod-fresh', ago(5)), // A counted 5d ago → not due
  };
}

describe('ABC cycle counting', () => {
  let service: InventoryService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new InventoryService();
  });

  it('computes due/overdue per class with defaults', async () => {
    const due = await service.getDueCycleCounts('wh-1', AS_OF);
    expect(due.map((d) => d.productId).sort()).toEqual(['prod-a', 'prod-b', 'prod-c']);
    const byId = new Map(due.map((d) => [d.productId, d]));
    expect(byId.get('prod-a')).toMatchObject({ abcClass: 'A', frequencyDays: 30, overdue: false });
    expect(byId.get('prod-b')).toMatchObject({ abcClass: 'B', frequencyDays: 90, overdue: true });
    expect(byId.get('prod-c')).toMatchObject({ abcClass: 'C', frequencyDays: 180, overdue: false, daysSinceCount: null });
    // Overdue sorts first
    expect(due[0]!.productId).toBe('prod-b');
  });

  it('honours configured frequencies', async () => {
    seedBase({ A: 7 });
    const due = await service.getDueCycleCounts('wh-1', AS_OF);
    // prod-fresh counted 5d ago: default A/30 would not be due, custom A/7 still not due (due in 2d)
    expect(due.find((d) => d.productId === 'prod-fresh')).toBeUndefined();
    // prod-b counted 200d ago: default B/90 overdue; custom B/150 → due but not overdue
    seedBase({ B: 150 });
    const due2 = await service.getDueCycleCounts('wh-1', AS_OF);
    expect(due2.find((d) => d.productId === 'prod-b')).toMatchObject({ frequencyDays: 150, overdue: false });
  });

  it('generates a draft stocktake from due lines and stamps counts on approve', async () => {
    const take = await service.generateDueCycleCount('wh-1', AS_OF);
    expect(take.status).toBe('draft');
    expect(take.lines.map((l) => l.productId).sort()).toEqual(['prod-a', 'prod-b', 'prod-c']);

    await service.freezeStocktake(take.id);
    await service.recordStocktakeCounts(take.id, [
      { productId: 'prod-a', countedQty: 10 },
      { productId: 'prod-b', countedQty: 10 },
      { productId: 'prod-c', countedQty: 10 },
    ]);
    const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
    vi.mocked(AuthorizationService.requireAllPermissions).mockResolvedValueOnce(approver);
    await service.approveStocktake(take.id);

    // Zero-variance lines still refresh lastCountedAt
    const lvlA = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['lvl-a'] as Record<string, unknown>;
    expect(lvlA.lastCountedAt).toBeDefined();

    // Nothing due anymore right after counting
    const due = await service.getDueCycleCounts('wh-1', new Date(AS_OF.getTime() + DAY));
    expect(due).toHaveLength(0);
  });

  it('throws when nothing is due', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
    await expect(service.generateDueCycleCount('wh-1', AS_OF)).rejects.toThrow(/scope is empty|No cycle counts are due/);
  });
});
