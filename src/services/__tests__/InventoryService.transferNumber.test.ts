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
  permissions: ['inventory:write', 'inventory:transfer'],
}));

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
      now: () => ({ toDate: () => mockTimestamp }),
      fromDate: (d: Date) => ({ toDate: () => d }),
    },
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

function seedStockLevel(productId: string, warehouseId: string, quantity: number) {
  const col = COLLECTIONS.STOCK_LEVELS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = 'seed-' + (++mockStore.docCounter);
  mockStore.data[col][id] = {
    id,
    productId,
    warehouseId,
    productName: 'Test Product',
    productCode: 'TP-001',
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

/** Legacy transfer doc as written before numbering existed (no `transferNumber`). */
function seedLegacyTransfer() {
  const col = COLLECTIONS.STOCK_TRANSFERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = 'legacy-tf-' + (++mockStore.docCounter);
  mockStore.data[col][id] = {
    id,
    sourceWarehouseId: 'wh-source',
    destinationWarehouseId: 'wh-dest',
    items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5 }],
    status: 'draft',
    notes: 'pre-numbering transfer',
    createdBy: 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  return id;
}

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

describe('InventoryService.createTransfer transferNumber', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    // Parent docs the create-time warehouse guards now require.
    mockStore.data[COLLECTIONS.WAREHOUSES] = {
      'wh-source': { id: 'wh-source', name: 'Source WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'wh-dest': { id: 'wh-dest', name: 'Dest WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    service = new InventoryService();
  });

  it('issues a sequential TRF number on create (returned, stored, audited)', async () => {
    const transfer = await service.createTransfer({
      sourceWarehouseId: 'wh-source',
      destinationWarehouseId: 'wh-dest',
      items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5 }],
      notes: 'numbering test',
    });

    expect(transfer.transferNumber).toBe('TRF-000001');

    const stored = await service.stockTransfers.getById(transfer.id);
    expect(stored!.transferNumber).toBe('TRF-000001');

    const audits = getAuditLogs();
    const created = audits.find((a) => a.action === 'TRANSFER_CREATED');
    expect(created).toBeTruthy();
    expect((created!.details as Record<string, unknown>).transferNumber).toBe('TRF-000001');
  });

  it('issues unique sequential numbers per transfer (existing counter guarantees)', async () => {
    const first = await service.createTransfer({
      sourceWarehouseId: 'wh-source',
      destinationWarehouseId: 'wh-dest',
      items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1 }],
      notes: 'first',
    });
    const second = await service.createTransfer({
      sourceWarehouseId: 'wh-source',
      destinationWarehouseId: 'wh-dest',
      items: [{ productId: 'prod-1', productName: 'Widget', quantity: 2 }],
      notes: 'second',
    });

    expect(first.transferNumber).toBe('TRF-000001');
    expect(second.transferNumber).toBe('TRF-000002');
    expect(second.transferNumber).not.toBe(first.transferNumber);
  });

  it('legacy transfers without a number keep working (approve + complete)', async () => {
    seedStockLevel('prod-1', 'wh-source', 50);
    seedStockLevel('prod-1', 'wh-dest', 10);
    const id = seedLegacyTransfer();

    const loaded = await service.stockTransfers.getById(id);
    expect(loaded).toBeDefined();
    expect(loaded!.transferNumber).toBeUndefined();
    expect(loaded!.status).toBe('draft');

    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce({ ...mockAuthCtx, userId: 'user-2' });
    await service.approveTransfer(id);
    expect((await service.stockTransfers.getById(id))!.status).toBe('approved');

    await service.completeTransfer(id);
    expect((await service.stockTransfers.getById(id))!.status).toBe('completed');

    const levels = await service.stockLevels.getAll();
    expect(levels.find((l: any) => l.warehouseId === 'wh-source')!.quantity).toBe(45);
    expect(levels.find((l: any) => l.warehouseId === 'wh-dest')!.quantity).toBe(15);
  });
});
