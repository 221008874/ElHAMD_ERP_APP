/**
 * Master-data usage guards and the status lifecycle.
 *
 * These are the refusals that keep a master record from being removed or
 * switched off while live documents still point at it:
 *
 *   - a category with products or child categories cannot be deleted;
 *   - a warehouse with stock, zones, open transfers, open purchase orders or
 *     open production orders cannot be deleted;
 *   - `setActive` is the ONE audited path that writes `isActive` (a routine edit
 *     deliberately cannot reactivate a record), it is idempotent, and it refuses
 *     an activation whose references are not usable.
 *
 * Driven through the real services against an in-memory Firestore.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['warehouses:write', 'categories:write', 'products:write'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }
  function matches(docVal: Record<string, unknown>, constraints: { field: string; op: string; value: unknown }[]) {
    for (const c of constraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        if (!(c.value as unknown[]).includes(docVal[c.field])) return false;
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
      if (third === undefined) return { col: second, id: genId() };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const constraints = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (constraints.length > 0) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, constraints));
      return {
        docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } })),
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
        if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    documentId: vi.fn(() => '__name__'),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => d) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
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
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      };
      return cb(txn);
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
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { warehousesService } = await import('../WarehousesService');
const { categoriesService } = await import('../CategoriesService');
const { productsService } = await import('../ProductsService');

const warehouse = (id: string, extra: Record<string, unknown> = {}) => ({
  id, code: id.toUpperCase(), name: `WH-${id}`, isActive: true,
  address: { line1: 'Street', city: 'Cairo', country: 'EG' },
  createdAt: mockTimestamp, updatedAt: mockTimestamp, deletedAt: null,
  ...extra,
});

const category = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: `Category ${id}`, isActive: true,
  createdAt: mockTimestamp, updatedAt: mockTimestamp, deletedAt: null,
  ...extra,
});

const product = (id: string, extra: Record<string, unknown> = {}) => ({
  id, code: id.toUpperCase(), name: `Product ${id}`, categoryId: 'cat-1',
  unit: 'pcs', unitPrice: 1, costPrice: 1, isActive: true,
  createdAt: mockTimestamp, updatedAt: mockTimestamp, deletedAt: null,
  ...extra,
});

const stored = (collection: string, id: string) =>
  mockStore.data[collection]?.[id] as Record<string, unknown> | undefined;

beforeEach(() => {
  mockStore.data = {};
  mockStore.docCounter = 0;
  vi.clearAllMocks();
});

describe('CategoriesService delete guard', () => {
  beforeEach(() => {
    mockStore.data[COLLECTIONS.CATEGORIES] = { 'cat-1': category('cat-1') };
  });

  it('refuses while products reference the category', async () => {
    mockStore.data[COLLECTIONS.PRODUCTS] = { 'prod-1': product('prod-1') };

    await expect(categoriesService.softDeleteWithAudit('cat-1', 'user-1', 'u@test.com'))
      .rejects.toThrow(/مستخدمة في منتجات/);
    expect(stored(COLLECTIONS.CATEGORIES, 'cat-1')!.deletedAt).toBeNull();
  });

  it('refuses while child categories reference it', async () => {
    mockStore.data[COLLECTIONS.CATEGORIES] = {
      'cat-1': category('cat-1'),
      'cat-child': category('cat-child', { parentId: 'cat-1' }),
    };

    await expect(categoriesService.softDeleteWithAudit('cat-1', 'user-1', 'u@test.com'))
      .rejects.toThrow(/تحتوي فئات فرعية/);
  });

  it('soft-deletes an unreferenced category', async () => {
    await categoriesService.softDeleteWithAudit('cat-1', 'user-1', 'u@test.com');

    expect(stored(COLLECTIONS.CATEGORIES, 'cat-1')!.deletedAt).toBeDefined();
    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
    expect(audits.some((a) => (a as Record<string, unknown>).action === 'soft-delete')).toBe(true);
  });
});

describe('WarehousesService delete guard', () => {
  beforeEach(() => {
    mockStore.data[COLLECTIONS.WAREHOUSES] = { 'wh-1': warehouse('wh-1') };
  });

  it('refuses while stock levels exist', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = { 'sl-1': { id: 'sl-1', warehouseId: 'wh-1', productId: 'p', quantity: 1 } };

    await expect(warehousesService.softDeleteWithAudit('wh-1', 'user-1', 'u@test.com'))
      .rejects.toThrow(/أرصدة مخزنية/);
  });

  it('refuses while zones exist', async () => {
    mockStore.data[COLLECTIONS.WAREHOUSE_ZONES] = { 'z-1': { id: 'z-1', warehouseId: 'wh-1', code: 'Z' } };

    await expect(warehousesService.softDeleteWithAudit('wh-1', 'user-1', 'u@test.com'))
      .rejects.toThrow(/مناطق وأماكن تخزين/);
  });

  it('sees an open transfer that is not among the first ten open ones', async () => {
    // Eleven open transfers; only the last one involves this warehouse. The
    // guard used to read the first ten and then filter, so this was missed.
    const transfers: Record<string, Record<string, unknown>> = {};
    for (let i = 0; i < 10; i += 1) {
      transfers[`tr-other-${i}`] = { id: `tr-other-${i}`, status: 'approved', sourceWarehouseId: 'wh-2', destinationWarehouseId: 'wh-3' };
    }
    transfers['tr-mine'] = { id: 'tr-mine', status: 'draft', sourceWarehouseId: 'wh-1', destinationWarehouseId: 'wh-3' };
    mockStore.data[COLLECTIONS.STOCK_TRANSFERS] = transfers;

    await expect(warehousesService.softDeleteWithAudit('wh-1', 'user-1', 'u@test.com'))
      .rejects.toThrow(/تحويلات مخزنية مفتوحة/);
  });

  it('refuses while an open purchase order points at the warehouse', async () => {
    mockStore.data[COLLECTIONS.PURCHASE_ORDERS] = {
      'po-1': { id: 'po-1', warehouseId: 'wh-1', status: 'sent' },
    };

    await expect(warehousesService.softDeleteWithAudit('wh-1', 'user-1', 'u@test.com'))
      .rejects.toThrow(/أوامر شراء مفتوحة/);
  });

  it('refuses while an open production order points at the warehouse', async () => {
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'prd-1': { id: 'prd-1', warehouseId: 'wh-1', status: 'processing' },
    };

    await expect(warehousesService.softDeleteWithAudit('wh-1', 'user-1', 'u@test.com'))
      .rejects.toThrow(/أوامر إنتاج مفتوحة/);
  });

  it('ignores terminal orders and deletes an unreferenced warehouse', async () => {
    mockStore.data[COLLECTIONS.PURCHASE_ORDERS] = { 'po-1': { id: 'po-1', warehouseId: 'wh-1', status: 'completed' } };
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = { 'prd-1': { id: 'prd-1', warehouseId: 'wh-1', status: 'completed' } };
    mockStore.data[COLLECTIONS.STOCK_TRANSFERS] = { 'tr-1': { id: 'tr-1', status: 'completed', sourceWarehouseId: 'wh-1', destinationWarehouseId: 'wh-2' } };

    await warehousesService.softDeleteWithAudit('wh-1', 'user-1', 'u@test.com');

    expect(stored(COLLECTIONS.WAREHOUSES, 'wh-1')!.deletedAt).toBeDefined();
  });
});

describe('MasterDataService.setActive', () => {
  it('writes the status once and audits it', async () => {
    mockStore.data[COLLECTIONS.WAREHOUSES] = { 'wh-1': warehouse('wh-1') };

    await warehousesService.setActive('wh-1', false, 'user-1', 'u@test.com');

    expect(stored(COLLECTIONS.WAREHOUSES, 'wh-1')!.isActive).toBe(false);
    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, unknown>[];
    const entry = audits.find((a) => a.action === 'deactivate');
    expect(entry).toBeDefined();
    expect((entry!.details as Record<string, unknown>).after).toEqual({ isActive: false });
  });

  it('is idempotent: a second call writes no second audit', async () => {
    mockStore.data[COLLECTIONS.WAREHOUSES] = { 'wh-1': warehouse('wh-1') };

    await warehousesService.setActive('wh-1', false, 'user-1', 'u@test.com');
    await warehousesService.setActive('wh-1', false, 'user-1', 'u@test.com');

    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, unknown>[];
    expect(audits.filter((a) => a.action === 'deactivate')).toHaveLength(1);
  });

  it('reactivates a record (which a routine edit deliberately cannot)', async () => {
    mockStore.data[COLLECTIONS.CATEGORIES] = { 'cat-1': category('cat-1', { isActive: false }) };

    await categoriesService.setActive('cat-1', true, 'user-1', 'u@test.com');

    expect(stored(COLLECTIONS.CATEGORIES, 'cat-1')!.isActive).toBe(true);
  });

  it('refuses to reactivate a product whose category is inactive', async () => {
    mockStore.data[COLLECTIONS.CATEGORIES] = { 'cat-1': category('cat-1', { isActive: false }) };
    mockStore.data[COLLECTIONS.PRODUCTS] = { 'prod-1': product('prod-1', { isActive: false }) };

    await expect(productsService.setActive('prod-1', true, 'user-1', 'u@test.com'))
      .rejects.toThrow(/Invalid Category reference/);
    expect(stored(COLLECTIONS.PRODUCTS, 'prod-1')!.isActive).toBe(false);
  });

  it('refuses to reactivate a child category whose parent is inactive', async () => {
    mockStore.data[COLLECTIONS.CATEGORIES] = {
      'cat-1': category('cat-1', { isActive: false }),
      'cat-child': category('cat-child', { isActive: false, parentId: 'cat-1' }),
    };

    await expect(categoriesService.setActive('cat-child', true, 'user-1', 'u@test.com'))
      .rejects.toThrow();
  });
});
