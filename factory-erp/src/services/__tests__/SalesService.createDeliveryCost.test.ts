/**
 * TASK #1 — audit `createDelivery`'s cost snapshot.
 *
 * `completeDelivery` and `postSalesReturn` already refuse an UNKNOWN unit cost
 * via `requireUsableUnitCost`. `createDelivery` was NOT audited, and it
 * snapshots a cost onto every delivery line:
 *
 *     src/services/SalesService.ts
 *       const product = await this.productsService.getById(sourceLine.productId);
 *       if (!product) throw new Error(`Product not found: ${sourceLine.productId}`);
 *       return {
 *         ...canonicalizeSalesLine(sourceLine, item),
 *         unitCost: numberOrZero(product.costPrice),   // <-- the bypass
 *       };
 *
 * `numberOrZero` collapses an ABSENT / NaN / Infinity / string `costPrice` into
 * `0`, and `0` is indistinguishable from a DECLARED zero once written. That
 * snapshot is then the value `deliveryUnitCost` prefers at costing time
 * (`line.unitCost` wins over the product-master fallback), so the wrong zero is
 * not merely cosmetic — it is what gets booked.
 *
 * The fix keeps the distinction the rest of the sales path already makes:
 * UNKNOWN is refused at creation (consistent with the adjacent
 * `Product not found: <id>` guard), a DECLARED 0 stays valid.
 */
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
  permissions: ['inventory:write', 'inventory:transfer', 'procurement:write', 'procurement:approve', 'production:write', 'sales:write', 'sales:approve'],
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

vi.mock('../AccountingEventHandler', () => ({
  accountingEventHandler: { emit: vi.fn(), resolveEntry: vi.fn() },
}));

const { SalesService } = await import('../SalesService');

/** Minimal approved sales order + product master, mirroring SalesService.test.ts. */
function seedDeliveryOrder() {
  mockStore.data[COLLECTIONS.CUSTOMERS] = {
    'cust-1': { id: 'cust-1', name: 'Test Customer', code: 'CUST-001', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', costPrice: 40, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.SALES_ORDERS] = {
    'so-1': {
      id: 'so-1', soNumber: 'SO-000001', customerId: 'cust-1', status: 'approved', warehouseId: 'wh-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
      subtotal: 1000, tax: 0, total: 1000, orderedBy: 'user-2',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

function productMaster(): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.PRODUCTS]!['prod-1'] as Record<string, unknown>;
}

describe('createDelivery — cost snapshot', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new SalesService();
    seedDeliveryOrder();
  });

  const createOne = () => service.createDelivery({
    salesOrderId: 'so-1',
    customerId: 'cust-1',
    items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 100, totalPrice: 200 }],
    deliveredBy: 'user-1',
    warehouseId: 'wh-1',
  });

  // ── The bypass, as it stands ────────────────────────────────────────────────
  it('REGRESSION: an ABSENT costPrice must not become a `unitCost: 0` snapshot', async () => {
    delete productMaster().costPrice;

    // Current behaviour (RED): the delivery is created and the line looks
    // priced — `unitCost: 0`, indistinguishable from a declared free item.
    await expect(createOne()).rejects.toThrow(/no usable cost price/i);

    // Nothing was committed: the failure is at creation, not half-applied.
    expect(Object.keys(mockStore.data[COLLECTIONS.DELIVERIES] ?? {})).toHaveLength(0);
  });

  it('REGRESSION: a NaN costPrice must not be coerced to zero', async () => {
    productMaster().costPrice = Number.NaN;
    await expect(createOne()).rejects.toThrow(/no usable cost price/i);
    expect(Object.keys(mockStore.data[COLLECTIONS.DELIVERIES] ?? {})).toHaveLength(0);
  });

  it('REGRESSION: an infinite costPrice must not be coerced to zero', async () => {
    productMaster().costPrice = Number.POSITIVE_INFINITY;
    await expect(createOne()).rejects.toThrow(/no usable cost price/i);
    expect(Object.keys(mockStore.data[COLLECTIONS.DELIVERIES] ?? {})).toHaveLength(0);
  });

  it('REGRESSION: a non-numeric costPrice must not be coerced to zero', async () => {
    productMaster().costPrice = '40';
    await expect(createOne()).rejects.toThrow(/no usable cost price/i);
    expect(Object.keys(mockStore.data[COLLECTIONS.DELIVERIES] ?? {})).toHaveLength(0);
  });

  it('REGRESSION: a NEGATIVE costPrice must be refused', async () => {
    productMaster().costPrice = -5;
    await expect(createOne()).rejects.toThrow(/no usable cost price/i);
    expect(Object.keys(mockStore.data[COLLECTIONS.DELIVERIES] ?? {})).toHaveLength(0);
  });

  // ── Behaviour that must be preserved ───────────────────────────────────────
  it('accepts an explicitly DECLARED zero cost — zero is a real value', async () => {
    productMaster().costPrice = 0;
    const delivery = await createOne();
    expect(delivery.status).toBe('pending');
    expect(delivery.items[0]!.unitCost).toBe(0);
    const stored = Object.values(mockStore.data[COLLECTIONS.DELIVERIES]!)[0] as Record<string, any>;
    expect(stored.items[0].unitCost).toBe(0);
  });

  it('snapshots the real master cost unchanged', async () => {
    productMaster().costPrice = 40;
    const delivery = await createOne();
    expect(delivery.items[0]!.unitCost).toBe(40);
  });

  it('still fails fast on a missing product reference (unchanged guard)', async () => {
    delete mockStore.data[COLLECTIONS.PRODUCTS]!['prod-1'];
    await expect(createOne()).rejects.toThrow(/Product not found: prod-1/);
  });

  it('reports the offending product by name so the operator can fix it', async () => {
    delete productMaster().costPrice;
    await expect(createOne()).rejects.toThrow(/"Widget"/);
  });

  /**
   * Why this has to be refused at CREATION and not only at costing.
   *
   * `deliveryUnitCost` PREFERS the line's own `unitCost` snapshot over the
   * product-master fallback. So a fabricated `unitCost: 0` written here is not
   * merely wrong-looking on the document — it permanently outranks the master
   * cost for the whole life of the delivery. An operator who notices the bad
   * document and fixes the product master's cost price would still get COGS 0
   * booked, because the stale snapshot wins. Failing at creation is the only
   * place that lie can be prevented.
   */
  it('cannot persist a snapshot that would later outrank a corrected master cost', async () => {
    delete productMaster().costPrice;
    // Pre-fix this resolved with a delivery carrying `unitCost: 0`; post-fix
    // there is no document at all, so nothing can override the master later.
    await expect(createOne()).rejects.toThrow(/no usable cost price/i);
    expect(Object.keys(mockStore.data[COLLECTIONS.DELIVERIES] ?? {})).toHaveLength(0);

    // The operator's remedy still works: set the master cost and retry.
    productMaster().costPrice = 40;
    const delivery = await createOne();
    expect(delivery.items[0]!.unitCost).toBe(40);
  });
});