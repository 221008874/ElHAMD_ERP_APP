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
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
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

  function matchesConstraints(docVal: Record<string, unknown>, docId?: string): boolean {
    for (const c of activeConstraints) {
      if (c.field === '__name__') {
        // documentId() queries compare against the document key, not a field.
        if (c.op === 'in' && !(c.value as unknown[]).includes(docId)) return false;
        if (c.op === '==' && docId !== c.value) return false;
      } else if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        const arr = c.value as unknown[];
        if (!arr.includes(docVal[c.field])) return false;
      } else if (c.op === '>=') {
        if (typeof docVal[c.field] === 'number' && (docVal[c.field] as number) < (c.value as number)) return false;
        // WI-4: string prefix ranges (lexicographic, like Firestore).
        if (typeof docVal[c.field] === 'string' && typeof c.value === 'string' && (docVal[c.field] as string) < c.value) return false;
      } else if (c.op === '<=') {
        if (typeof docVal[c.field] === 'number' && (docVal[c.field] as number) > (c.value as number)) return false;
        if (typeof docVal[c.field] === 'string' && typeof c.value === 'string' && (docVal[c.field] as string) > c.value) return false;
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
        entries = entries.filter(([id, d]) => matchesConstraints(d as Record<string, unknown>, id));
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
    documentId: vi.fn(() => '__name__'),
    Timestamp: {
      now: vi.fn(() => ({ toDate: () => mockTimestamp, valueOf: () => mockTimestamp.getTime() })),
      fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })),
    },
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
const { InventoryTransactionService } = await import('../InventoryTransactionService');

function seedStockLevel(productId: string, warehouseId: string, quantity: number, opts?: { productName?: string; productCode?: string; reservedQuantity?: number; omitAvailable?: boolean }) {
  const col = COLLECTIONS.STOCK_LEVELS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = 'seed-' + (++mockStore.docCounter);
  const entry: Record<string, unknown> = {
    id,
    productId,
    warehouseId,
    productName: opts?.productName ?? 'Test Product',
    productCode: opts?.productCode ?? 'TP-001',
    quantity,
    reservedQuantity: opts?.reservedQuantity ?? 0,
    minimumStockLevel: 5,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  if (!opts?.omitAvailable) entry.availableQuantity = quantity - (opts?.reservedQuantity ?? 0);
  mockStore.data[col][id] = entry;
  return mockStore.data[col][id];
}

function seedLot(id: string, productId: string, warehouseId: string, quantity: number, lotNumber = id) {
  if (!mockStore.data[COLLECTIONS.STOCK_LOTS]) mockStore.data[COLLECTIONS.STOCK_LOTS] = {};
  mockStore.data[COLLECTIONS.STOCK_LOTS]![id] = {
    id,
    lotNumber,
    productId,
    warehouseId,
    productName: 'Test Product',
    productCode: 'TP-001',
    quantity,
    reservedQuantity: 0,
    availableQuantity: quantity,
    status: 'active',
    qualityStatus: 'passed',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  return mockStore.data[COLLECTIONS.STOCK_LOTS]![id];
}

function seedMovement(opts: {
  productId: string;
  warehouseId: string;
  movementType: 'in' | 'out';
  quantity: number;
  referenceType: string;
  referenceId: string;
  notes?: string;
  createdBy?: string;
}) {
  const col = COLLECTIONS.STOCK_MOVEMENTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = 'seed-mv-' + (++mockStore.docCounter);
  const entry: Record<string, unknown> = {
    id,
    productId: opts.productId,
    warehouseId: opts.warehouseId,
    movementType: opts.movementType,
    quantity: opts.quantity,
    referenceType: opts.referenceType,
    referenceId: opts.referenceId,
    notes: opts.notes ?? '',
    createdBy: opts.createdBy ?? 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  mockStore.data[col][id] = entry;
  return entry;
}

function seedTransfer(opts: {
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  items: Array<{ productId: string; productName: string; quantity: number }>;
  status: 'draft' | 'approved' | 'completed' | 'cancelled';
  notes?: string;
  createdBy?: string;
}) {
  const col = COLLECTIONS.STOCK_TRANSFERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = 'seed-tf-' + (++mockStore.docCounter);
  const entry: Record<string, unknown> = {
    id,
    sourceWarehouseId: opts.sourceWarehouseId,
    destinationWarehouseId: opts.destinationWarehouseId,
    items: opts.items,
    status: opts.status,
    notes: opts.notes ?? '',
    createdBy: opts.createdBy ?? 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  mockStore.data[col][id] = entry;
  return entry;
}

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

describe('stock level identity', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
  });

  it('uses a deterministic product-warehouse id for a new stock level', async () => {
    const resolved = await InventoryTransactionService.resolveStockLevelId('prod-1', 'wh-1');
    expect(resolved).toEqual({ id: 'prod-1_wh-1', exists: false });
  });

  it('resolves an existing random-id stock level without changing its identity', async () => {
    const legacy = seedStockLevel('prod-1', 'wh-1', 10);
    const resolved = await InventoryTransactionService.resolveStockLevelId('prod-1', 'wh-1');
    expect(resolved).toEqual({ id: legacy.id, exists: true });
  });
});

describe('InventoryService', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    // Parent docs the create-time guards now require: active warehouses and
    // active product masters (prod-invalid is intentionally left unseeded —
    // tests assert it fails validation).
    mockStore.data[COLLECTIONS.WAREHOUSES] = Object.fromEntries(
      ['wh-1', 'wh-2', 'wh-3', 'wh-source', 'wh-dest'].map((id) => [
        id, { id, name: id.toUpperCase(), isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      ]),
    );
    mockStore.data[COLLECTIONS.PRODUCTS] = Object.fromEntries(
      ['prod-1', 'prod-2', 'prod-3', 'prod-4', 'prod-5', 'prod-6', 'prod-7', 'prod-8', 'prod-9', 'prod-10',
       'prod-11', 'prod-a', 'prod-b', 'prod-c', 'prod-edit', 'prod-lot', 'prod-lot-create', 'prod-owned',
       'prod-race', 'prod-serial'].map((id) => [
        id, { id, code: id, name: id, unit: 'pcs', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      ]),
    );
    service = new InventoryService();
  });

  describe('Create Stock Movement (IN)', () => {
    it('should create an IN movement record, update stock level, and audit atomically', async () => {
      seedStockLevel('prod-1', 'wh-1', 10);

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

      const levels = await service.stockLevels.getAll();
      const level = levels.find((l) => l.productId === 'prod-1' && l.warehouseId === 'wh-1');
      expect(level).toBeDefined();
      expect(level!.quantity).toBe(15);
      expect(level!.availableQuantity).toBe(15);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('CREATE_MOVEMENT');
    });

    it('should create a stock level when the movement references a new product/warehouse', async () => {
      await service.createMovement({
        productId: 'prod-1',
        warehouseId: 'wh-1',
        movementType: 'in',
        quantity: 5,
        referenceType: 'purchase_order',
        referenceId: 'PO-001',
        notes: 'Received goods',
      });

      const levels = await service.stockLevels.getAll();
      expect(levels).toHaveLength(1);
      expect(levels[0]!.id).toBe('prod-1_wh-1');
      expect(levels[0]!.quantity).toBe(5);
      expect(levels[0]!.availableQuantity).toBe(5);
    });
  });

  describe('Create Stock Movement (OUT)', () => {
    it('should create an OUT movement record, decrement stock level, and audit atomically', async () => {
      seedStockLevel('prod-2', 'wh-1', 10);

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

      const levels = await service.stockLevels.getAll();
      const level = levels.find((l) => l.productId === 'prod-2' && l.warehouseId === 'wh-1');
      expect(level).toBeDefined();
      expect(level!.quantity).toBe(7);
      expect(level!.availableQuantity).toBe(7);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('CREATE_MOVEMENT');
    });
  });

  describe('Manual movement ownership', () => {
    it.each(['adjustment', 'transfer_in', 'transfer_out'])(
      'rejects manual %s movements',
      async (movementType) => {
        seedStockLevel('prod-owned', 'wh-1', 10);
        await expect(service.createMovement({
          productId: 'prod-owned',
          warehouseId: 'wh-1',
          movementType: movementType as any,
          quantity: movementType === 'transfer_out' ? -1 : 1,
          referenceType: 'manual',
          referenceId: 'manual-1',
        })).rejects.toThrow(`Movement type ${movementType} must be created through its inventory workflow`);

        expect(Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS]!)[0]!.quantity).toBe(10);
        expect(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS]).toBeUndefined();
        expect(getAuditLogs()).toHaveLength(0);
      },
    );
  });

  describe('Transfer workflow', () => {
    it.each([
      [{ sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst', items: [], notes: '' }, 'at least one item'],
      [{ sourceWarehouseId: 'wh-same', destinationWarehouseId: 'wh-same', items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1 }], notes: '' }, 'must be different'],
      [{ sourceWarehouseId: ' ', destinationWarehouseId: 'wh-dst', items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1 }], notes: '' }, 'Source warehouse is required'],
      [{ sourceWarehouseId: 'wh-src', destinationWarehouseId: ' ', items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1 }], notes: '' }, 'Destination warehouse is required'],
      [{ sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst', items: [{ productId: ' ', productName: 'Widget', quantity: 1 }], notes: '' }, 'product is required'],
      [{ sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst', items: [{ productId: 'prod-1', productName: 'Widget', quantity: 0 }], notes: '' }, 'positive finite number'],
      [{ sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst', items: [{ productId: 'prod-1', productName: 'Widget', quantity: -1 }], notes: '' }, 'positive finite number'],
      [{ sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst', items: [{ productId: 'prod-1', productName: 'Widget', quantity: Number.NaN }], notes: '' }, 'positive finite number'],
    ])('rejects invalid transfer input %#', async (data, message) => {
      await expect(service.createTransfer(data)).rejects.toThrow(message);
      expect(mockStore.data[COLLECTIONS.STOCK_TRANSFERS]).toBeUndefined();
      expect(getAuditLogs()).toHaveLength(0);
    });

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

    it('aggregates duplicate product lines before transferring stock', async () => {
      seedStockLevel('prod-3', 'wh-source', 50);
      seedStockLevel('prod-3', 'wh-dest', 10);

      const transfer = await service.createTransfer({
        sourceWarehouseId: 'wh-source',
        destinationWarehouseId: 'wh-dest',
        items: [
          { productId: 'prod-3', productName: 'Widget', quantity: 2 },
          { productId: 'prod-3', productName: 'Widget', quantity: 3 },
        ],
        notes: 'duplicate transfer test',
      });

      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce({ ...mockAuthCtx, userId: 'user-2' });
      await service.approveTransfer(transfer.id);
      await service.completeTransfer(transfer.id);

      const levels = await service.stockLevels.getAll();
      expect(levels.find((level: any) => level.warehouseId === 'wh-source')!.quantity).toBe(45);
      expect(levels.find((level: any) => level.warehouseId === 'wh-dest')!.quantity).toBe(15);
    });
    it('re-reads and rejects a transfer that leaves approved state before the transaction', async () => {
      const transfer = seedTransfer({
        sourceWarehouseId: 'wh-source',
        destinationWarehouseId: 'wh-dest',
        items: [{ productId: 'prod-race', productName: 'Widget', quantity: 5 }],
        status: 'approved',
        createdBy: 'user-2',
      });
      seedStockLevel('prod-race', 'wh-source', 20);
      seedStockLevel('prod-race', 'wh-dest', 3);
      const originalResolve = InventoryTransactionService.resolveStockLevelId.bind(InventoryTransactionService);
      const resolveSpy = vi.spyOn(InventoryTransactionService, 'resolveStockLevelId').mockImplementationOnce(async (...args) => {
        const resolved = await originalResolve(...args);
        mockStore.data[COLLECTIONS.STOCK_TRANSFERS]![transfer.id]!.status = 'completed';
        return resolved;
      });

      await expect(service.completeTransfer(transfer.id)).rejects.toThrow('Only approved transfers can be completed');
      resolveSpy.mockRestore();

      expect(Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS]!).find((level) => level.warehouseId === 'wh-source')!.quantity).toBe(20);
      expect(Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS]!).find((level) => level.warehouseId === 'wh-dest')!.quantity).toBe(3);
      expect(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS]).toBeUndefined();
      expect(getAuditLogs()).toHaveLength(0);
    });

    it('moves the selected lot and aggregate stock to the destination atomically', async () => {
      seedStockLevel('prod-lot', 'wh-source', 10);
      seedStockLevel('prod-lot', 'wh-dest', 2);
      seedLot('lot-1', 'prod-lot', 'wh-source', 10, 'LOT-1');

      const transfer = await service.createStockTransferWithLots({
        sourceWarehouseId: 'wh-source',
        destinationWarehouseId: 'wh-dest',
        items: [{ productId: 'prod-lot', productName: 'Test Product', quantity: 4, lotId: 'lot-1' }],
        notes: 'lot transfer',
      });

      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce({ ...mockAuthCtx, userId: 'user-2' });
      await service.approveTransfer(transfer.id);
      await service.completeTransferWithLots(transfer.id);

      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS]!);
      expect(levels.find((level) => level.warehouseId === 'wh-source')!.quantity).toBe(6);
      expect(levels.find((level) => level.warehouseId === 'wh-dest')!.quantity).toBe(6);
      expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-1']!.quantity).toBe(6);
      const destinationLot = Object.values(mockStore.data[COLLECTIONS.STOCK_LOTS]!).find(
        (lot) => lot.warehouseId === 'wh-dest' && lot.lotNumber === 'LOT-1',
      );
      expect(destinationLot).toBeDefined();
      expect(destinationLot!.quantity).toBe(4);
    });

    it('does not mutate a lot during transfer creation', async () => {
      seedStockLevel('prod-lot-create', 'wh-source', 5);
      seedLot('lot-create', 'prod-lot-create', 'wh-source', 5, 'LOT-CREATE');
      await service.createStockTransferWithLots({
        sourceWarehouseId: 'wh-source',
        destinationWarehouseId: 'wh-dest',
        items: [{ productId: 'prod-lot-create', productName: 'Test Product', quantity: 2, lotId: 'lot-create' }],
        notes: 'draft lot transfer',
      });
      expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-create']!.quantity).toBe(5);
      expect(Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS]!).find((level) => level.productId === 'prod-lot-create')!.quantity).toBe(5);
    });

    it('rejects direct lot quantity edits while preserving metadata updates', async () => {
      seedLot('lot-edit', 'prod-edit', 'wh-1', 5, 'LOT-EDIT');
      const { lotService } = await import('../LotService');
      await expect(lotService.updateLot('lot-edit', { quantity: 9 })).rejects.toThrow(/cannot be edited directly/);
      await lotService.updateLot('lot-edit', { qualityStatus: 'conditional' });
      expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-edit']!.qualityStatus).toBe('conditional');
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

  it('creates serial tracking and aggregate stock in one transaction', async () => {
    const serial = await service.createSerialNumberTracking({
      serialNumber: 'SN-COULED',
      productId: 'prod-serial',
      warehouseId: 'wh-1',
    });
    expect(serial.status).toBe('in_stock');
    expect(Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS]!)).toEqual([
      expect.objectContaining({ productId: 'prod-serial', warehouseId: 'wh-1', quantity: 1, availableQuantity: 1 }),
    ]);
    expect(mockStore.data[COLLECTIONS.SERIAL_NUMBERS]![serial.id]!.serialNumber).toBe('SN-COULED');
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

    it('posts the value change of the adjustment to the ledger', async () => {
      seedStockLevel('prod-4', 'wh-1', 10);
      mockStore.data[COLLECTIONS.PRODUCTS]!['prod-4']!.costPrice = 8;
      mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
        default: {
          id: 'default', autoPostEnabled: true, currency: 'EGP',
          defaultInventoryAccountId: 'acc-inv',
          defaultInventoryAdjustmentAccountId: 'acc-adj',
          createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };
      mockStore.data[COLLECTIONS.ACCOUNTS] = {
        'acc-inv': { id: 'acc-inv', code: '1140', name: 'Inventory', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'acc-adj': { id: 'acc-adj', code: '5900', name: 'Inventory Adjustment', accountType: 'expense', isGroup: false, allowPosting: true, isActive: true, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };
      mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
        'fp-1': { id: 'fp-1', name: '2026', status: 'open', granularity: 'year', startDate: new Date('2020-01-01'), endDate: new Date('2099-12-31'), createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };

      // 10 → 25 is +15 units at 8 = +120: Dr Inventory / Cr Adjustment.
      await service.createAdjustment('prod-4', 'wh-1', 25, 'COUNT_CORRECTION');

      const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, unknown>[];
      expect(entries).toHaveLength(1);
      expect(entries[0]!.status).toBe('posted');
      expect(entries[0]!.sourceDocumentType).toBe('inventory_adjustment');
      expect(entries[0]!.lines).toEqual([
        expect.objectContaining({ accountId: 'acc-inv', debit: 120, credit: 0 }),
        expect.objectContaining({ accountId: 'acc-adj', debit: 0, credit: 120 }),
      ]);
    });

    it('refuses the adjustment when the stock moved after it was priced', async () => {
      seedStockLevel('prod-4', 'wh-1', 10);
      mockStore.data[COLLECTIONS.PRODUCTS]!['prod-4']!.costPrice = 8;
      mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
        default: { id: 'default', autoPostEnabled: true, currency: 'EGP', defaultInventoryAccountId: 'acc-inv', defaultInventoryAdjustmentAccountId: 'acc-adj', createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };
      mockStore.data[COLLECTIONS.ACCOUNTS] = {
        'acc-inv': { id: 'acc-inv', code: '1140', name: 'Inventory', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'acc-adj': { id: 'acc-adj', code: '5900', name: 'Inventory Adjustment', accountType: 'expense', isGroup: false, allowPosting: true, isActive: true, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };
      mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
        'fp-1': { id: 'fp-1', name: '2026', status: 'open', granularity: 'year', startDate: new Date('2020-01-01'), endDate: new Date('2099-12-31'), createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };

      // The amount is priced from a pre-transaction read; the transaction
      // re-reads the level. Make the in-transaction read disagree, as a
      // concurrent movement would, and the adjustment must refuse rather than
      // book a value that no longer matches the stock.
      const { runTransaction } = await import('firebase/firestore');
      const realRun = vi.mocked(runTransaction).getMockImplementation()!;
      let stockRead = false;
      // Not `mockImplementationOnce`: `documentNumberService.next` runs its own
      // transaction first, so the wrapper has to stay armed until the one that
      // reads the stock level.
      vi.mocked(runTransaction).mockImplementation(async (db: any, cb: any) => realRun(db, async (txn: any) => {
        const guarded = {
          ...txn,
          get: async (ref: any) => {
            const snap = await txn.get(ref);
            if (!stockRead && ref.col === COLLECTIONS.STOCK_LEVELS) {
              stockRead = true;
              return { id: ref.id, exists: () => true, data: () => ({ ...snap.data(), quantity: 12 }) };
            }
            return snap;
          },
        };
        return cb(guarded);
      }));

      await expect(service.createAdjustment('prod-4', 'wh-1', 25, 'COUNT_CORRECTION'))
        .rejects.toThrow(/changed while the adjustment was being prepared/);
      expect(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]).toBeUndefined();
    });

    it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
      'rejects invalid adjusted quantity %s',
      async (newQuantity) => {
        await expect(
          service.createAdjustment('prod-invalid', 'wh-1', newQuantity, 'INVALID_QUANTITY'),
        ).rejects.toThrow('Adjusted quantity must be a non-negative finite number');

        expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]).toBeUndefined();
        expect(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS]).toBeUndefined();
        expect(getAuditLogs()).toHaveLength(0);
      },
    );

    it('should reject adjusting below reserved stock', async () => {
      seedStockLevel('prod-5', 'wh-1', 10, { reservedQuantity: 4 });

      await expect(
        service.createAdjustment('prod-5', 'wh-1', 3, 'COUNT_CORRECTION', 'Trying to dip below reserved'),
      ).rejects.toThrow('Cannot adjust below committed stock: 4 reserved + 0 held, new quantity 3');

      const levels = await service.stockLevels.getAll();
      const level = levels.find((l) => l.productId === 'prod-5' && l.warehouseId === 'wh-1');
      expect(level!.quantity).toBe(10);
      expect(level!.availableQuantity).toBe(6);
      expect(getAuditLogs()).toHaveLength(0);
    });

    it('should allow adjusting down to the reserved boundary', async () => {
      seedStockLevel('prod-6', 'wh-1', 10, { reservedQuantity: 4 });

      await service.createAdjustment('prod-6', 'wh-1', 4, 'COUNT_CORRECTION', 'Down to exactly the reserved amount');

      const levels = await service.stockLevels.getAll();
      const level = levels.find((l) => l.productId === 'prod-6' && l.warehouseId === 'wh-1');
      expect(level!.quantity).toBe(4);
      expect(level!.availableQuantity).toBe(0);
    });

    it('should reconstruct availableQuantity for legacy seed docs that lack the field', async () => {
      seedStockLevel('prod-7', 'wh-1', 10, { omitAvailable: true, reservedQuantity: 3 });

      await service.createAdjustment('prod-7', 'wh-1', 20, 'COUNT_CORRECTION', 'Legacy doc, no available field');

      const levels = await service.stockLevels.getAll();
      const level = levels.find((l) => l.productId === 'prod-7' && l.warehouseId === 'wh-1');
      expect(level!.quantity).toBe(20);
      expect(level!.availableQuantity).toBe(17);
      expect(Number.isFinite(level!.availableQuantity)).toBe(true);
    });

    it('should persist oldQuantity/newQuantity on the adjustment movement', async () => {
      seedStockLevel('prod-4', 'wh-1', 10);

      await service.createAdjustment('prod-4', 'wh-1', 25, 'COUNT_CORRECTION', 'Before/after snapshot');

      const movements = await service.stockMovements.getAll();
      const adjustmentMovement = movements.find((m: any) => m.movementType === 'adjustment');
      expect(adjustmentMovement).toBeDefined();
      expect(adjustmentMovement!.quantity).toBe(15);
      expect(adjustmentMovement!.oldQuantity).toBe(10);
      expect(adjustmentMovement!.newQuantity).toBe(25);
    });

    it('should persist oldQuantity 0 when adjusting a product with no prior level', async () => {
      await service.createAdjustment('prod-9', 'wh-1', 7, 'COUNT_CORRECTION', 'First count');

      const movements = await service.stockMovements.getAll();
      const adjustmentMovement = movements.find((m: any) => m.movementType === 'adjustment');
      expect(adjustmentMovement).toBeDefined();
      expect(adjustmentMovement!.quantity).toBe(7);
      expect(adjustmentMovement!.oldQuantity).toBe(0);
      expect(adjustmentMovement!.newQuantity).toBe(7);
    });
  });

  describe('Set Minimum Stock Level', () => {
    it('should update minimumStockLevel with an atomic audit', async () => {
      const seeded = seedStockLevel('prod-8', 'wh-1', 10);

      await service.setMinimumStockLevel(seeded.id, 25);

      const level = await service.stockLevels.getById(seeded.id);
      expect(level!.minimumStockLevel).toBe(25);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('STOCK_MINIMUM_UPDATED');
    });

    it('should reject a negative minimum', async () => {
      const seeded = seedStockLevel('prod-8', 'wh-1', 10);

      await expect(service.setMinimumStockLevel(seeded.id, -5)).rejects.toThrow(
        'Minimum stock level must be a non-negative number',
      );

      const level = await service.stockLevels.getById(seeded.id);
      expect(level!.minimumStockLevel).toBe(5);
      expect(getAuditLogs()).toHaveLength(0);
    });

    it('should reject updating a missing stock level', async () => {
      await expect(service.setMinimumStockLevel('missing-id', 10)).rejects.toThrow('Stock level not found');
      expect(getAuditLogs()).toHaveLength(0);
    });
  });

  describe('List Stock Levels', () => {
    it('should return only low-stock levels when lowStockOnly is set', async () => {
      seedStockLevel('prod-9', 'wh-1', 5, { productName: 'Low Product' });
      seedStockLevel('prod-10', 'wh-1', 100, { productName: 'Healthy Product' });
      seedStockLevel('prod-11', 'wh-1', 4, { productName: 'Borderline Product' });

      const low = await service.listStockLevels({ lowStockOnly: true });

      expect(low.data).toHaveLength(2);
      expect(low.data.map((l) => l.productName).sort()).toEqual(['Borderline Product', 'Low Product']);
      expect(low.hasMore).toBe(false);
    });

    it('should honor search and warehouse filters within the low-stock view', async () => {
      seedStockLevel('prod-9', 'wh-1', 5, { productName: 'Low Product' });
      seedStockLevel('prod-9', 'wh-2', 5, { productName: 'Low Product' });

      const low = await service.listStockLevels({ lowStockOnly: true, warehouseId: 'wh-2', search: 'low' });

      expect(low.data).toHaveLength(1);
      expect(low.data[0]!.warehouseId).toBe('wh-2');
    });
  });

  describe('List Stock Movements (search)', () => {
    it('should filter movements by referenceId prefix (WI-4 server search)', async () => {
      seedMovement({ productId: 'prod-a', warehouseId: 'wh-1', movementType: 'in', quantity: 5, referenceType: 'purchase_order', referenceId: 'PO-001', notes: 'Received goods' });
      seedMovement({ productId: 'prod-b', warehouseId: 'wh-2', movementType: 'out', quantity: -2, referenceType: 'sales_order', referenceId: 'SO-001', notes: 'Shipped to customer' });
      seedMovement({ productId: 'prod-c', warehouseId: 'wh-3', movementType: 'in', quantity: 3, referenceType: 'adjustment', referenceId: 'ADJ-001', notes: 'Manual count correction' });

      const res = await service.listMovements({ search: 'SO-001' });
      expect(res.data).toHaveLength(1);
      expect(res.data[0]!.referenceId).toBe('SO-001');
      expect(res.hasMore).toBe(false);
    });

    it('should combine search with the movement type filter', async () => {
      seedMovement({ productId: 'prod-a', warehouseId: 'wh-1', movementType: 'in', quantity: 5, referenceType: 'purchase_order', referenceId: 'PO-001' });
      seedMovement({ productId: 'prod-b', warehouseId: 'wh-1', movementType: 'out', quantity: -2, referenceType: 'purchase_order', referenceId: 'PO-002' });

      const res = await service.listMovements({ search: 'PO-00', movementType: 'out' });
      expect(res.data).toHaveLength(1);
      expect(res.data[0]!.movementType).toBe('out');
    });

    it('should match prefixes only, not infixes (WI-4 prefix semantics)', async () => {
      seedMovement({ productId: 'prod-a', warehouseId: 'wh-1', movementType: 'in', quantity: 5, referenceType: 'purchase_order', referenceId: 'PO-001', notes: 'Received Goods' });

      const prefix = await service.listMovements({ search: 'PO-0' });
      expect(prefix.data).toHaveLength(1);
      const infix = await service.listMovements({ search: 'O-00' });
      expect(infix.data).toHaveLength(0);
    });
  });

  describe('List Transfers (search)', () => {
    it('should filter transfers by notes prefix (WI-4 server search)', async () => {
      seedTransfer({ sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst', items: [{ productId: 'prod-a', productName: 'Widget', quantity: 5 }], status: 'draft', notes: 'Widget restock', createdBy: 'user-1' });
      seedTransfer({ sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst', items: [{ productId: 'prod-b', productName: 'Gadget', quantity: 3 }], status: 'approved', notes: 'Gadget restock', createdBy: 'user-2' });

      const res = await service.listTransfers({ search: 'Gadget' });
      expect(res.data).toHaveLength(1);
      expect(res.data[0]!.notes).toBe('Gadget restock');
      expect(res.hasMore).toBe(false);
    });

    it('should combine transfer search with the status filter', async () => {
      seedTransfer({ sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst', items: [{ productId: 'prod-a', productName: 'Widget', quantity: 5 }], status: 'draft', notes: 'Restock A', createdBy: 'user-1' });
      seedTransfer({ sourceWarehouseId: 'wh-src', destinationWarehouseId: 'wh-dst', items: [{ productId: 'prod-a', productName: 'Widget', quantity: 5 }], status: 'approved', notes: 'Restock B', createdBy: 'user-1' });

      const res = await service.listTransfers({ search: 'Restock', status: 'approved' });
      expect(res.data).toHaveLength(1);
      expect(res.data[0]!.status).toBe('approved');
    });
  });
});
