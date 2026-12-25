import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { AuthorizationService } from '../AuthorizationService';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  rotateTxnItemKeys: false,
  beforeTxnTransferRead: null as null | (() => void),
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['inventory:write', 'inventory:transfer'],
}));

function mapItemKeys(value: unknown, by: number): unknown {
  if (Array.isArray(value)) return value.map((entry) => mapItemKeys(entry, by));
  if (value instanceof Date) return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length < 2) return { ...record };
    const shift = ((by % keys.length) + keys.length) % keys.length;
    const out: Record<string, unknown> = {};
    for (const key of keys.slice(shift).concat(keys.slice(0, shift))) {
      out[key] = mapItemKeys(record[key], by);
    }
    return out;
  }
  return value;
}

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(docVal: Record<string, unknown>, constraints: { field: string; op: string; value: unknown }[]): boolean {
    for (const c of constraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        if (!(c.value as unknown[]).includes(docVal[c.field])) return false;
      }
    }
    return true;
  }

  function readTransfer(ref: { col: string; id: string }, keyShift: number) {
    const docData = mockStore.data[ref.col]?.[ref.id];
    if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
    const shaped = keyShift === 0 ? { ...docData } : mapItemKeys(docData, keyShift);
    return { id: ref.id, exists: () => true, data: () => shaped as Record<string, unknown> };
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
    getDoc: vi.fn(async (ref: { col: string; id: string }) => readTransfer(ref, 0)),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const constraints = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (constraints.length > 0) {
        entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>, constraints));
      }
      return {
        docs: entries.map(([id, d]) => {
          const { id: _id, ...rest } = d;
          return { id, data: () => rest };
        }),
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
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn((_field: string, _dir?: string) => ({})),
    limit: vi.fn((_n: number) => ({})),
    startAfter: vi.fn((_cursor: unknown) => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: () => ({ toDate: () => mockTimestamp }),
      fromDate: (d: Date) => ({ toDate: () => d }),
    },
    runTransaction: vi.fn(async (_db: unknown, callback: (txn: unknown) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const isTransfer = ref.col === COLLECTIONS.STOCK_TRANSFERS;
          if (isTransfer && mockStore.beforeTxnTransferRead) mockStore.beforeTxnTransferRead();
          return readTransfer(ref, isTransfer && mockStore.rotateTxnItemKeys ? 1 : 0);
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
        delete: (ref: { col: string; id: string }) => {
          delete mockStore.data[ref.col]?.[ref.id];
        },
      };
      return callback(txn);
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
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { InventoryService } = await import('../InventoryService');

function seedStockLevel(productId: string, warehouseId: string, quantity: number) {
  const col = COLLECTIONS.STOCK_LEVELS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = 'level-' + (++mockStore.docCounter);
  mockStore.data[col][id] = {
    id,
    productId,
    warehouseId,
    productName: 'Widget',
    productCode: 'PRD-001',
    quantity,
    reservedQuantity: 0,
    availableQuantity: quantity,
    quarantinedQuantity: 0,
    blockedQuantity: 0,
    minimumStockLevel: 0,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

function seedApprovedTransfer(): string {
  const col = COLLECTIONS.STOCK_TRANSFERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = 'tf-1';
  mockStore.data[col][id] = {
    id,
    sourceWarehouseId: 'wh-source',
    destinationWarehouseId: 'wh-dest',
    items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5 }],
    status: 'approved',
    notes: 'concurrency guard',
    transferNumber: 'TRF-000001',
    createdBy: 'user-2',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  return id;
}

describe('InventoryService.completeTransfer concurrency guard', () => {
  let service: InstanceType<typeof InventoryService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.rotateTxnItemKeys = false;
    mockStore.beforeTxnTransferRead = null;
    vi.clearAllMocks();
    service = new InventoryService();
    seedStockLevel('prod-1', 'wh-source', 50);
    seedStockLevel('prod-1', 'wh-dest', 10);
  });

  it('completes when the two reads return the same items in a different key order', async () => {
    const id = seedApprovedTransfer();
    mockStore.rotateTxnItemKeys = true;

    await service.completeTransfer(id);

    const stored = await service.stockTransfers.getById(id);
    expect(stored!.status).toBe('completed');
    const levels = await service.stockLevels.getAll();
    expect(levels.find((l: { warehouseId: string }) => l.warehouseId === 'wh-source')!.quantity).toBe(45);
    expect(levels.find((l: { warehouseId: string }) => l.warehouseId === 'wh-dest')!.quantity).toBe(15);
  });

  it('still refuses when the destination warehouse changed after validation', async () => {
    const id = seedApprovedTransfer();
    mockStore.rotateTxnItemKeys = true;
    mockStore.beforeTxnTransferRead = () => {
      const doc = mockStore.data[COLLECTIONS.STOCK_TRANSFERS]![id]!;
      doc.destinationWarehouseId = 'wh-somewhere-else';
    };

    await expect(service.completeTransfer(id)).rejects.toThrow(/changed after validation/);
    expect((await service.stockTransfers.getById(id))!.status).toBe('approved');
  });

  it('still refuses when the source warehouse changed after validation', async () => {
    const id = seedApprovedTransfer();
    mockStore.rotateTxnItemKeys = true;
    mockStore.beforeTxnTransferRead = () => {
      const doc = mockStore.data[COLLECTIONS.STOCK_TRANSFERS]![id]!;
      doc.sourceWarehouseId = 'wh-other-source';
    };

    await expect(service.completeTransfer(id)).rejects.toThrow(/changed after validation/);
  });

  it('still refuses when a line quantity changed after validation', async () => {
    const id = seedApprovedTransfer();
    mockStore.rotateTxnItemKeys = true;
    mockStore.beforeTxnTransferRead = () => {
      const doc = mockStore.data[COLLECTIONS.STOCK_TRANSFERS]![id]!;
      doc.items = [{ productId: 'prod-1', productName: 'Widget', quantity: 999 }];
    };

    await expect(service.completeTransfer(id)).rejects.toThrow(/changed after validation/);
  });

  it('still refuses when a line product changed after validation', async () => {
    const id = seedApprovedTransfer();
    mockStore.rotateTxnItemKeys = true;
    mockStore.beforeTxnTransferRead = () => {
      const doc = mockStore.data[COLLECTIONS.STOCK_TRANSFERS]![id]!;
      doc.items = [{ productId: 'prod-OTHER', productName: 'Widget', quantity: 5 }];
    };

    await expect(service.completeTransfer(id)).rejects.toThrow(/changed after validation/);
  });

  it('still refuses when a line was added after validation', async () => {
    const id = seedApprovedTransfer();
    mockStore.rotateTxnItemKeys = true;
    mockStore.beforeTxnTransferRead = () => {
      const doc = mockStore.data[COLLECTIONS.STOCK_TRANSFERS]![id]!;
      doc.items = [
        { productId: 'prod-1', productName: 'Widget', quantity: 5 },
        { productId: 'prod-2', productName: 'Gadget', quantity: 1 },
      ];
    };

    await expect(service.completeTransfer(id)).rejects.toThrow(/changed after validation/);
  });

  it('still refuses when line ORDER changed after validation', async () => {
    const id = seedApprovedTransfer();
    const col = COLLECTIONS.STOCK_TRANSFERS;
    if (!mockStore.data[col]) mockStore.data[col] = {};
    mockStore.data[col][id]!.items = [
      { productId: 'prod-1', productName: 'Widget', quantity: 5 },
      { productId: 'prod-2', productName: 'Gadget', quantity: 1 },
    ];
    seedStockLevel('prod-2', 'wh-source', 10);
    seedStockLevel('prod-2', 'wh-dest', 0);
    mockStore.rotateTxnItemKeys = true;
    mockStore.beforeTxnTransferRead = () => {
      const doc = mockStore.data[col]![id]!;
      doc.items = [
        { productId: 'prod-2', productName: 'Gadget', quantity: 1 },
        { productId: 'prod-1', productName: 'Widget', quantity: 5 },
      ];
    };

    await expect(service.completeTransfer(id)).rejects.toThrow(/changed after validation/);
  });

  it('leaves stock untouched when the guard refuses', async () => {
    const id = seedApprovedTransfer();
    mockStore.rotateTxnItemKeys = true;
    mockStore.beforeTxnTransferRead = () => {
      const doc = mockStore.data[COLLECTIONS.STOCK_TRANSFERS]![id]!;
      doc.items = [{ productId: 'prod-1', productName: 'Widget', quantity: 500 }];
    };

    await expect(service.completeTransfer(id)).rejects.toThrow(/changed after validation/);

    const levels = await service.stockLevels.getAll();
    expect(levels.find((l: { warehouseId: string }) => l.warehouseId === 'wh-source')!.quantity).toBe(50);
    expect(levels.find((l: { warehouseId: string }) => l.warehouseId === 'wh-dest')!.quantity).toBe(10);
  });
});
