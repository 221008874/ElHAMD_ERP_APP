import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { AuthorizationService } from '../AuthorizationService';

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
  permissions: ['inventory:write', 'inventory:transfer', 'procurement:write', 'procurement:approve', 'production:write', 'sales:write'],
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];
  let cursorStack: unknown[] = [];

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
      } else if (c.op === '>=') {
        if (typeof docVal[c.field] === 'number' && (docVal[c.field] as number) < (c.value as number)) return false;
      } else if (c.op === '<=') {
        if (typeof docVal[c.field] === 'number' && (docVal[c.field] as number) > (c.value as number)) return false;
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
        return { col: second };
      }
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const colData = mockStore.data[ref.col];
      const docData = colData?.[ref.id];
      if (!docData) {
        return { id: ref.id, exists: () => false, data: () => undefined };
      }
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
      cursorStack = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsedConstraints.push(c as { field: string; op: string; value: unknown });
        }
        if (c && typeof c === 'object' && '_cursor' in (c as Record<string, unknown>)) {
          cursorStack.push((c as Record<string, unknown>)._cursor);
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsedConstraints };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn((_field: string, _dir?: string) => ({})),
    limit: vi.fn((_n: number) => ({})),
    startAfter: vi.fn((_cursor: unknown) => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    runTransaction: vi.fn(async (_db: unknown, callback: (txn: { get: Function; set: Function; update: Function; delete: Function }) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const colData = mockStore.data[ref.col];
          const docData = colData?.[ref.id];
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

const { InventoryService } = await import('../InventoryService');

function seedStockLevel(productId: string, warehouseId: string, quantity: number, opts?: { productName?: string; productCode?: string }) {
  const col = COLLECTIONS.STOCK_LEVELS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = 'seed-' + (++mockStore.docCounter);
  mockStore.data[col][id] = {
    id,
    productId,
    warehouseId,
    productName: opts?.productName ?? 'Test Product',
    productCode: opts?.productCode ?? 'TP-001',
    quantity,
    reservedQuantity: 0,
    availableQuantity: quantity,
    minimumStockLevel: 5,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  return mockStore.data[col][id];
}

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

describe('InventoryService', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new InventoryService();
  });

  describe('Create Stock Movement (IN)', () => {
    it('should create an IN movement record with atomic audit', async () => {
      await service.createMovement({
        productId: 'prod-1',
        warehouseId: 'wh-1',
        movementType: 'in',
        quantity: 5,
        referenceType: 'purchase_order',
        referenceId: 'PO-001',
        notes: 'Received goods',
      });

      const movements = await service.stockMovements.getAll();
      expect(movements).toHaveLength(1);
      expect(movements[0]!.movementType).toBe('in');
      expect(movements[0]!.quantity).toBe(5);
      expect(movements[0]!.createdBy).toBe('user-1');

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('CREATE_MOVEMENT');
    });
  });

  describe('Create Stock Movement (OUT)', () => {
    it('should create an OUT movement record with atomic audit', async () => {
      await service.createMovement({
        productId: 'prod-2',
        warehouseId: 'wh-1',
        movementType: 'out',
        quantity: -3,
        referenceType: 'sales_order',
        referenceId: 'SO-001',
        notes: 'Shipped to customer',
      });

      const movements = await service.stockMovements.getAll();
      expect(movements).toHaveLength(1);
      expect(movements[0]!.movementType).toBe('out');
      expect(movements[0]!.quantity).toBe(-3);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('CREATE_MOVEMENT');
    });
  });

  describe('Transfer workflow', () => {
    it('should create, approve, and complete a transfer updating stock levels with atomic audit', async () => {
      seedStockLevel('prod-3', 'wh-source', 50);
      seedStockLevel('prod-3', 'wh-dest', 10);

      const transfer = await service.createTransfer({
        sourceWarehouseId: 'wh-source',
        destinationWarehouseId: 'wh-dest',
        items: [{ productId: 'prod-3', productName: 'Widget', quantity: 5 }],
        notes: 'Transfer test',
      });

      expect(transfer.status).toBe('draft');

      let audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('TRANSFER_CREATED');

      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce({ ...mockAuthCtx, userId: 'user-2' });
      await service.approveTransfer(transfer.id);
      const approved = await service.stockTransfers.getById(transfer.id);
      expect(approved!.status).toBe('approved');

      audits = getAuditLogs();
      const approveAudit = audits.find((a) => a.action === 'TRANSFER_APPROVED');
      expect(approveAudit).toBeTruthy();

      await service.completeTransfer(transfer.id);

      const allMovements = await service.stockMovements.getAll();
      expect(allMovements.filter((m: any) => m.movementType === 'transfer_out')).toHaveLength(1);
      expect(allMovements.filter((m: any) => m.movementType === 'transfer_in')).toHaveLength(1);

      const allLevels = await service.stockLevels.getAll();
      const sourceLevel = allLevels.find((l: any) => l.productId === 'prod-3' && l.warehouseId === 'wh-source');
      expect(sourceLevel).toBeDefined();
      expect(sourceLevel!.quantity).toBe(45);

      const destLevel = allLevels.find((l: any) => l.productId === 'prod-3' && l.warehouseId === 'wh-dest');
      expect(destLevel).toBeDefined();
      expect(destLevel!.quantity).toBe(15);

      const completed = await service.stockTransfers.getById(transfer.id);
      expect(completed!.status).toBe('completed');

      audits = getAuditLogs();
      expect(audits.filter((a) => a.action === 'TRANSFER_COMPLETED')).toHaveLength(1);
    });

    it('should reject approving a transfer created by the same user', async () => {
      seedStockLevel('prod-3', 'wh-source', 50);
      seedStockLevel('prod-3', 'wh-dest', 10);

      const transfer = await service.createTransfer({
        sourceWarehouseId: 'wh-source',
        destinationWarehouseId: 'wh-dest',
        items: [{ productId: 'prod-3', productName: 'Widget', quantity: 5 }],
        notes: 'Self-approval guard test',
      });

      await expect(service.approveTransfer(transfer.id)).rejects.toThrow('Cannot approve your own transfer');
    });
  });

  describe('Stock Adjustment', () => {
    it('should adjust quantity, create movement, and log atomic audit', async () => {
      seedStockLevel('prod-4', 'wh-1', 10);

      await service.createAdjustment(
        'prod-4', 'wh-1', 25, 'COUNT_CORRECTION',
        'Count correction from physical inventory',
      );

      const levels = await service.stockLevels.getAll();
      const level = levels.find((l: any) => l.productId === 'prod-4' && l.warehouseId === 'wh-1');
      expect(level).toBeDefined();
      expect(level!.quantity).toBe(25);
      expect(level!.availableQuantity).toBe(25);

      const movements = await service.stockMovements.getAll();
      const adjustmentMovement = movements.find((m: any) => m.movementType === 'adjustment');
      expect(adjustmentMovement).toBeDefined();
      expect(adjustmentMovement!.quantity).toBe(15);
      expect(adjustmentMovement!.referenceType).toBe('stock_adjustment');

      const audits = getAuditLogs();
      expect(audits.filter((a) => a.action === 'STOCK_ADJUSTED')).toHaveLength(1);
    });
  });
});
