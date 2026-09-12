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
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }
  function matches(docVal: Record<string, unknown>, constraints: { field: string; op: string; value: unknown }[]) {
    for (const c of constraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        if (!(c.value as unknown[]).includes(docVal[c.field])) return false;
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
      if (third === undefined) return { col: second };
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
      const constraints = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (constraints.length > 0) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, constraints));
      return {
        docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => d) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (mockStore.data[ref.col]?.[ref.id]) {
            mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
          }
        },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      };
      return cb(txn);
    }),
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
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { InventoryService } = await import('../InventoryService');

function seedBins() {
  const bin = (id: string, extra: Record<string, unknown> = {}) => ({
    id, warehouseId: 'wh-1', zoneId: 'z-1', name: id, code: id,
    capacity: 100, currentOccupancy: 0,
    isActive: true, isPickable: true, isReceivable: true,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...extra,
  });
  mockStore.data[COLLECTIONS.WAREHOUSE_BINS] = {
    'bin-A': bin('bin-A'),
    'bin-B': bin('bin-B', { capacity: 10 }),
    'bin-dead': bin('bin-dead', { isActive: false }),
    'bin-nopick': bin('bin-nopick', { isPickable: false }),
    'bin-norecv': bin('bin-norecv', { isReceivable: false }),
    'bin-wh2': bin('bin-wh2', { warehouseId: 'wh-2' }),
  };
}

function balance(productId: string, binId: string) {
  return mockStore.data[COLLECTIONS.STOCK_BIN_BALANCES]?.[`${productId}_${binId}`] as Record<string, unknown> | undefined;
}

function occupancy(binId: string) {
  return (mockStore.data[COLLECTIONS.WAREHOUSE_BINS]?.[binId] as Record<string, unknown>)?.currentOccupancy;
}

describe('bin-level balances', () => {
  let service: InventoryService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBins();
    service = new InventoryService();
  });

  it('putaway creates a balance and raises occupancy', async () => {
    await service.putawayToBin('prod-1', 'wh-1', 'bin-A', 30);
    expect(balance('prod-1', 'bin-A')?.quantity).toBe(30);
    expect(occupancy('bin-A')).toBe(30);
  });

  it('putaway beyond capacity is rejected with nothing written', async () => {
    await expect(service.putawayToBin('prod-1', 'wh-1', 'bin-B', 11)).rejects.toThrow(/capacity exceeded/);
    expect(balance('prod-1', 'bin-B')).toBeUndefined();
    expect(occupancy('bin-B')).toBe(0);
  });

  it('putaway validates bin state and warehouse', async () => {
    await expect(service.putawayToBin('prod-1', 'wh-1', 'bin-dead', 1)).rejects.toThrow(/inactive/);
    await expect(service.putawayToBin('prod-1', 'wh-1', 'bin-norecv', 1)).rejects.toThrow(/not receivable/);
    await expect(service.putawayToBin('prod-1', 'wh-1', 'bin-wh2', 1)).rejects.toThrow(/does not belong/);
    await expect(service.putawayToBin('prod-1', 'wh-1', 'bin-A', 0)).rejects.toThrow(/must be positive/);
  });

  it('pick decrements balance and occupancy, never below zero', async () => {
    await service.putawayToBin('prod-1', 'wh-1', 'bin-A', 10);
    await service.pickFromBin('prod-1', 'wh-1', 'bin-A', 4);
    expect(balance('prod-1', 'bin-A')?.quantity).toBe(6);
    expect(occupancy('bin-A')).toBe(6);
    await expect(service.pickFromBin('prod-1', 'wh-1', 'bin-A', 7)).rejects.toThrow(/Insufficient bin stock/);
    expect(balance('prod-1', 'bin-A')?.quantity).toBe(6);
  });

  it('pick from a non-pickable bin is rejected', async () => {
    await service.putawayToBin('prod-1', 'wh-1', 'bin-A', 5);
    // move some into nopick via direct seed to isolate the pickable guard
    mockStore.data[COLLECTIONS.STOCK_BIN_BALANCES]!['prod-1_bin-nopick'] = {
      id: 'prod-1_bin-nopick', productId: 'prod-1', warehouseId: 'wh-1', binId: 'bin-nopick', zoneId: 'z-1', quantity: 5,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
    await expect(service.pickFromBin('prod-1', 'wh-1', 'bin-nopick', 1)).rejects.toThrow(/not pickable/);
  });

  it('moveBetweenBins transfers atomically and enforces both ends', async () => {
    await service.putawayToBin('prod-1', 'wh-1', 'bin-A', 10);
    await service.moveBetweenBins('prod-1', 'wh-1', 'bin-A', 'bin-B', 4);
    expect(balance('prod-1', 'bin-A')?.quantity).toBe(6);
    expect(balance('prod-1', 'bin-B')?.quantity).toBe(4);
    expect(occupancy('bin-A')).toBe(6);
    expect(occupancy('bin-B')).toBe(4);
    await expect(service.moveBetweenBins('prod-1', 'wh-1', 'bin-A', 'bin-B', 7)).rejects.toThrow(/Insufficient bin stock/);
    await expect(service.moveBetweenBins('prod-1', 'wh-1', 'bin-A', 'bin-A', 1)).rejects.toThrow(/must differ/);
  });

  it('move into a bin without room is rejected', async () => {
    await service.putawayToBin('prod-1', 'wh-1', 'bin-A', 20);
    await service.putawayToBin('prod-1', 'wh-1', 'bin-B', 8);
    await expect(service.moveBetweenBins('prod-1', 'wh-1', 'bin-A', 'bin-B', 5)).rejects.toThrow(/capacity exceeded/);
    expect(balance('prod-1', 'bin-A')?.quantity).toBe(20);
    expect(balance('prod-1', 'bin-B')?.quantity).toBe(8);
  });

  it('getBinBalances filters by product and bin', async () => {
    await service.putawayToBin('prod-1', 'wh-1', 'bin-A', 5);
    await service.putawayToBin('prod-2', 'wh-1', 'bin-A', 7);
    expect((await service.getBinBalances({ productId: 'prod-1' })).map((b) => b.binId)).toEqual(['bin-A']);
    expect(await service.getBinBalances({ productId: 'nope' })).toHaveLength(0);
    expect((await service.getBinBalances({ binId: 'bin-A' }))).toHaveLength(2);
  });
});
