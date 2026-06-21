import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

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
    doc: (_db: unknown, col: string, id: string) => ({ col, id }),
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
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));
vi.mock('../AuditService', () => ({ AuditService: { log: vi.fn() } }));

const { AuditService } = await import('../AuditService');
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
    it('should create an IN movement record and audit log', async () => {
      await service.createMovement({
        productId: 'prod-1',
        warehouseId: 'wh-1',
        movementType: 'in',
        quantity: 5,
        referenceType: 'purchase_order',
        referenceId: 'PO-001',
        notes: 'Received goods',
      }, 'user-1', 'user@test.com');

      const movements = await service.stockMovements.getAll();
      expect(movements).toHaveLength(1);
      expect(movements[0]!.movementType).toBe('in');
      expect(movements[0]!.quantity).toBe(5);
      expect(movements[0]!.createdBy).toBe('user-1');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CREATE_MOVEMENT' }));
    });
  });

  describe('Create Stock Movement (OUT)', () => {
    it('should create an OUT movement record and audit log', async () => {
      await service.createMovement({
        productId: 'prod-2',
        warehouseId: 'wh-1',
        movementType: 'out',
        quantity: -3,
        referenceType: 'sales_order',
        referenceId: 'SO-001',
        notes: 'Shipped to customer',
      }, 'user-1', 'user@test.com');

      const movements = await service.stockMovements.getAll();
      expect(movements).toHaveLength(1);
      expect(movements[0]!.movementType).toBe('out');
      expect(movements[0]!.quantity).toBe(-3);
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CREATE_MOVEMENT' }));
    });
  });

  describe('Transfer workflow', () => {
    it('should create, approve, and complete a transfer updating stock levels and audit', async () => {
      seedStockLevel('prod-3', 'wh-source', 50);
      seedStockLevel('prod-3', 'wh-dest', 10);

      const transfer = await service.createTransfer({
        sourceWarehouseId: 'wh-source',
        destinationWarehouseId: 'wh-dest',
        items: [{ productId: 'prod-3', productName: 'Widget', quantity: 5 }],
        notes: 'Transfer test',
      }, 'user-1', 'user@test.com');

      expect(transfer.status).toBe('draft');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'TRANSFER_CREATED' }));

      await service.approveTransfer(transfer.id, 'user-2', 'user2@test.com');
      const approved = await service.stockTransfers.getById(transfer.id);
      expect(approved!.status).toBe('approved');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'TRANSFER_APPROVED' }));

      await service.completeTransfer(transfer.id, 'user-3', 'user3@test.com');

      const updateCalls = mockStore.calls.filter((c) => c.startsWith('updateDoc'));
      expect(updateCalls).toHaveLength(4);

      const completed = await service.stockTransfers.getById(transfer.id);
      expect(completed!.status).toBe('completed');
      expect(completed!.completedBy).toBe('user-3');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'TRANSFER_COMPLETED' }));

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
    });
  });

  describe('Stock Adjustment', () => {
    it('should adjust quantity, create movement, and log audit', async () => {
      seedStockLevel('prod-4', 'wh-1', 10);

      await service.createAdjustment(
        'prod-4', 'wh-1', 25, 'COUNT_CORRECTION',
        'user-1', 'user@test.com',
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

      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CREATE_MOVEMENT' }));
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'STOCK_ADJUSTED' }));
    });
  });
});
