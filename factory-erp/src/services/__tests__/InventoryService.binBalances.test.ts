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

/**
 * A bin is a location INSIDE a stock level, so the warehouse must actually hold
 * the goods (the put-away guard refuses bin balances above on-hand stock).
 */
function seedStockLevels() {
  const level = (productId: string, quantity: number) => ({
    id: `${productId}_wh-1`,
    productId, warehouseId: 'wh-1', productName: productId, productCode: '',
    quantity, reservedQuantity: 0, quarantinedQuantity: 0, blockedQuantity: 0,
    availableQuantity: quantity, minimumStockLevel: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  });
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'prod-1_wh-1': level('prod-1', 1000),
    'prod-2_wh-1': level('prod-2', 1000),
  };
}

function balance(productId: string, binId: string) {
  return mockStore.data[COLLECTIONS.STOCK_BIN_BALANCES]?.[`${productId}_${binId}`] as Record<string, unknown> | undefined;
}

function seedPostedGr(id = 'gr-1', qty = 10) {
  if (!mockStore.data[COLLECTIONS.GOODS_RECEIPTS]) mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {};
  mockStore.data[COLLECTIONS.GOODS_RECEIPTS]![id] = {
    id, grNumber: 'GR-1', purchaseOrderId: 'po-1', warehouseId: 'wh-1', receivedBy: 'u1',
    status: 'posted',
    items: [{ productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: qty, unit: 'pcs', unitPrice: 5, totalPrice: 5 * qty }],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function grPutAway(id = 'gr-1') {
  return (mockStore.data[COLLECTIONS.GOODS_RECEIPTS]?.[id] as Record<string, unknown> | undefined)?.putAway as Record<string, number> | undefined;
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
    seedStockLevels();
    service = new InventoryService();
  });

  it('putaway creates a balance and raises occupancy', async () => {
    await service.putawayToBin('prod-1', 'wh-1', 'bin-A', 30);
    expect(balance('prod-1', 'bin-A')?.quantity).toBe(30);
    expect(occupancy('bin-A')).toBe(30);
  });

  it('putaway cannot exceed what the warehouse holds on hand', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-1_wh-1']!.quantity = 2;
    await expect(service.putawayToBin('prod-1', 'wh-1', 'bin-A', 3))
      .rejects.toThrow(/only 2 on hand/);
    expect(balance('prod-1', 'bin-A')).toBeUndefined();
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

  it('putawayGoodsReceiptItem persists progress on the GR and bins the stock', async () => {
    seedPostedGr('gr-1', 10);
    const done = await service.putawayGoodsReceiptItem('gr-1', 'prod-1', 'bin-A', 6);
    expect(done).toEqual({ 'prod-1': 6 });
    expect(grPutAway('gr-1')).toEqual({ 'prod-1': 6 });
    expect(balance('prod-1', 'bin-A')?.quantity).toBe(6);
    expect(occupancy('bin-A')).toBe(6);
  });

  it('putawayGoodsReceiptItem cannot exceed received quantity', async () => {
    seedPostedGr('gr-1', 10);
    await service.putawayGoodsReceiptItem('gr-1', 'prod-1', 'bin-A', 7);
    await expect(service.putawayGoodsReceiptItem('gr-1', 'prod-1', 'bin-A', 4)).rejects.toThrow(/exceeds remaining/);
    // failed confirm wrote nothing: progress and bins unchanged
    expect(grPutAway('gr-1')).toEqual({ 'prod-1': 7 });
    expect(balance('prod-1', 'bin-A')?.quantity).toBe(7);
    expect(occupancy('bin-A')).toBe(7);
  });

  it('putawayGoodsReceiptItem completes across confirms then blocks further puts', async () => {
    seedPostedGr('gr-1', 10);
    await service.putawayGoodsReceiptItem('gr-1', 'prod-1', 'bin-A', 6);
    await service.putawayGoodsReceiptItem('gr-1', 'prod-1', 'bin-B', 4);
    expect(grPutAway('gr-1')).toEqual({ 'prod-1': 10 });
    await expect(service.putawayGoodsReceiptItem('gr-1', 'prod-1', 'bin-A', 1)).rejects.toThrow(/fully put away/);
    expect(balance('prod-1', 'bin-A')?.quantity).toBe(6);
    expect(balance('prod-1', 'bin-B')?.quantity).toBe(4);
  });

  it('putawayGoodsReceiptItem rejects draft receipts, unknown products, and bin violations', async () => {
    seedPostedGr('gr-1', 10);
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS]!['gr-draft'] = {
      ...(mockStore.data[COLLECTIONS.GOODS_RECEIPTS]!['gr-1'] as Record<string, unknown>),
      id: 'gr-draft', status: 'draft',
    };
    await expect(service.putawayGoodsReceiptItem('gr-draft', 'prod-1', 'bin-A', 1)).rejects.toThrow(/posted goods receipts/);
    await expect(service.putawayGoodsReceiptItem('gr-1', 'prod-9', 'bin-A', 1)).rejects.toThrow(/not on this goods receipt/);
    await expect(service.putawayGoodsReceiptItem('gr-missing', 'prod-1', 'bin-A', 1)).rejects.toThrow(/Goods receipt not found/);
    seedPostedGr('gr-cap', 20);
    await expect(service.putawayGoodsReceiptItem('gr-cap', 'prod-1', 'bin-B', 11)).rejects.toThrow(/capacity exceeded/);
    expect(grPutAway('gr-1')).toBeUndefined();
    expect(balance('prod-1', 'bin-B')).toBeUndefined();
  });

  it('getBinBalances filters by product and bin', async () => {
    await service.putawayToBin('prod-1', 'wh-1', 'bin-A', 5);
    await service.putawayToBin('prod-2', 'wh-1', 'bin-A', 7);
    expect((await service.getBinBalances({ productId: 'prod-1' })).map((b) => b.binId)).toEqual(['bin-A']);
    expect(await service.getBinBalances({ productId: 'nope' })).toHaveLength(0);
    expect((await service.getBinBalances({ binId: 'bin-A' }))).toHaveLength(2);
  });
});
