import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  frozenReceipts: null as Record<string, Record<string, unknown>> | null,
  revs: new Map<string, number>(),
  revClock: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['procurement:write', 'procurement:approve', 'inventory:write'] as any,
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
  function key(col: string, id: string) {
    return `${col}::${id}`;
  }
  function revOf(k: string) {
    return mockStore.revs.get(k) ?? 0;
  }
  function bump(k: string) {
    mockStore.revClock++;
    mockStore.revs.set(k, mockStore.revClock);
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
  const runQuery = async (q: unknown) => {
    const qObj = q as Record<string, unknown>;
    const colName = (qObj.col as string) || (qObj.collectionName as string);
    const constraints = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
    const colData = colName === COLLECTIONS.GOODS_RECEIPTS && mockStore.frozenReceipts
      ? mockStore.frozenReceipts
      : mockStore.data[colName];
    if (!colData) return { docs: [], size: 0 };
    let entries = Object.entries(colData);
    if (constraints.length > 0) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, constraints));
    return {
      docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d as Record<string, unknown>; return rest; } })),
      size: entries.length,
    };
  };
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
      if (third === undefined) return { col: second };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(runQuery),
    getCountFromServer: vi.fn(async (q: unknown) => {
      const snap = await runQuery(q);
      return { data: () => ({ count: snap.size }) };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      bump(key(colRef.id, id));
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
        bump(key(ref.col, ref.id));
      }
    }),
    deleteDoc: vi.fn(async (ref: { col: string; id: string }) => {
      delete mockStore.data[ref.col]?.[ref.id];
      bump(key(ref.col, ref.id));
    }),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      bump(key(ref.col, ref.id));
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
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => d) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      for (let attempt = 0; attempt < 6; attempt++) {
        const startRev = mockStore.revClock;
        const readRevs = new Map<string, number>();
        const staged = new Map<string, { kind: 'set' | 'update' | 'delete'; data: Record<string, unknown> }>();
        const readCommitted = (col: string, id: string) => {
          const d = mockStore.data[col]?.[id];
          return d ? { ...d } : undefined;
        };
        const view = (col: string, id: string) => {
          const op = staged.get(key(col, id));
          if (!op) return readCommitted(col, id);
          if (op.kind === 'delete') return undefined;
          if (op.kind === 'set') return { ...op.data };
          return { ...(readCommitted(col, id) ?? {}), ...op.data };
        };
        const txn = {
          get: async (ref: { col: string; id: string }) => {
            const k = key(ref.col, ref.id);
            if (!readRevs.has(k)) readRevs.set(k, revOf(k));
            const d = view(ref.col, ref.id);
            return d ? { id: ref.id, exists: () => true, data: () => ({ ...d }) } : { id: ref.id, exists: () => false, data: () => undefined };
          },
          set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
            staged.set(key(ref.col, ref.id), { kind: 'set', data: { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp } });
          },
          update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
            staged.set(key(ref.col, ref.id), { kind: 'update', data });
          },
          delete: (ref: { col: string; id: string }) => {
            staged.set(key(ref.col, ref.id), { kind: 'delete', data: {} });
          },
        };
        // Real runTransaction resolves with the callback's return value; the
        // operation result must survive the retry loop (createGoodsReceipt now
        // runs as a transaction and returns the created document).
        const result = await cb(txn);
        let conflict = false;
        for (const [k, rev] of readRevs) {
          if (revOf(k) !== rev) { conflict = true; break; }
        }
        if (!conflict) {
          for (const k of staged.keys()) {
            if (!readRevs.has(k) && revOf(k) > startRev) { conflict = true; break; }
          }
        }
        if (conflict) continue;
        for (const [k, op] of staged) {
          const [col, id] = k.split('::');
          if (!mockStore.data[col]) mockStore.data[col] = {};
          if (op.kind === 'delete') {
            delete mockStore.data[col]![id];
          } else if (op.kind === 'set') {
            mockStore.data[col]![id] = { ...op.data, updatedAt: mockTimestamp };
          } else {
            mockStore.data[col]![id] = { ...(mockStore.data[col]![id] ?? {}), ...op.data, updatedAt: mockTimestamp };
          }
          bump(k);
        }
        return result;
      }
      throw new Error('Transaction failed: too many contention retries');
    }),
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
            bump(key(ref.col, ref.id));
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
              bump(key(ref.col, ref.id));
            }
          });
        },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach(op => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { AuthorizationService } = await import('../AuthorizationService');
const { ProcurementService } = await import('../ProcurementService');

function clone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => clone(v)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = clone(v);
  return out as T;
}

function put(collection: string, id: string, data: Record<string, unknown>) {
  if (!mockStore.data[collection]) mockStore.data[collection] = {};
  mockStore.data[collection][id] = { id, createdAt: mockTimestamp, updatedAt: mockTimestamp, ...data };
}

function get(collection: string, id: string) {
  return mockStore.data[collection]?.[id] as Record<string, any> | undefined;
}

function seedBase() {
  mockStore.data[COLLECTIONS.WAREHOUSES] = {
    'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.SUPPLIERS] = {
    'supplier-1': { id: 'supplier-1', name: 'Test Supplier', code: 'SUP-001', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': {
      id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', baseUnit: 'pcs',
      unitPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inventory', accountType: 'asset', level: 3, isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'Accounts Payable', accountType: 'liability', level: 3, isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', currency: 'SAR', autoPostEnabled: true,
      defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const start = new Date('2026-01-01');
  const end = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': {
      id: 'fp-1', periodNumber: 'FP-001', name: 'FY 2026', granularity: 'yearly', status: 'open',
      startDate: { toDate: () => start, valueOf: () => start.getTime() },
      endDate: { toDate: () => end, valueOf: () => end.getTime() },
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

function actAs(userId: string) {
  const ctx = { ...mockAuthCtx, userId, userEmail: `${userId}@test.com` };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(ctx);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(ctx);
}

const poLine = (overrides: Record<string, unknown> = {}) => ({
  productId: 'prod-1', productCode: 'PC-1', productName: 'Widget',
  quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50,
  ...overrides,
});

async function createSentPo(service: any, quantity = 10, tolerance?: number) {
  const po = await service.createPurchaseOrder({
    supplierId: 'supplier-1',
    items: [poLine({ quantity, totalPrice: quantity * 5 })],
    subtotal: quantity * 5, tax: 0, total: quantity * 5,
    ...(tolerance !== undefined ? { overReceiptTolerancePct: tolerance } : {}),
  });
  actAs('user-2');
  await service.approvePurchaseOrder(po.id);
  await service.sendPurchaseOrder(po.id);
  actAs('user-1');
  return po;
}

async function createDraft(service: any, poId: string, quantity: number, extra: Record<string, unknown> = {}) {
  return service.createGoodsReceipt({
    purchaseOrderId: poId, warehouseId: 'wh-1', receivedBy: 'user-1',
    items: [poLine({ quantity, totalPrice: quantity * 5 })],
    ...extra,
  });
}

function freezeReceiptsView() {
  mockStore.frozenReceipts = clone(mockStore.data[COLLECTIONS.GOODS_RECEIPTS] ?? {});
}

function receipts() {
  return Object.entries(mockStore.data[COLLECTIONS.GOODS_RECEIPTS] ?? {}).map(([id, doc]) => ({ id, ...(doc as Record<string, any>) }));
}

function inventoryDebit(sourceDocumentType: string) {
  const entry = (Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[])
    .find((j) => j.sourceDocumentType === sourceDocumentType);
  if (!entry) return 0;
  return (entry.lines as Array<Record<string, number>>)
    .filter((l) => l.accountId === 'acc-inv')
    .reduce((s, l) => s + l.debit - l.credit, 0);
}

function stockQuantity() {
  return (mockStore.data[COLLECTIONS.STOCK_LEVELS]?.['prod-1_wh-1'] as Record<string, number> | undefined)?.quantity ?? 0;
}

describe('cumulative receipt serialization on the purchase order', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.frozenReceipts = null;
    mockStore.revs = new Map();
    mockStore.revClock = 0;
    vi.clearAllMocks();
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(mockAuthCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(mockAuthCtx);
    seedBase();
    service = new ProcurementService();
  });

  it('writes a deterministic cumulative received map when a receipt posts', async () => {
    const po = await createSentPo(service, 10);
    const gr = await createDraft(service, po.id, 6);
    await service.postGoodsReceipt(gr.id);

    const stored = get(COLLECTIONS.PURCHASE_ORDERS, po.id)!;
    expect(stored.receivedByProduct).toEqual({ 'prod-1': 6 });
    expect(Object.keys(stored.receivedByProduct)).toEqual(['prod-1']);
    expect(stored.status).toBe('partially_received');
  });

  it('accumulates sequential receipts and completes the purchase order', async () => {
    const po = await createSentPo(service, 10);
    const first = await createDraft(service, po.id, 6);
    await service.postGoodsReceipt(first.id);
    const second = await createDraft(service, po.id, 4);
    await service.postGoodsReceipt(second.id);

    const stored = get(COLLECTIONS.PURCHASE_ORDERS, po.id)!;
    expect(stored.receivedByProduct).toEqual({ 'prod-1': 10 });
    expect(stored.status).toBe('completed');
    expect(stockQuantity()).toBe(10);
    const backorder = await service.getPurchaseOrderBackorder(po.id);
    expect(backorder[0]).toMatchObject({ orderedQty: 10, receivedQty: 10, remainingQty: 0 });
  });

  it('serializes two concurrent receipts whose preflight view excludes the in-flight receipt', async () => {
    const po = await createSentPo(service, 10);
    const first = await createDraft(service, po.id, 6);
    const second = await createDraft(service, po.id, 6);
    freezeReceiptsView();

    const results = await Promise.allSettled([
      service.postGoodsReceipt(first.id),
      service.postGoodsReceipt(second.id),
    ]);
    mockStore.frozenReceipts = null;

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason)).toMatch(/Over-receipt blocked/);

    const stored = get(COLLECTIONS.PURCHASE_ORDERS, po.id)!;
    expect(stored.receivedByProduct).toEqual({ 'prod-1': 6 });
    expect(stored.status).toBe('partially_received');
    expect(stockQuantity()).toBe(6);
    expect(receipts().filter((r) => r.status === 'posted')).toHaveLength(1);
    expect(receipts().filter((r) => r.status === 'draft')).toHaveLength(1);
    expect(inventoryDebit('purchase_receipt')).toBe(30);
  });

  it('keeps receipt history and movements aligned after a rejected concurrent receipt', async () => {
    const po = await createSentPo(service, 10);
    const first = await createDraft(service, po.id, 6);
    const second = await createDraft(service, po.id, 5);
    freezeReceiptsView();
    const results = await Promise.allSettled([
      service.postGoodsReceipt(first.id),
      service.postGoodsReceipt(second.id),
    ]);
    mockStore.frozenReceipts = null;

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {}) as Record<string, any>[];
    expect(movements).toHaveLength(1);
    expect(movements[0]!.quantity).toBe(results[0]!.status === 'fulfilled' ? 6 : 5);
    const posted = receipts().filter((r) => r.status === 'posted');
    expect(posted).toHaveLength(1);
    expect(get(COLLECTIONS.GOODS_RECEIPTS, posted[0]!.id)!.postedBy).toBe('user-1');
  });

  it('lets both concurrent receipts commit when the cumulative total stays inside tolerance', async () => {
    const po = await createSentPo(service, 10, 20);
    const first = await createDraft(service, po.id, 6);
    const second = await createDraft(service, po.id, 6);
    freezeReceiptsView();
    const results = await Promise.allSettled([
      service.postGoodsReceipt(first.id),
      service.postGoodsReceipt(second.id),
    ]);
    mockStore.frozenReceipts = null;

    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    const stored = get(COLLECTIONS.PURCHASE_ORDERS, po.id)!;
    expect(stored.receivedByProduct).toEqual({ 'prod-1': 12 });
    expect(stockQuantity()).toBe(12);
  });

  it('rebuilds the baseline for a legacy purchase order that has no cumulative map', async () => {
    put(COLLECTIONS.PURCHASE_ORDERS, 'po-legacy', {
      poNumber: 'PO-LEGACY', supplierId: 'supplier-1', status: 'partially_received',
      items: [poLine({ quantity: 10, totalPrice: 50 })], subtotal: 50, tax: 0, total: 50,
      orderedBy: 'user-2', createdBy: 'user-2',
    });
    put(COLLECTIONS.GOODS_RECEIPTS, 'gr-legacy', {
      grNumber: 'GR-000001', purchaseOrderId: 'po-legacy', warehouseId: 'wh-1', receivedBy: 'user-2',
      status: 'posted', items: [poLine({ quantity: 4, totalPrice: 20 })],
    });
    put(COLLECTIONS.GOODS_RECEIPTS, 'gr-legacy-2', {
      grNumber: 'GR-000002', purchaseOrderId: 'po-legacy', warehouseId: 'wh-1', receivedBy: 'user-1',
      status: 'draft', items: [poLine({ quantity: 6, totalPrice: 30 })],
    });

    await service.postGoodsReceipt('gr-legacy-2');

    const stored = get(COLLECTIONS.PURCHASE_ORDERS, 'po-legacy')!;
    expect(stored.receivedByProduct).toEqual({ 'prod-1': 10 });
    expect(stored.status).toBe('completed');
    expect(get(COLLECTIONS.GOODS_RECEIPTS, 'gr-legacy-2')!.status).toBe('posted');
  });

  it('blocks a legacy purchase order whose rebuilt baseline already satisfies the order', async () => {
    put(COLLECTIONS.PURCHASE_ORDERS, 'po-legacy-full', {
      poNumber: 'PO-LEGACY-2', supplierId: 'supplier-1', status: 'partially_received',
      items: [poLine({ quantity: 10, totalPrice: 50 })], subtotal: 50, tax: 0, total: 50,
      orderedBy: 'user-2', createdBy: 'user-2',
    });
    put(COLLECTIONS.GOODS_RECEIPTS, 'gr-legacy-full', {
      grNumber: 'GR-000010', purchaseOrderId: 'po-legacy-full', warehouseId: 'wh-1', receivedBy: 'user-2',
      status: 'posted', items: [poLine({ quantity: 10, totalPrice: 50 })],
    });
    put(COLLECTIONS.GOODS_RECEIPTS, 'gr-legacy-extra', {
      grNumber: 'GR-000011', purchaseOrderId: 'po-legacy-full', warehouseId: 'wh-1', receivedBy: 'user-1',
      status: 'draft', items: [poLine({ quantity: 1, totalPrice: 5 })],
    });

    await expect(service.postGoodsReceipt('gr-legacy-extra')).rejects.toThrow(/Over-receipt blocked/);

    const stored = get(COLLECTIONS.PURCHASE_ORDERS, 'po-legacy-full')!;
    expect(stored.receivedByProduct).toBeUndefined();
    expect(stored.status).toBe('partially_received');
    expect(get(COLLECTIONS.GOODS_RECEIPTS, 'gr-legacy-extra')!.status).toBe('draft');
    expect(stockQuantity()).toBe(0);
  });
});

describe('goods receipt line totals are server-derived', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.frozenReceipts = null;
    mockStore.revs = new Map();
    mockStore.revClock = 0;
    vi.clearAllMocks();
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(mockAuthCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(mockAuthCtx);
    seedBase();
    service = new ProcurementService();
  });

  it('rejects a forged line total at creation', async () => {
    const po = await createSentPo(service, 10);
    await expect(service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
      items: [poLine({ quantity: 10, totalPrice: 999999 })],
    })).rejects.toThrow(/does not match quantity/);
    expect(receipts()).toHaveLength(0);
  });

  it('stores the server-computed total when the caller omits it', async () => {
    const po = await createSentPo(service, 10);
    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 5 } as any],
    });
    expect((gr.items[0] as Record<string, number>).totalPrice).toBe(50);
    expect(get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!.items[0].totalPrice).toBe(50);
  });

  it('recomputes a tampered stored line total before landed allocation and the journal', async () => {
    const po = await createSentPo(service, 10);
    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
      items: [poLine({ quantity: 10 })],
      landedCosts: [{ type: 'freight', amount: 10 }],
    });
    get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!.items = [poLine({ quantity: 10, totalPrice: 999999 })];

    await service.postGoodsReceipt(gr.id);

    expect(inventoryDebit('purchase_receipt')).toBe(60);
    expect(get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!.items[0].totalPrice).toBe(50);
    expect(get(COLLECTIONS.PURCHASE_ORDERS, po.id)!.receivedByProduct).toEqual({ 'prod-1': 10 });
  });

  it('books a later purchase return at the recomputed loaded cost', async () => {
    const po = await createSentPo(service, 10);
    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
      items: [poLine({ quantity: 10 })],
    });
    get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!.items = [poLine({ quantity: 10, totalPrice: 999999 })];
    await service.postGoodsReceipt(gr.id);

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [poLine({ quantity: 2, totalPrice: 10 })], reason: 'damaged',
    });
    await service.postPurchaseReturn(ret.id);

    expect(inventoryDebit('purchase_return')).toBe(-10);
    expect(stockQuantity()).toBe(8);
  });
});
