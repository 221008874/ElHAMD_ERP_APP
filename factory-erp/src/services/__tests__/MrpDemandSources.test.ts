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

function bom(id: string, productId: string, plantId: string | undefined, items: Array<{ productId: string; qty: number }>) {
  return {
    id,
    productId,
    name: `BOM ${id}`,
    version: '1',
    status: 'active',
    plantId,
    items: items.map((i) => ({
      productId: i.productId, productCode: i.productId, productName: i.productId,
      // `unitCost`, NOT `unitPrice` — the BOM line field is `unitCost`, and
      // `unitPrice` is the PRODUCT's selling price. This fixture wrote the wrong
      // name, so every component arrived costless. Nothing caught it because
      // these tests are about BOM SELECTION and demand sources, not cost, so the
      // resulting NaN shortage cost went unasserted. `MrpService.runMrp` now
      // refuses an unusable unit cost instead of estimating with it, which
      // surfaced the typo.
      quantity: i.qty, unit: 'pcs', unitCost: 5,
    })),
  };
}

function mockInventory(levels: Record<string, { available: number; reserved: number }>) {
  return {
    getStockLevelsByProduct: vi.fn(async (pid: string) => {
      const l = levels[pid];
      if (!l) return [];
      return [{ id: `sl-${pid}`, productId: pid, warehouseId: 'wh-1', availableQuantity: l.available, reservedQuantity: l.reserved }];
    }),
  };
}

function resultsOf(): Record<string, unknown>[] {
  return Object.values(mockStore.data[COLLECTIONS.MRP_RESULTS] ?? {});
}

describe('MrpService effective BOM + demand sources', () => {
  let service: InstanceType<typeof MrpService>;

  beforeEach(() => {
    mockStore.data = {};
    // A2-iii′: the explosion resolves each component's STOCK unit from its
    // product master before netting. Every component these BOMs consume is
    // authored in 'pcs', so seed masters stocked in 'pcs' -> factor 1.
    mockStore.data[COLLECTIONS.PRODUCTS] = Object.fromEntries(
      ['comp-A', 'comp-B', 'comp-old', 'comp-new', 'comp-1'].map((id) => [
        id,
        { id, code: id, name: id, unit: 'pcs', isActive: true },
      ]),
    );
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new MrpService();
  });

  it('uses the plant-scoped effective BOM, never the first active BOM', async () => {
    const bomA = bom('bom-A', 'fg-1', 'plant-A', [{ productId: 'comp-A', qty: 1 }]);
    const bomB = bom('bom-B', 'fg-1', 'plant-B', [{ productId: 'comp-B', qty: 3 }]);
    const mockProd = {
      getOrdersByStatus: vi.fn(async (s: string) => (s === 'pending' ? [{ id: 'o-1', orderNumber: 'PO-1', productId: 'fg-1', quantity: 10, status: 'pending' }] : [])),
      getBomsByProduct: vi.fn(async () => [bomA, bomB]),
      getEffectiveBom: vi.fn(async (_pid: string, plantId?: string | null) => (plantId === 'plant-B' ? bomB : bomA)),
    };
    const run = await service.runMrp(mockProd, mockInventory({}), { plantId: 'plant-B' });

    expect(mockProd.getEffectiveBom).toHaveBeenCalledWith('fg-1', 'plant-B', expect.any(Date));
    // comp-B: 10 × 3 = 30 gross, no stock → net 30. comp-A must have zero demand.
    expect(run.summary.totalGrossRequirements).toBe(30);
    const results = resultsOf();
    expect(results).toHaveLength(1);
    expect((results[0] as Record<string, unknown>).bomId).toBe('bom-B');
    expect((results[0] as Record<string, unknown>).productId).toBe('comp-B');
  });

  it('selects the window-effective BOM by asOfDate', async () => {
    const bomOld = { ...bom('bom-old', 'fg-1', undefined, [{ productId: 'comp-old', qty: 1 }]) };
    const bomNew = { ...bom('bom-new', 'fg-1', undefined, [{ productId: 'comp-new', qty: 2 }]) };
    const mockProd = {
      getOrdersByStatus: vi.fn(async (s: string) => (s === 'pending' ? [{ id: 'o-1', orderNumber: 'PO-1', productId: 'fg-1', quantity: 5, status: 'pending' }] : [])),
      getBomsByProduct: vi.fn(async () => [bomOld, bomNew]),
      // Effective resolver: old window applies before 2026-06-01, new after.
      getEffectiveBom: vi.fn(async (_pid: string, _plant: string | null, asOf?: Date) =>
        (asOf! < new Date('2026-06-01T00:00:00Z') ? bomOld : bomNew)),
    };
    await service.runMrp(mockProd, mockInventory({}), { asOfDate: new Date('2026-07-01T00:00:00Z') });
    const results = resultsOf();
    expect(results).toHaveLength(1);
    expect((results[0] as Record<string, unknown>).bomId).toBe('bom-new');
    // 5 × 2 = 10
    expect((results[0] as Record<string, unknown>).grossRequirement).toBe(10);
  });

  it('adds confirmed sales-order demand with sales_order source', async () => {
    mockStore.data[COLLECTIONS.SALES_ORDERS] = {
      'so-1': {
        id: 'so-1', soNumber: 'SO-1', customerId: 'c-1', status: 'approved',
        items: [{ productId: 'fg-1', productCode: 'FG', productName: 'Widget', quantity: 4, unit: 'pcs', unitPrice: 10, totalPrice: 40 }],
        subtotal: 40, tax: 0, total: 40, createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
      'so-draft': {
        id: 'so-draft', soNumber: 'SO-0', customerId: 'c-1', status: 'pending',
        items: [{ productId: 'fg-1', productCode: 'FG', productName: 'Widget', quantity: 100, unit: 'pcs', unitPrice: 10, totalPrice: 1000 }],
        subtotal: 1000, tax: 0, total: 1000, createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const mockProd = {
      getOrdersByStatus: vi.fn(async () => []),
      getBomsByProduct: vi.fn(async () => [bom('bom-1', 'fg-1', undefined, [{ productId: 'comp-1', qty: 2 }])]),
    };
    const run = await service.runMrp(mockProd, mockInventory({}));
    // Only the approved SO counts: 4 × 2 = 8 (draft 100-unit order ignored)
    expect(run.summary.totalGrossRequirements).toBe(8);
    expect(run.salesOrdersProcessed).toBe(1);
    const results = resultsOf();
    expect(results).toHaveLength(1);
    expect((results[0] as Record<string, unknown>).demandSources).toEqual(['sales_order']);
  });

  it('adds configured forecast demand with forecast source', async () => {
    mockStore.data[COLLECTIONS.DEMAND_FORECASTS] = {
      'fc-1': {
        id: 'fc-1', productId: 'fg-1', productCode: 'FG', productName: 'Widget',
        quantity: 7, unit: 'pcs', unitCost: 5, isActive: true, createdBy: 'u',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
      'fc-off': {
        id: 'fc-off', productId: 'fg-1', quantity: 99, isActive: false, createdBy: 'u',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const mockProd = {
      getOrdersByStatus: vi.fn(async () => []),
      getBomsByProduct: vi.fn(async () => [bom('bom-1', 'fg-1', undefined, [{ productId: 'comp-1', qty: 1 }])]),
    };
    const run = await service.runMrp(mockProd, mockInventory({}));
    expect(run.forecastsProcessed).toBe(1);
    expect(run.summary.totalGrossRequirements).toBe(7);
    const results = resultsOf();
    expect((results[0] as Record<string, unknown>).demandSources).toEqual(['forecast']);
  });

  it('nets available stock without double-counting reserved', async () => {
    const mockProd = {
      getOrdersByStatus: vi.fn(async (s: string) => (s === 'pending' ? [{ id: 'o-1', orderNumber: 'PO-1', productId: 'fg-1', quantity: 50, status: 'pending' }] : [])),
      getBomsByProduct: vi.fn(async () => [bom('bom-1', 'fg-1', undefined, [{ productId: 'comp-1', qty: 2 }])]),
    };
    // Gross = 100, uncommitted available = 70 → net 30.
    // Old formula (gross − available + reserved) would wrongly give 60.
    const run = await service.runMrp(mockProd, mockInventory({ 'comp-1': { available: 70, reserved: 30 } }));
    expect(run.summary.totalNetRequirements).toBe(30);
  });

  it('mixes all three demand sources on one component', async () => {
    mockStore.data[COLLECTIONS.SALES_ORDERS] = {
      'so-1': {
        id: 'so-1', soNumber: 'SO-1', customerId: 'c-1', status: 'approved',
        items: [{ productId: 'fg-1', productCode: 'FG', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 10, totalPrice: 20 }],
        subtotal: 20, tax: 0, total: 20, createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    mockStore.data[COLLECTIONS.DEMAND_FORECASTS] = {
      'fc-1': { id: 'fc-1', productId: 'fg-1', quantity: 3, isActive: true, createdBy: 'u', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const mockProd = {
      getOrdersByStatus: vi.fn(async (s: string) => (s === 'pending' ? [{ id: 'o-1', orderNumber: 'PO-1', productId: 'fg-1', quantity: 5, status: 'pending' }] : [])),
      getBomsByProduct: vi.fn(async () => [bom('bom-1', 'fg-1', undefined, [{ productId: 'comp-1', qty: 1 }])]),
    };
    const run = await service.runMrp(mockProd, mockInventory({}));
    // 5 (production) + 2 (sales) + 1 (forecast 3 consumed by the 2 sold) = 8.
    // Forecast consumption (APICS) is on by default: a forecast is the demand
    // ABOVE actual orders, so adding it whole would plan the same customer twice.
    expect(run.summary.totalGrossRequirements).toBe(8);
    const results = resultsOf();
    expect(((results[0] as Record<string, unknown>).demandSources as string[]).sort()).toEqual(['forecast', 'production_order', 'sales_order']);
    expect(run.productionOrdersProcessed).toBe(1);
    expect(run.salesOrdersProcessed).toBe(1);
    expect(run.forecastsProcessed).toBe(1);
  });
});
