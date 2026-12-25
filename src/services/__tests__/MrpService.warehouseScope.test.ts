import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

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
  permissions: ['production:write', 'procurement:write'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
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
      } else if (c.op === 'in') {
        const arr = c.value as unknown[];
        if (!arr.includes(docVal[c.field])) return false;
      } else if (c.op === '<') {
        if (!(docVal[c.field] < c.value)) return false;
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
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => date),
    },
    runTransaction: vi.fn(async (
      _db: unknown,
      callback: (txn: {
        get: (ref: { col: string; id: string }) => Promise<{ id: string; exists: () => boolean; data: () => Record<string, unknown> | undefined }>;
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => void;
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => void;
        delete: (ref: { col: string; id: string }) => void;
      }) => Promise<unknown>,
    ) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const docData = mockStore.data[ref.col]?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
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
        commit: async () => { ops.forEach(op => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { MrpService } = await import('../MrpService');

const mockProductionService = {
  getOrdersByStatus: vi.fn(),
  getBomsByProduct: vi.fn(),
};

const mockInventoryService = {
  getStockLevelsByProduct: vi.fn(),
};

function seedDemand() {
  // One pending order: finished-1 x10, BOM raw-1 x2 +10% waste -> gross 22.
  mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
    if (status === 'pending') {
      return [{ id: 'po-1', orderNumber: 'PO-po-1', productId: 'finished-1', quantity: 10, status: 'pending' }];
    }
    return [];
  });
  mockProductionService.getBomsByProduct.mockImplementation(async () => [{
    id: 'bom-finished-1',
    productId: 'finished-1',
    status: 'active',
    items: [
      { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 10 },
    ],
  }]);
}

function seedStock(levels: Array<{ warehouseId: string; available: number; reserved?: number }>) {
  mockInventoryService.getStockLevelsByProduct.mockImplementation(async (pid: string) => {
    if (pid !== 'raw-1') return [];
    return levels.map((l, i) => ({
      id: `sl-${l.warehouseId}-${i}`,
      productId: 'raw-1',
      warehouseId: l.warehouseId,
      availableQuantity: l.available,
      reservedQuantity: l.reserved ?? 0,
    }));
  });
}

function storedDocs(collection: string): Record<string, unknown>[] {
  return Object.values(mockStore.data[collection] ?? {});
}

describe('MrpService warehouse scope', () => {
  let service: InstanceType<typeof MrpService>;

  beforeEach(() => {
    mockStore.data = {};
    // A2-iii′: the explosion resolves each component's STOCK unit from its
    // product master before netting — seed `raw-1` stocked in 'kg' to match
    // the BOM lines in seedDemand.
    mockStore.data[COLLECTIONS.PRODUCTS] = {
      'raw-1': { id: 'raw-1', code: 'RM-001', name: 'Steel', unit: 'kg', isActive: true },
    };
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new MrpService();
    seedDemand();
  });

  it('scoped run nets availability against the chosen warehouse only', async () => {
    seedStock([
      { warehouseId: 'wh-1', available: 10, reserved: 7 },
      { warehouseId: 'wh-2', available: 5, reserved: 1 },
    ]);

    const run = await service.runMrp(mockProductionService, mockInventoryService, {
      warehouseId: 'wh-2',
      warehouseName: 'مستودع ٢',
    });

    expect(run.status).toBe('completed');
    // Scope stamped on the run.
    expect(run.warehouseId).toBe('wh-2');
    expect(run.warehouseName).toBe('مستودع ٢');

    const results = storedDocs(COLLECTIONS.MRP_RESULTS);
    expect(results).toHaveLength(1);
    const result = results[0] as Record<string, unknown>;
    // Gross 22, wh-2 available 5 -> net 17 (wh-1 stock ignored).
    expect(result.availableStock).toBe(5);
    expect(result.reservedStock).toBe(1);
    expect(result.netRequirement).toBe(17);
    expect(result.warehouseId).toBe('wh-2');
    expect(result.warehouseName).toBe('مستودع ٢');

    const planned = storedDocs(COLLECTIONS.MRP_PLANNED_ORDERS);
    expect(planned).toHaveLength(1);
    const po = planned[0] as Record<string, unknown>;
    // Lot-for-lot by default (APICS): the planned receipt is exactly the net
    // requirement. The old `ceil(17 × 1.1)` buffer was a hidden safety stock;
    // safety stock is now explicit (the item's minimumStockLevel).
    expect(po.quantity).toBe(17);
    expect(po.warehouseId).toBe('wh-2');
    expect(po.warehouseName).toBe('مستودع ٢');
  });

  it('scoped run with no stock in the chosen warehouse nets against zero', async () => {
    seedStock([{ warehouseId: 'wh-1', available: 50 }]);

    const run = await service.runMrp(mockProductionService, mockInventoryService, {
      warehouseId: 'wh-2',
      warehouseName: 'مستودع ٢',
    });

    expect(run.status).toBe('completed');
    const results = storedDocs(COLLECTIONS.MRP_RESULTS);
    const result = results[0] as Record<string, unknown>;
    expect(result.availableStock).toBe(0);
    expect(result.netRequirement).toBe(22);
  });

  it('unscoped run sums across warehouses and writes no scope fields (old behavior)', async () => {
    seedStock([
      { warehouseId: 'wh-1', available: 10, reserved: 7 },
      { warehouseId: 'wh-2', available: 5, reserved: 1 },
    ]);

    const run = await service.runMrp(mockProductionService, mockInventoryService);

    expect(run.status).toBe('completed');
    // Gross 22, total available 15 -> net 7.
    expect(run.summary.totalNetRequirements).toBe(7);
    expect(run.plannedOrdersGenerated).toBe(1);

    const runDoc = mockStore.data[COLLECTIONS.MRP_RUNS]?.[run.id] as Record<string, unknown>;
    expect(runDoc).not.toHaveProperty('warehouseId');
    expect(runDoc).not.toHaveProperty('warehouseName');

    const results = storedDocs(COLLECTIONS.MRP_RESULTS);
    const result = results[0] as Record<string, unknown>;
    expect(result.availableStock).toBe(15);
    expect(result.reservedStock).toBe(8);
    expect(result.netRequirement).toBe(7);
    expect(result).not.toHaveProperty('warehouseId');
    expect(result).not.toHaveProperty('warehouseName');

    const planned = storedDocs(COLLECTIONS.MRP_PLANNED_ORDERS);
    const po = planned[0] as Record<string, unknown>;
    // Lot-for-lot by default: the planned receipt is exactly the net (7).
    expect(po.quantity).toBe(7);
    expect(po).not.toHaveProperty('warehouseId');
    expect(po).not.toHaveProperty('warehouseName');
  });
});
