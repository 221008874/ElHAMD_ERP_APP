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

describe('MrpService', () => {
  let service: InstanceType<typeof MrpService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new MrpService();
  });

  describe('runMrp', () => {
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
        createRequisition: vi.fn().mockResolvedValue({ id: 'pr-1', prNumber: 'PR-001' }),
      };

      const result = await service.convertToRequisition('po-1', mockProcurement);

      expect(result.prId).toBe('pr-1');
      expect(result.prNumber).toBe('PR-001');
      expect(mockProcurement.createRequisition).toHaveBeenCalledWith(expect.objectContaining({
        requestedBy: 'MRP System',
        department: 'Production',
      }));

      const updated = await service.plannedOrders.getById('po-1');
      expect(updated!.status).toBe('converted_to_pr');
    });

    it('should throw if planned order not found', async () => {
      await expect(service.convertToRequisition('non-existent', { createRequisition: vi.fn() }))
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

      await expect(service.convertToRequisition('po-1', { createRequisition: vi.fn() }))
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
