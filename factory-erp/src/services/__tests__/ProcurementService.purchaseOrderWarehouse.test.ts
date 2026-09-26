import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { where } from 'firebase/firestore';
import { purchaseOrderFormSchema } from '../../schemas/purchaseOrderSchema';
import { getPurchaseOrderWarehouseNames } from '../../types/firebase/purchase_orders';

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
  permissions: ['inventory:write', 'inventory:transfer', 'procurement:write', 'procurement:approve', 'production:write', 'sales:write'] as any,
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

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        const arr = c.value as unknown[];
        if (!arr.includes(docVal[c.field])) return false;
      } else if (c.op === '>=') {
        const dv = docVal[c.field];
        if (typeof dv === 'number' && typeof c.value === 'number' && dv < c.value) return false;
        if (typeof dv === 'string' && typeof c.value === 'string' && dv < c.value) return false;
      } else if (c.op === '<=') {
        const dv = docVal[c.field];
        if (typeof dv === 'number' && typeof c.value === 'number' && dv > c.value) return false;
        if (typeof dv === 'string' && typeof c.value === 'string' && dv > c.value) return false;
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
      if (cursorStack.length > 0) {
        const cursorIdx = entries.findIndex(([, v]) => v === cursorStack[cursorStack.length - 1]);
        if (cursorIdx >= 0) entries = entries.slice(cursorIdx + 1);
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
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => date),
    },
    runTransaction: vi.fn(async (_db: unknown, callback: (txn: { get: Function; set: Function; update: Function; delete: Function }) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string; collectionName?: string; constraints?: { field: string; op: string; value: unknown }[] }) => {
          if (Array.isArray(ref.constraints)) {
            const colName = ref.collectionName ?? ref.col;
            const colData = mockStore.data[colName];
            if (!colData) return { docs: [], size: 0 };
            let entries = Object.entries(colData);
            for (const c of ref.constraints) {
              if (c.op === '==') {
                entries = entries.filter(([, d]) => (d as Record<string, unknown>)[c.field] === c.value);
              } else if (c.op === 'in') {
                const arr = c.value as unknown[];
                entries = entries.filter(([, d]) => arr.includes((d as Record<string, unknown>)[c.field]));
              }
            }
            return {
              docs: entries.map(([id, d]) => ({
                id,
                data: () => {
                  const { id: _id, ...rest } = d as Record<string, unknown>;
                  return rest;
                },
              })),
              size: entries.length,
            };
          }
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

const { AuthorizationService } = await import('../AuthorizationService');
const { ProcurementService } = await import('../ProcurementService');

const lineItem = {
  productId: 'prod-1', productCode: 'PC-1', productName: 'Test',
  quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50,
};

function seedProducts() {
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Test', unit: 'pcs', baseUnit: 'pcs', unitPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

function actAs(userId: string) {
  const ctx = { ...mockAuthCtx, userId, userEmail: `${userId}@test.com` };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(ctx);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(ctx);
}

describe('ProcurementService purchase-order warehouseId (optional)', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    seedProducts();
    service = new ProcurementService();
  });

  it('createPurchaseOrder persists warehouseId when provided', async () => {
    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      warehouseId: 'wh-1',
      items: [{ ...lineItem }],
      subtotal: 50, tax: 0, total: 50,
    });

    expect(po.warehouseId).toBe('wh-1');
    const stored = await service.purchaseOrders.getById(po.id);
    expect(stored!.warehouseId).toBe('wh-1');
    // Existing behavior preserved.
    expect(stored!.status).toBe('draft');
    expect(stored!.poNumber).toMatch(/^PO-/);
  });

  it('createPurchaseOrder omits warehouseId cleanly when not provided (old POs keep working)', async () => {
    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ ...lineItem }],
      subtotal: 50, tax: 0, total: 50,
    });

    expect(po.warehouseId).toBeUndefined();
    const stored = await service.purchaseOrders.getById(po.id);
    expect(stored!.warehouseId).toBeUndefined();
    expect(stored!.status).toBe('draft');
  });

  it('createPurchaseOrderFromRequisition persists warehouseId when provided', async () => {
    actAs('user-2');
    const req = await service.createRequisition({
      department: 'Engineering',
      items: [{ ...lineItem }],
    });
    actAs('user-1');
    await service.submitRequisition(req.id);
    await service.approveRequisition(req.id);

    const po = await service.createPurchaseOrderFromRequisition(req.id, 'supplier-1', undefined, undefined, 'wh-9');

    expect(po.warehouseId).toBe('wh-9');
    const stored = await service.purchaseOrders.getById(po.id);
    expect(stored!.warehouseId).toBe('wh-9');
    expect(stored!.requisitionId).toBe(req.id);
  });

  it('createPurchaseOrderFromRequisition omits warehouseId cleanly when not provided', async () => {
    actAs('user-2');
    const req = await service.createRequisition({
      department: 'Engineering',
      items: [{ ...lineItem }],
    });
    actAs('user-1');
    await service.submitRequisition(req.id);
    await service.approveRequisition(req.id);

    const po = await service.createPurchaseOrderFromRequisition(req.id, 'supplier-1');

    expect(po.warehouseId).toBeUndefined();
    const stored = await service.purchaseOrders.getById(po.id);
    expect(stored!.warehouseId).toBeUndefined();
  });

  it('purchaseOrderFormSchema keeps warehouseId optional', async () => {
    const base = {
      supplierId: 'supplier-1',
      items: [{ ...lineItem }],
    };
    // Old payloads without warehouseId still validate.
    expect(purchaseOrderFormSchema.safeParse(base).success).toBe(true);
    expect(purchaseOrderFormSchema.safeParse({ ...base, warehouseId: 'wh-1' }).success).toBe(true);
    expect(purchaseOrderFormSchema.safeParse({ ...base, warehouseId: '' }).success).toBe(true);
    // Required fields still enforced.
    expect(purchaseOrderFormSchema.safeParse({ items: [{ ...lineItem }] }).success).toBe(false);
  });

  it('lists POs regardless of warehouseId presence (query path unaffected)', async () => {
    await service.createPurchaseOrder({
      supplierId: 'supplier-1', warehouseId: 'wh-1',
      items: [{ ...lineItem }], subtotal: 50, tax: 0, total: 50,
    });
    await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [{ ...lineItem }], subtotal: 50, tax: 0, total: 50,
    });

    const res = await service.purchaseOrders.query({
      constraints: [where('status', '==', 'draft')],
    });
    expect(res).toHaveLength(2);
  });
});

describe('getPurchaseOrderWarehouseNames (PO table mapping)', () => {
  const lookup = (id: string) => (id === 'wh-1' ? 'Main · WH-1' : undefined);

  it('prefers the PO own warehouse name when known', () => {
    expect(getPurchaseOrderWarehouseNames({ warehouseId: 'wh-1' }, lookup, ['GR Warehouse'])).toEqual(['Main · WH-1']);
  });

  it('falls back to receipt-derived names when warehouseId is unknown — never raw ids', () => {
    const names = getPurchaseOrderWarehouseNames({ warehouseId: 'wh-deleted' }, lookup, ['GR Warehouse']);
    expect(names).toEqual(['GR Warehouse']);
    expect(names).not.toContain('wh-deleted');
  });

  it('falls back to receipt-derived names when warehouseId is absent (old POs)', () => {
    expect(getPurchaseOrderWarehouseNames({}, lookup, ['A', 'B'])).toEqual(['A', 'B']);
  });

  it('returns [] when nothing is known (table renders —)', () => {
    expect(getPurchaseOrderWarehouseNames({}, lookup, [])).toEqual([]);
    expect(getPurchaseOrderWarehouseNames({}, lookup)).toEqual([]);
  });
});
