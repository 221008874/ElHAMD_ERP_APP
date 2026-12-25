import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
  transactionQueue: Promise.resolve() as Promise<unknown>,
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

  function matchesConstraints(
    docVal: Record<string, unknown>,
    constraints: { field: string; op: string; value: unknown }[],
  ): boolean {
    for (const c of constraints) {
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
        entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>, activeConstraints));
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
    getCountFromServer: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      let size = 0;
      if (colData) {
        size = Object.values(colData).filter((d) => matchesConstraints(d as Record<string, unknown>, cs)).length;
      }
      return { data: () => ({ count: size }) };
    }),
    getAggregateFromServer: vi.fn(async (q: unknown, spec: Record<string, { __aggregate: string; field?: string }>) => {
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      let entries: Record<string, unknown>[] = [];
      if (colData) {
        entries = Object.values(colData).filter((d) => matchesConstraints(d as Record<string, unknown>, cs));
      }
      const result: Record<string, number> = {};
      for (const [alias, aggregate] of Object.entries(spec)) {
        if (aggregate.__aggregate === 'count') {
          result[alias] = entries.length;
        } else if (aggregate.__aggregate === 'sum') {
          result[alias] = entries.reduce((acc, e) => acc + (Number(e[aggregate.field]) || 0), 0);
        } else if (aggregate.__aggregate === 'average') {
          result[alias] = entries.length === 0 ? 0 : entries.reduce((acc, e) => acc + (Number(e[aggregate.field]) || 0), 0) / entries.length;
        }
      }
      return { data: () => result };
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
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsedConstraints: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsedConstraints.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsedConstraints };
    }),
    sum: vi.fn((val: unknown) => val),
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
      // Firestore serializes transactions: two concurrent read-modify-writes of
      // the same document cannot both commit. The mock has to model that, or a
      // document-number counter hands the same number out twice.
      const run = mockStore.transactionQueue.then(() => callback(txn));
      mockStore.transactionQueue = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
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

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

const mockProductionService = {
  getOrdersByStatus: vi.fn(),
  getBomsByProduct: vi.fn(),
};

const mockInventoryService = {
  getStockLevelsByProduct: vi.fn(),
};

// `salesService` and `forecastService` are module singletons inside
// MrpService (they are not injected like production/inventory), so the three
// demand reads H4 covers are reached through their real modules. `vi.hoisted`
// because `vi.mock` is hoisted above the `const`s.
const mockSalesService = vi.hoisted(() => ({
  getOrdersByStatus: vi.fn(async (_status: string) => [] as unknown[]),
}));
const mockForecastService = vi.hoisted(() => ({
  listActive: vi.fn(async () => [] as unknown[]),
}));

vi.mock('../SalesService', () => ({ salesService: mockSalesService }));
vi.mock('../ForecastService', () => ({ forecastService: mockForecastService }));

function makeOrder(id: string, productId: string, quantity: number) {
  return {
    id,
    orderNumber: `PO-${id}`,
    productId,
    quantity,
    status: 'pending',
  };
}

function makeBom(productId: string, items: Array<{ productId: string; productCode: string; productName: string; quantity: number; unit: string; unitCost: number; wastePercentage?: number }>) {
  return {
    id: `bom-${productId}`,
    productId,
    status: 'active',
    items,
  };
}

function makeStockLevel(productId: string, availableQuantity: number, reservedQuantity = 0) {
  return {
    id: `sl-${productId}`,
    productId,
    warehouseId: 'wh-1',
    availableQuantity,
    reservedQuantity,
  };
}

function plannedOrderNumbers(): string[] {
  const col = mockStore.data[COLLECTIONS.MRP_PLANNED_ORDERS];
  if (!col) return [];
  return Object.values(col).map((row) => String((row as { orderNumber?: string }).orderNumber));
}

describe('MrpService', () => {
  let service: InstanceType<typeof MrpService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    mockStore.transactionQueue = Promise.resolve();
    // A2-iii′: the explosion resolves every component's STOCK unit from its
    // product master before netting (same rule as production completion),
    // so the fixture must have masters for the components its BOMs consume.
    // Both are stocked in 'kg', matching the BOM lines below -> factor 1.
    mockStore.data[COLLECTIONS.PRODUCTS] = {
      'raw-1': { id: 'raw-1', code: 'RM-001', name: 'Steel', unit: 'kg', isActive: true },
      'raw-2': { id: 'raw-2', code: 'RM-002', name: 'Copper', unit: 'kg', isActive: true },
    };
    vi.clearAllMocks();
    mockSalesService.getOrdersByStatus.mockImplementation(async () => []);
    mockForecastService.listActive.mockImplementation(async () => []);
    service = new MrpService();
  });

  describe('runMrp', () => {
    /**
     * MRP's cost source is the BOM snapshot BY DESIGN (docs/business-logic.md:
     * `shortageCost = netReq × unitCost`), and it is deliberately NOT re-sourced
     * from `Product.costPrice` — that would be a costing-model change.
     *
     * What these tests pin is that an UNPRICED line cannot propagate. `unitCost`
     * was copied verbatim off the BOM item with no guard, so a missing cost made
     * `shortageCost` NaN, which then poisoned `totalShortageCost`, the planned
     * order's `totalCost` and the `unitPrice` of any purchase requisition
     * generated from it. `MaterialCostingService:85` refuses the same state.
     */
    it('refuses to run against a BOM component with no unit cost, rather than estimating NaN', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') {
          return [makeBom('finished-1', [
            // unitCost deliberately absent (cast to satisfy the fixture's type).
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg' } as never,
          ])];
        }
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'raw-1') return [makeStockLevel('raw-1', 0)];
        return [];
      });

      await expect(service.runMrp(mockProductionService, mockInventoryService))
        .rejects.toThrow(/no usable unit cost/);
    });

    it('accepts an explicitly free component (unitCost 0)', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') return [makeBom('finished-1', [
          { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 0 },
        ])];
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'raw-1') return [makeStockLevel('raw-1', 0)];
        return [];
      });

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      // Zero is a real cost, not a missing one.
      expect(run.status).toBe('completed');
      expect(run.summary.totalShortageCost).toBe(0);
      expect(Number.isNaN(run.summary.totalShortageCost)).toBe(false);
    });

    it('prices a shortage from the BOM snapshot, not from a NaN', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') return [makeBom('finished-1', [
          { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5 },
        ])];
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'raw-1') return [makeStockLevel('raw-1', 0)];
        return [];
      });

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      // Gross = 10 × 2 = 20, no stock → net 20, at the snapshot's 5.
      expect(Number.isNaN(run.summary.totalShortageCost)).toBe(false);
      expect(run.summary.totalShortageCost).toBe(100);
    });

    it('should create a run record and generate planned orders for shortages', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') return [makeBom('finished-1', [
          { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 10 },
        ])];
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'raw-1') return [makeStockLevel('raw-1', 5)];
        return [];
      });

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      expect(run.status).toBe('completed');
      expect(run.runNumber).toMatch(/^MRP-/);
      expect(run.productionOrdersProcessed).toBe(1);
      expect(run.componentsAnalyzed).toBe(1);

      // Gross = 10 * 2 * 1.1 = 22, Available = 5, Net = 22 - 5 = 17
      expect(run.summary.totalGrossRequirements).toBe(22);
      expect(run.summary.totalNetRequirements).toBe(17);
      expect(run.summary.totalPlannedOrderReleases).toBe(1);

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'mrp_run')).toBeTruthy();
    });

    it('numbers planned orders from the shared atomic sequence, not from the in-memory map size', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') return [makeBom('finished-1', [
          { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 10 },
        ])];
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'raw-1') return [makeStockLevel('raw-1', 5)];
        return [];
      });

      const first = await service.runMrp(mockProductionService, mockInventoryService);
      const firstNumber = plannedOrderNumbers()[0];

      expect(firstNumber).toMatch(/^MPO-\d{6}$/);
      expect(firstNumber).not.toMatch(/^PO-/);
      expect(first.status).toBe('completed');

      const carriedCounters = mockStore.data[COLLECTIONS.DOCUMENT_COUNTERS];
      const carriedProducts = mockStore.data[COLLECTIONS.PRODUCTS];
      mockStore.data = {
        [COLLECTIONS.DOCUMENT_COUNTERS]: carriedCounters ?? {},
        [COLLECTIONS.PRODUCTS]: carriedProducts ?? {},
      };
      mockStore.docCounter = 0;
      const second = await service.runMrp(mockProductionService, mockInventoryService);
      const secondNumber = plannedOrderNumbers()[0];

      expect(second.status).toBe('completed');
      expect(secondNumber).not.toBe(firstNumber);
      expect(Number(secondNumber.slice(4))).toBeGreaterThan(Number(firstNumber.slice(4)));
    });

    it('gives every shortage in one run its own number', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') return [makeBom('finished-1', [
          { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 0 },
          { productId: 'raw-2', productCode: 'RM-002', productName: 'Copper', quantity: 3, unit: 'kg', unitCost: 7, wastePercentage: 0 },
        ])];
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'raw-1') return [makeStockLevel('raw-1', 0)];
        if (pid === 'raw-2') return [makeStockLevel('raw-2', 0)];
        return [];
      });

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      const numbers = plannedOrderNumbers();
      expect(mockProductionService.getBomsByProduct).toHaveBeenCalledWith('finished-1');
      expect(run.componentsAnalyzed).toBe(2);
      expect(numbers).toHaveLength(2);
      expect(new Set(numbers).size).toBe(2);
      expect(numbers.every((value) => /^MPO-\d{6}$/.test(value))).toBe(true);
    });

    it('should mark fulfilled when stock covers demand', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 5)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async () => {
        return [makeBom('finished-1', [
          { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 1, unit: 'kg', unitCost: 5 },
        ])];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => {
        return [makeStockLevel('raw-1', 100)];
      });

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      expect(run.summary.totalNetRequirements).toBe(0);
      expect(run.plannedOrdersGenerated).toBe(0);
    });

    it('should aggregate demand from multiple orders for the same component', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10), makeOrder('po-2', 'finished-1', 5)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async () => {
        return [makeBom('finished-1', [
          { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 0 },
        ])];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => {
        return [makeStockLevel('raw-1', 0)];
      });

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      // Gross = (10 + 5) * 2 = 30
      expect(run.summary.totalGrossRequirements).toBe(30);
      expect(run.summary.totalNetRequirements).toBe(30);
    });

    it('plans only the OUTSTANDING quantity of a partially delivered sales order', async () => {
      mockProductionService.getOrdersByStatus.mockResolvedValue([]);
      mockSalesService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'partially_delivered'
          ? [{
            id: 'so-1',
            soNumber: 'SO-0001',
            items: [{ productId: 'finished-1', quantity: 10 }],
            deliveredByProduct: { 'finished-1': 4 },
          }]
          : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => (
        pid === 'finished-1'
          ? [makeBom('finished-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 0 },
          ])]
          : []
      ));
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => []);

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      // Outstanding = 10 ordered − 4 delivered = 6; gross = 6 × 2 = 12 (not 20).
      expect(run.summary.totalGrossRequirements).toBe(12);
    });

    it('subtracts delivered quantities once when a sales order repeats a product', async () => {
      mockProductionService.getOrdersByStatus.mockResolvedValue([]);
      mockSalesService.getOrdersByStatus.mockImplementation(async (status: string) => status === 'partially_delivered' ? [{
        id: 'so-1', soNumber: 'SO-1',
        items: [{ productId: 'finished-1', quantity: 10 }, { productId: 'finished-1', quantity: 5 }],
        deliveredByProduct: { 'finished-1': 4 },
      }] : []);
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => pid === 'finished-1' ? [makeBom(pid, [
        { productId: 'raw-1', productCode: 'RM-1', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5 },
      ])] : []);
      mockInventoryService.getStockLevelsByProduct.mockResolvedValue([]);

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      expect(run.summary.totalGrossRequirements).toBe(22);
    });

    it('subtracts received quantities once when a purchase order repeats a product', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => status === 'pending' ? [makeOrder('po-1', 'finished-1', 20)] : []);
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => pid === 'finished-1' ? [makeBom(pid, [
        { productId: 'raw-1', productCode: 'RM-1', productName: 'Steel', quantity: 1, unit: 'kg', unitCost: 5 },
      ])] : []);
      mockInventoryService.getStockLevelsByProduct.mockResolvedValue([]);
      const purchaseOrders = {
        getPurchaseOrdersByStatus: vi.fn(async (status: string) => status === 'partially_received' ? [{
          id: 'purchase-1', poNumber: 'PO-1',
          items: [
            { productId: 'raw-1', productName: 'Steel', unit: 'kg', quantity: 10 },
            { productId: 'raw-1', productName: 'Steel', unit: 'kg', quantity: 5 },
          ],
          receivedByProduct: { 'raw-1': 4 },
        }] : []),
      };

      const run = await service.runMrp(mockProductionService, mockInventoryService, { purchaseOrders });

      expect(run.summary.totalNetRequirements).toBe(9);
    });

    it('nets against still-open planned orders from a previous run', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => (
        pid === 'finished-1'
          ? [makeBom('finished-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 10 },
          ])]
          : []
      ));
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async (pid: string) => (
        pid === 'raw-1' ? [makeStockLevel('raw-1', 5)] : []
      ));
      // An earlier run already planned 10 units of raw-1 and nobody has
      // cancelled or converted them.
      mockStore.data[COLLECTIONS.MRP_PLANNED_ORDERS] = {
        'mpo-1': { id: 'mpo-1', productId: 'raw-1', quantity: 10, status: 'pending', warehouseId: 'wh-1' },
      };

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      // Gross 22 − stock 5 − committed 10 = 7 net (not 17 re-planned).
      expect(run.summary.totalNetRequirements).toBe(7);
      // No new planned order for a fully covered component is created beyond
      // the 7-unit one: the previous commitment is still counted.
      expect(plannedOrderNumbers()).toHaveLength(2);
    });

    it('explodes a MANUFACTURED component into its own BOM (multi-level)', async () => {
      mockStore.data[COLLECTIONS.PRODUCTS]!['sub-1'] = {
        id: 'sub-1', code: 'SA-001', name: 'Sub Assembly', unit: 'قطعة', isActive: true,
      };
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'pending' ? [makeOrder('po-1', 'finished-1', 10)] : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') {
          return [makeBom('finished-1', [
            { productId: 'sub-1', productCode: 'SA-001', productName: 'Sub Assembly', quantity: 2, unit: 'قطعة', unitCost: 10 },
          ])];
        }
        if (pid === 'sub-1') {
          return [makeBom('sub-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 3, unit: 'kg', unitCost: 5 },
          ])];
        }
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async (pid: string) => (
        pid === 'sub-1' ? [makeStockLevel('sub-1', 5)] : []
      ));

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      // FG 10 × 2 = 20 sub-assemblies (قطعة), 5 in stock → net 15.
      // Each sub-assembly needs 3 kg raw-1 → 45 kg (not the full 60).
      // Different base units (قطعة vs kg) — cross-unit totals are not summed.
      expect(run.componentsAnalyzed).toBe(2);
      expect(run.summary.totalGrossRequirements).toBe(0);
      expect(run.summary.totalNetRequirements).toBe(0);
      expect(plannedOrderNumbers()).toHaveLength(2);
      // Stock was netted once for the sub-assembly, and its BOM was exploded
      // from the NET quantity only.
      expect(mockInventoryService.getStockLevelsByProduct).toHaveBeenCalledWith('sub-1');
    });

    it('refuses a CYCLIC BOM instead of exploding forever', async () => {
      mockStore.data[COLLECTIONS.PRODUCTS]!['sub-1'] = {
        id: 'sub-1', code: 'SA-001', name: 'Sub Assembly', unit: 'قطعة', isActive: true,
      };
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'pending' ? [makeOrder('po-1', 'finished-1', 10)] : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') {
          return [makeBom('finished-1', [
            { productId: 'sub-1', productCode: 'SA-001', productName: 'Sub Assembly', quantity: 1, unit: 'قطعة', unitCost: 1 },
          ])];
        }
        if (pid === 'sub-1') {
          return [makeBom('sub-1', [
            { productId: 'finished-1', productCode: 'FG-001', productName: 'Finished', quantity: 1, unit: 'قطعة', unitCost: 1 },
          ])];
        }
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => []);

      await expect(service.runMrp(mockProductionService, mockInventoryService))
        .rejects.toThrow(/BOM cycle detected \(finished-1 → sub-1 → finished-1\)/);
      // The failed run is recorded as failed, not left running or marked done.
      const runDocs = Object.values(mockStore.data[COLLECTIONS.MRP_RUNS] ?? {}) as Record<string, unknown>[];
      expect(runDocs.some((r) => r.status === 'failed')).toBe(true);
    });

    /*
      H4. The two sales reads and the forecast read were `.catch(() => [])`.
      Because a rejection became a VALUE, `Promise.all` resolved, the run
      reported SUCCESS with `salesOrdersProcessed: 0` / `forecastsProcessed: 0`
      — indistinguishable from a genuine zero — and the plan silently omitted
      every customer and forecast demand. A planner releasing that plan stocks
      out. Each of the three must now fail the run, exactly like the four
      production-order reads beside it.
    */
    it('fails the run when the approved-sales read fails, rather than planning without it', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') return [makeBom('finished-1', [
          { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 0 },
        ])];
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => [makeStockLevel('raw-1', 0)]);
      mockSalesService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'approved') throw new Error('unavailable');
        return [];
      });

      await expect(service.runMrp(mockProductionService, mockInventoryService)).rejects.toThrow('unavailable');

      // The run is recorded as failed, and NO planned orders were committed —
      // an incomplete plan must never be actionable.
      const runs = Object.values(mockStore.data[COLLECTIONS.MRP_RUNS] ?? {}) as Array<Record<string, unknown>>;
      expect(runs.some((r) => r.status === 'failed')).toBe(true);
      expect(Object.keys(mockStore.data[COLLECTIONS.MRP_PLANNED_ORDERS] ?? {}).length).toBe(0);
    });

    it('fails the run when the partially-delivered-sales read fails', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async () => []);
      mockSalesService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'partially_delivered') throw new Error('deadline-exceeded');
        return [];
      });

      await expect(service.runMrp(mockProductionService, mockInventoryService)).rejects.toThrow('deadline-exceeded');
      expect(plannedOrderNumbers()).toEqual([]);
    });

    it('fails the run when the active-forecast read fails', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async () => [makeBom('finished-1', [
        { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 0 },
      ])]);
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => [makeStockLevel('raw-1', 0)]);
      mockForecastService.listActive.mockImplementation(async () => { throw new Error('unavailable'); });

      await expect(service.runMrp(mockProductionService, mockInventoryService)).rejects.toThrow('unavailable');
      expect(plannedOrderNumbers()).toEqual([]);
    });

    it('still completes and counts the demand sources when all seven reads succeed', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'pending') return [makeOrder('po-1', 'finished-1', 10)];
        return [];
      });
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') return [makeBom('finished-1', [
          { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5, wastePercentage: 0 },
        ])];
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => [makeStockLevel('raw-1', 0)]);
      mockSalesService.getOrdersByStatus.mockImplementation(async (status: string) => {
        if (status === 'approved') return [{ id: 'so-1', soNumber: 'SO-1', items: [] }];
        return [];
      });
      mockForecastService.listActive.mockImplementation(async () => [{ id: 'f-1' }]);

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      // A 0 here now genuinely means 0: every read that feeds these counts is
      // known to have returned.
      expect(run.status).toBe('completed');
      expect(run.salesOrdersProcessed).toBe(1);
      expect(run.forecastsProcessed).toBe(1);
    });

    it('time-phases receipts: one dated after the need does not cover it', async () => {
      const early = new Date(2026, 0, 5);
      const late = new Date(2026, 0, 20);
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'pending'
          ? [
              { ...makeOrder('po-early', 'finished-1', 10), startDate: early },
              { ...makeOrder('po-late', 'finished-1', 10), startDate: late },
            ]
          : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => (
        pid === 'finished-1'
          ? [makeBom('finished-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 1, unit: 'kg', unitCost: 5 },
          ])]
          : []
      ));
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => []);
      const openPo = {
        id: 'purchase-1',
        poNumber: 'PO-1',
        status: 'sent',
        expectedDelivery: new Date(2026, 0, 10),
        items: [{ productId: 'raw-1', productName: 'Steel', unit: 'kg', quantity: 10 }],
      };
      const purchaseOrders = {
        getPurchaseOrdersByStatus: vi.fn(async (status: string) => (status === 'sent' ? [openPo] : [])),
      };

      const run = await service.runMrp(mockProductionService, mockInventoryService, { purchaseOrders });

      // The 10-unit receipt arrives on Jan 10: too late for Jan 5 (net 10),
      // exactly in time for Jan 20 (net 0).
      expect(run.summary.totalNetRequirements).toBe(10);
      const result = Object.values(mockStore.data[COLLECTIONS.MRP_RESULTS] ?? {})[0] as Record<string, unknown>;
      expect(result.netRequirement).toBe(10);
      expect(result.scheduledReceipts).toBe(10);
      expect(result.exceptions).toContain('late_receipt');
    });

    it('plans to the item safety stock (minimumStockLevel), not just to zero', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'pending' ? [makeOrder('po-1', 'finished-1', 4)] : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => (
        pid === 'finished-1'
          ? [makeBom('finished-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 1, unit: 'kg', unitCost: 5 },
          ])]
          : []
      ));
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => ([
        { id: 'sl-raw-1', productId: 'raw-1', warehouseId: 'wh-1', availableQuantity: 5, reservedQuantity: 0, minimumStockLevel: 8 },
      ]));

      const run = await service.runMrp(mockProductionService, mockInventoryService);

      // projected = 5 − 4 = 1, safety = 8 -> net 7 (not 0: stock covered the demand).
      expect(run.summary.totalNetRequirements).toBe(7);
      const result = Object.values(mockStore.data[COLLECTIONS.MRP_RESULTS] ?? {})[0] as Record<string, unknown>;
      expect(result.safetyStock).toBe(8);
      expect(result.netRequirement).toBe(7);
      expect(result.suggestedOrderQuantity).toBe(7);
      expect(result.exceptions).toContain('below_safety_stock');
    });

    it('offsets the planned release by the configured lead time', async () => {
      const need = new Date(2026, 0, 20);
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'pending' ? [{ ...makeOrder('po-1', 'finished-1', 10), startDate: need }] : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => (
        pid === 'finished-1'
          ? [makeBom('finished-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 1, unit: 'kg', unitCost: 5 },
          ])]
          : []
      ));
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => []);

      await service.runMrp(mockProductionService, mockInventoryService, { leadTimeDays: 5 });

      const po = Object.values(mockStore.data[COLLECTIONS.MRP_PLANNED_ORDERS] ?? {})[0] as Record<string, unknown>;
      expect((po.requiredByDate as Date).getTime()).toBe(need.getTime());
      expect((po.suggestedOrderDate as Date).getTime()).toBe(need.getTime() - 5 * 86_400_000);
      expect(po.leadTimeDays).toBe(5);
    });

    it('applies the fixed lot then the pack multiple', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'pending' ? [makeOrder('po-1', 'finished-1', 10)] : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => (
        pid === 'finished-1'
          ? [makeBom('finished-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5 },
          ])]
          : []
      ));
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => [makeStockLevel('raw-1', 3)]);

      await service.runMrp(mockProductionService, mockInventoryService, {
        lotSizing: 'fixed_lot',
        fixedLotSize: 10,
        orderMultiple: 6,
      });

      // net 17 -> fixed lot 10 -> 20 -> multiple 6 -> 24.
      const po = Object.values(mockStore.data[COLLECTIONS.MRP_PLANNED_ORDERS] ?? {})[0] as Record<string, unknown>;
      expect(po.quantity).toBe(24);
    });

    it('explodes the planned fixed lot of a manufactured component, not only its shortage', async () => {
      mockStore.data[COLLECTIONS.PRODUCTS]!['semi-1'] = {
        id: 'semi-1', code: 'SF-1', name: 'Mix', unit: 'kg', isActive: true,
      };
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'pending' ? [makeOrder('po-1', 'finished-1', 7)] : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') return [makeBom(pid, [
          { productId: 'semi-1', productCode: 'SF-1', productName: 'Mix', quantity: 1, unit: 'kg', unitCost: 5 },
        ])];
        if (pid === 'semi-1') return [makeBom(pid, [
          { productId: 'raw-1', productCode: 'RM-1', productName: 'Raw', quantity: 2, unit: 'kg', unitCost: 1 },
        ])];
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockResolvedValue([]);

      await service.runMrp(mockProductionService, mockInventoryService, { lotSizing: 'fixed_lot', fixedLotSize: 10 });

      const results = Object.values(mockStore.data[COLLECTIONS.MRP_RESULTS] ?? {});
      expect(results.find((row) => row.productId === 'raw-1')?.grossRequirement).toBe(20);
    });

    it('can plan forecasts whole when consumption is disabled', async () => {
      mockProductionService.getOrdersByStatus.mockResolvedValue([]);
      mockSalesService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'approved'
          ? [{
            id: 'so-1',
            soNumber: 'SO-1',
            items: [{ productId: 'finished-1', quantity: 2 }],
            deliveredByProduct: {},
          }]
          : []
      ));
      mockForecastService.listActive.mockImplementation(async () => [{ id: 'fc-1', productId: 'finished-1', quantity: 3 }]);
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => (
        pid === 'finished-1'
          ? [makeBom('finished-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 1, unit: 'kg', unitCost: 5 },
          ])]
          : []
      ));
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => []);

      const consumed = await service.runMrp(mockProductionService, mockInventoryService);
      // 2 sold + (3 − 2) forecast left = 3.
      expect(consumed.summary.totalGrossRequirements).toBe(3);

      const whole = await service.runMrp(mockProductionService, mockInventoryService, { consumeForecasts: false });
      // 2 sold + 3 forecast = 5.
      expect(whole.summary.totalGrossRequirements).toBe(5);
    });

    it('flags a past-due release as an exception', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'pending' ? [makeOrder('po-1', 'finished-1', 10)] : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => (
        pid === 'finished-1'
          ? [makeBom('finished-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 1, unit: 'kg', unitCost: 5 },
          ])]
          : []
      ));
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => []);

      // Need = today, lead 14 -> the release date is two weeks in the past.
      await service.runMrp(mockProductionService, mockInventoryService, { leadTimeDays: 14 });
      const result = Object.values(mockStore.data[COLLECTIONS.MRP_RESULTS] ?? {})[0] as Record<string, unknown>;
      expect(result.exceptions).toContain('past_due');
    });

    it('classifies planned orders as make or buy', async () => {
      mockStore.data[COLLECTIONS.PRODUCTS]!['sub-1'] = {
        id: 'sub-1', code: 'SA-001', name: 'Sub Assembly', unit: 'قطعة', isActive: true,
      };
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => (
        status === 'pending' ? [makeOrder('po-1', 'finished-1', 10)] : []
      ));
      mockProductionService.getBomsByProduct.mockImplementation(async (pid: string) => {
        if (pid === 'finished-1') {
          return [makeBom('finished-1', [
            { productId: 'sub-1', productCode: 'SA-001', productName: 'Sub Assembly', quantity: 1, unit: 'قطعة', unitCost: 10 },
          ])];
        }
        if (pid === 'sub-1') {
          return [makeBom('sub-1', [
            { productId: 'raw-1', productCode: 'RM-001', productName: 'Steel', quantity: 2, unit: 'kg', unitCost: 5 },
          ])];
        }
        return [];
      });
      mockInventoryService.getStockLevelsByProduct.mockImplementation(async () => []);

      await service.runMrp(mockProductionService, mockInventoryService);

      const planned = Object.values(mockStore.data[COLLECTIONS.MRP_PLANNED_ORDERS] ?? {}) as Record<string, unknown>[];
      const byProduct = new Map(planned.map((row) => [row.productId, row]));
      expect(byProduct.get('sub-1')?.orderType).toBe('manufacturing');
      expect(byProduct.get('raw-1')?.orderType).toBe('purchase');
    });
  });

  describe('approvePlannedOrder', () => {
    it('should set planned order to approved', async () => {
      // Seed a planned order
      const col = COLLECTIONS.MRP_PLANNED_ORDERS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]['po-1'] = {
        id: 'po-1', orderNumber: 'PO-001', productId: 'p', productCode: 'C', productName: 'N',
        quantity: 10, unit: 'kg', unitCost: 5, totalCost: 50, leadTimeDays: 14,
        requiredByDate: mockTimestamp, suggestedOrderDate: mockTimestamp,
        status: 'pending', sourceOrderIds: [], mrpRunId: 'run-1',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };

      await service.approvePlannedOrder('po-1');

      const updated = await service.plannedOrders.getById('po-1');
      expect(updated!.status).toBe('approved');
    });
  });

  describe('cancelPlannedOrder', () => {
    it('should set planned order to cancelled', async () => {
      const col = COLLECTIONS.MRP_PLANNED_ORDERS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]['po-1'] = {
        id: 'po-1', orderNumber: 'PO-001', productId: 'p', productCode: 'C', productName: 'N',
        quantity: 10, unit: 'kg', unitCost: 5, totalCost: 50, leadTimeDays: 14,
        requiredByDate: mockTimestamp, suggestedOrderDate: mockTimestamp,
        status: 'pending', sourceOrderIds: [], mrpRunId: 'run-1',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };

      await service.cancelPlannedOrder('po-1');

      const updated = await service.plannedOrders.getById('po-1');
      expect(updated!.status).toBe('cancelled');
    });
  });

  describe('convertToRequisition', () => {
    it('should convert a pending planned order to a purchase requisition', async () => {
      const col = COLLECTIONS.MRP_PLANNED_ORDERS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]['po-1'] = {
        id: 'po-1', orderNumber: 'PO-001', productId: 'p', productCode: 'C', productName: 'N',
        quantity: 10, unit: 'kg', unitCost: 5, totalCost: 50, leadTimeDays: 14,
        requiredByDate: mockTimestamp, suggestedOrderDate: mockTimestamp,
        status: 'pending', sourceOrderIds: [], mrpRunId: 'run-1',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };

      const mockProcurement = {
        createRequisitionInTxn: vi.fn().mockImplementation(async (_ctx: unknown, data: any) => {
          const id = 'pr-1';
          const prCol = COLLECTIONS.PURCHASE_REQUISITIONS;
          if (!mockStore.data[prCol]) mockStore.data[prCol] = {};
          mockStore.data[prCol]![id] = {
            id, ...data, prNumber: 'PR-001', status: 'draft',
            createdAt: mockTimestamp, updatedAt: mockTimestamp,
          };
          return { id, prNumber: 'PR-001' };
        }),
      };

      const result = await service.convertToRequisition('po-1', mockProcurement);

      expect(result.prId).toBeTruthy();
      expect(result.prNumber).toBe('PR-001');
      expect(mockProcurement.createRequisitionInTxn).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ department: 'Production' }),
        expect.any(String),
        // The requester's display name travels as its own argument, so the
        // requisition document carries a NAME in `requestedBy` while the uid
        // stays with the write context (used for ownership + notifications).
        expect.any(String),
      );
      expect(mockProcurement.createRequisitionInTxn.mock.calls[0]![1]).not.toHaveProperty('requestedBy');
      expect(mockProcurement.createRequisitionInTxn.mock.calls[0]![3]).not.toBe('');

      const updated = await service.plannedOrders.getById('po-1');
      expect(updated!.status).toBe('converted_to_pr');
      expect(updated!.purchaseRequisitionId).toBe(result.prId);
    });

    it('refuses to convert a manufacturing planned order into a purchase requisition', async () => {
      const col = COLLECTIONS.MRP_PLANNED_ORDERS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]['po-1'] = {
        id: 'po-1', orderNumber: 'PO-001', productId: 'p', productCode: 'C', productName: 'N',
        quantity: 10, unit: 'kg', unitCost: 5, totalCost: 50, leadTimeDays: 14,
        requiredByDate: mockTimestamp, suggestedOrderDate: mockTimestamp,
        status: 'pending', orderType: 'manufacturing', sourceOrderIds: [], mrpRunId: 'run-1',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };
      const createRequisitionInTxn = vi.fn();

      await expect(service.convertToRequisition('po-1', { createRequisitionInTxn }))
        .rejects.toThrow(/manufacturing planned order/);
      expect(createRequisitionInTxn).not.toHaveBeenCalled();
    });

    it('should throw if planned order not found', async () => {
      await expect(service.convertToRequisition('non-existent', { createRequisitionInTxn: vi.fn() }))
        .rejects.toThrow('Planned order not found');
    });

    it('should throw if planned order status is not pending or approved', async () => {
      const col = COLLECTIONS.MRP_PLANNED_ORDERS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]['po-1'] = {
        id: 'po-1', orderNumber: 'PO-001', productId: 'p', productCode: 'C', productName: 'N',
        quantity: 10, unit: 'kg', unitCost: 5, totalCost: 50, leadTimeDays: 14,
        requiredByDate: mockTimestamp, suggestedOrderDate: mockTimestamp,
        status: 'cancelled', sourceOrderIds: [], mrpRunId: 'run-1',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };

      await expect(service.convertToRequisition('po-1', { createRequisitionInTxn: vi.fn() }))
        .rejects.toThrow('Only pending or approved planned orders can be converted');
    });
  });

  describe('getDashboardSummary', () => {
    it('should return summary from latest run', async () => {
      const runCol = COLLECTIONS.MRP_RUNS;
      if (!mockStore.data[runCol]) mockStore.data[runCol] = {};
      mockStore.data[runCol]['run-1'] = {
        id: 'run-1', runNumber: 'MRP-001', status: 'completed', lowStockItems: 3,
        startedAt: mockTimestamp, createdAt: mockTimestamp,
      };

      const poCol = COLLECTIONS.MRP_PLANNED_ORDERS;
      if (!mockStore.data[poCol]) mockStore.data[poCol] = {};
      mockStore.data[poCol]['po-1'] = {
        id: 'po-1', status: 'pending', totalCost: 250,
        mrpRunId: 'run-1', createdAt: mockTimestamp,
      };

      const summary = await service.getDashboardSummary();

      expect(summary.totalRuns).toBe(1);
      expect(summary.pendingPlannedOrders).toBe(1);
      expect(summary.totalShortageCost).toBe(250);
      expect(summary.lowStockItems).toBe(3);
    });
  });
});
