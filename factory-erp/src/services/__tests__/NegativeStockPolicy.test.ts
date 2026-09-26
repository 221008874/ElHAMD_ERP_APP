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
      let entries = Object.entries(colData); if (cs.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, cs));
      const docs = entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    }),
    addDoc: vi.fn(async () => ({ id: 'x', col: 'x' })), updateDoc: vi.fn(async () => {}), deleteDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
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

const { InventoryService } = await import('../InventoryService');
const { InventoryTransactionService } = await import('../InventoryTransactionService');

function seedLevel(warehouseId: string) {
  if (!mockStore.data[COLLECTIONS.STOCK_LEVELS]) mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
  mockStore.data[COLLECTIONS.STOCK_LEVELS]![`lvl-${warehouseId}`] = {
    id: `lvl-${warehouseId}`, productId: 'prod-1', warehouseId,
    quantity: 5, reservedQuantity: 0, availableQuantity: 5,
    quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedBase(globalAllow: boolean) {
  mockStore.data[COLLECTIONS.SETTINGS] = {
    general: { id: 'general', allowNegativeStock: globalAllow, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.WAREHOUSES] = {
    'wh-loose': { id: 'wh-loose', code: 'WL', name: 'Loose', allowNegativeStock: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'wh-strict': { id: 'wh-strict', code: 'WS', name: 'Strict', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'wh-deny': { id: 'wh-deny', code: 'WD', name: 'Deny', allowNegativeStock: false, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

describe('per-warehouse negative-stock policy', () => {
  let service: InventoryService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    service = new InventoryService();
  });

  it('resolves warehouse override first, then global', async () => {
    seedBase(false);
    expect(await InventoryTransactionService.resolveNegativeStockAllowed('wh-loose')).toBe(true);
    expect(await InventoryTransactionService.resolveNegativeStockAllowed('wh-strict')).toBe(false);
    expect(await InventoryTransactionService.resolveNegativeStockAllowed('wh-missing')).toBe(false);
    expect(await InventoryTransactionService.resolveNegativeStockAllowed()).toBe(false);
    seedBase(true);
    expect(await InventoryTransactionService.resolveNegativeStockAllowed('wh-deny')).toBe(false);
    expect(await InventoryTransactionService.resolveNegativeStockAllowed('wh-strict')).toBe(true);
  });

  it('warehouse override allows negative while global forbids', async () => {
    seedBase(false);
    seedLevel('wh-loose');
    seedLevel('wh-strict');
    const loose = await service.updateStockQuantity('prod-1', 'wh-loose', -10, 'Widget', 'PC-1');
    expect(loose.quantity).toBe(-5);
    await expect(service.updateStockQuantity('prod-1', 'wh-strict', -10, 'Widget', 'PC-1')).rejects.toThrow(/Insufficient unreserved stock/);
    expect((mockStore.data[COLLECTIONS.STOCK_LEVELS]!['lvl-wh-strict'] as Record<string, unknown>).quantity).toBe(5);
  });

  it('does not create a missing stock level below zero on a strict warehouse', async () => {
    seedBase(false);
    await expect(service.updateStockQuantity('prod-missing', 'wh-deny', -1, 'Widget', 'PC-1')).rejects.toThrow(/Insufficient unreserved stock/);
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]?.['prod-missing_wh-deny']).toBeUndefined();
  });

  it('creates a missing negative stock level on a permissive warehouse', async () => {
    seedBase(false);
    const level = await service.updateStockQuantity('prod-missing', 'wh-loose', -1, 'Widget', 'PC-1');
    expect(level).toMatchObject({ quantity: -1, availableQuantity: -1 });
  });

  it('rejects negative count adjustments even on a permissive warehouse', async () => {
    seedBase(false);
    await expect(
      service.createAdjustment('prod-1', 'wh-loose', -1, 'COUNT_CORRECTION'),
    ).rejects.toThrow('Adjusted quantity must be a non-negative finite number');
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]).toBeUndefined();
    expect(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS]).toBeUndefined();
  });

  it('warehouse deny wins over a permissive global', async () => {
    seedBase(true);
    seedLevel('wh-deny');
    await expect(service.updateStockQuantity('prod-1', 'wh-deny', -10, 'Widget', 'PC-1')).rejects.toThrow(/Insufficient unreserved stock/);
  });
});
