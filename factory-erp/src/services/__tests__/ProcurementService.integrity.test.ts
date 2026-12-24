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
    const colData = mockStore.data[colName];
    if (!colData) return { docs: [], size: 0 };
    let entries = Object.entries(colData);
    if (constraints.length > 0) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, constraints));
    return {
      docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } })),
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
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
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
        commit: async () => { ops.forEach(op => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

// The requester's display label is resolved from the users document outside the
// write; stub it as a deterministic name so the tests can assert that
// `requestedBy` holds a NAME and the uid lives in `requestedByUserId`.
vi.mock('../actorIdentity', () => ({
  resolveActorLabel: vi.fn(async (uid: string) => `Name of ${uid}`),
}));

const { AuthorizationService } = await import('../AuthorizationService');
const { ProcurementService } = await import('../ProcurementService');

function actAs(userId: string) {
  const ctx = { ...mockAuthCtx, userId, userEmail: `${userId}@test.com` };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(ctx);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(ctx);
}

function seedProduct(id: string, name: string, extra: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.PRODUCTS]) mockStore.data[COLLECTIONS.PRODUCTS] = {};
  mockStore.data[COLLECTIONS.PRODUCTS][id] = {
    id, code: id.toUpperCase(), name, unit: 'pcs', baseUnit: 'pcs',
    unitPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...extra,
  };
}

function seedBase() {
  mockStore.data[COLLECTIONS.WAREHOUSES] = {
    'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.SUPPLIERS] = {
    'supplier-1': { id: 'supplier-1', name: 'Supplier', code: 'SUP-1', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  seedProduct('prod-1', 'Widget');
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'AP', accountType: 'liability', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', autoPostEnabled: true,
      defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const start = new Date('2026-01-01');
  const end = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': {
      id: 'fp-1', status: 'open',
      startDate: { toDate: () => start, valueOf: () => start.getTime() },
      endDate: { toDate: () => end, valueOf: () => end.getTime() },
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

function put(collection: string, id: string, data: Record<string, unknown>) {
  if (!mockStore.data[collection]) mockStore.data[collection] = {};
  mockStore.data[collection][id] = { id, createdAt: mockTimestamp, updatedAt: mockTimestamp, ...data };
}

function get(collection: string, id: string) {
  return mockStore.data[collection]?.[id] as Record<string, unknown> | undefined;
}

function count(collection: string) {
  return Object.keys(mockStore.data[collection] ?? {}).length;
}

function journalCount(sourceDocumentType: string) {
  return Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}).filter(
    (j) => (j as Record<string, unknown>).sourceDocumentType === sourceDocumentType,
  ).length;
}

const poLine = (overrides: Record<string, unknown> = {}) => ({
  productId: 'prod-1', productCode: 'PROD-1', productName: 'Widget',
  quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50,
  ...overrides,
});

async function createSentPo(service: any, items: unknown[] = [poLine()]) {
  const po = await service.createPurchaseOrder({
    supplierId: 'supplier-1',
    items,
    subtotal: 50, tax: 0, total: 50,
  });
  actAs('user-2');
  await service.approvePurchaseOrder(po.id);
  await service.sendPurchaseOrder(po.id);
  actAs('user-1');
  return po;
}

async function setupPostedGr(service: any, quantity = 10) {
  const po = await createSentPo(service, [poLine({ quantity })]);
  const gr = await service.createGoodsReceipt({
    purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
    items: [poLine({ quantity })],
  });
  await service.postGoodsReceipt(gr.id);
  return { po, gr };
}

function seedStockLevel(overrides: Record<string, unknown> = {}) {
  put(COLLECTIONS.STOCK_LEVELS, 'prod-1_wh-1', {
    productId: 'prod-1', warehouseId: 'wh-1', productName: 'Widget', productCode: 'PROD-1',
    quantity: 10, reservedQuantity: 0, availableQuantity: 10,
    quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
    ...overrides,
  });
}

function seedStockLot(overrides: Record<string, unknown> = {}) {
  put(COLLECTIONS.STOCK_LOTS, 'lot-1', {
    lotNumber: 'LOT-1', productId: 'prod-1', warehouseId: 'wh-1', productName: 'Widget',
    quantity: 10, reservedQuantity: 0, availableQuantity: 10, quarantinedQuantity: 0,
    status: 'active', qualityStatus: 'pending',
    expiryDate: { toDate: () => new Date('2027-01-01'), valueOf: () => new Date('2027-01-01').getTime() },
    ...overrides,
  });
}

describe('ProcurementService integrity (requestedBy, availability, line validation, receipt prices)', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(mockAuthCtx);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(mockAuthCtx);
    seedBase();
    service = new ProcurementService();
  });

  describe('requisition requester is the authenticated actor', () => {
    it('stamps the actor display name and keeps the uid for ownership checks', async () => {
      actAs('user-7');
      const req = await service.createRequisition({
        requestedBy: 'user-9',
        department: 'Engineering',
        items: [poLine()],
      } as any);

      const stored = get(COLLECTIONS.PURCHASE_REQUISITIONS, req.id);
      // `requestedBy` is rendered verbatim in the requisition list, so it must
      // be a human name — the live regression wrote the raw uid here and the
      // column read "CRfdtRcyikTOpC9hYPjT37qjejj1".
      expect(stored!.requestedBy).toBe('Name of user-7');
      expect(stored!.requestedBy).not.toBe('user-7');
      expect(stored!.requestedByUserId).toBe('user-7');
      expect(stored!.createdBy).toBe('user-7');
      expect(req.requestedBy).toBe('Name of user-7');
    });

    it('stamps the requester identity even when the caller payload omits it', async () => {
      const req = await service.createRequisition({ department: 'Engineering', items: [poLine()] });
      const stored = get(COLLECTIONS.PURCHASE_REQUISITIONS, req.id);
      expect(stored!.requestedBy).toBe('Name of user-1');
      expect(stored!.requestedByUserId).toBe('user-1');
    });

    it('refuses self-approval even when the caller forged requestedBy', async () => {
      const req = await service.createRequisition({
        requestedBy: 'someone-else',
        department: 'Engineering',
        items: [poLine()],
      } as any);
      await service.submitRequisition(req.id);

      await expect(service.approveRequisition(req.id)).rejects.toThrow('Cannot approve your own requisition');
      await expect(service.rejectRequisition(req.id, 'no')).rejects.toThrow('Cannot reject your own requisition');
    });

    it('refuses self-approval through createdBy when the stored requester was tampered in', async () => {
      put(COLLECTIONS.PURCHASE_REQUISITIONS, 'req-legacy', {
        prNumber: 'PR-000009', department: 'Engineering', status: 'submitted',
        items: [poLine()], requestedBy: 'Someone Else', requestedByUserId: 'user-2', createdBy: 'user-1',
      });

      await expect(service.approveRequisition('req-legacy')).rejects.toThrow('Cannot approve your own requisition');
      await expect(service.rejectRequisition('req-legacy', 'no')).rejects.toThrow('Cannot reject your own requisition');
    });

    it('refuses self-approval for documents written before requestedByUserId existed', async () => {
      // Pre-migration documents kept the raw uid IN `requestedBy`; the guard must
      // still hold for them via createdBy rather than silently opening up.
      put(COLLECTIONS.PURCHASE_REQUISITIONS, 'req-pre-uid-field', {
        prNumber: 'PR-000010', department: 'Engineering', status: 'submitted',
        items: [poLine()], requestedBy: 'user-1', createdBy: 'user-1',
      });

      await expect(service.approveRequisition('req-pre-uid-field')).rejects.toThrow('Cannot approve your own requisition');
    });

    it('allows another actor to approve and records them as approver', async () => {
      actAs('user-2');
      const req = await service.createRequisition({ department: 'Engineering', items: [poLine()] });
      actAs('user-1');
      await service.submitRequisition(req.id);
      await service.approveRequisition(req.id);

      const stored = get(COLLECTIONS.PURCHASE_REQUISITIONS, req.id);
      expect(stored!.status).toBe('approved');
      expect(stored!.approvedBy).toBe('user-1');
      expect(stored!.requestedBy).toBe('Name of user-2');
      expect(stored!.requestedByUserId).toBe('user-2');
    });
  });

  describe('purchase returns respect the availability invariant', () => {
    it('rejects a return that would consume reserved stock (non-lot)', async () => {
      const { po, gr } = await setupPostedGr(service, 10);
      seedStockLevel({ quantity: 10, reservedQuantity: 6, availableQuantity: 4 });

      const ret = await service.createPurchaseReturn({
        purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
        items: [poLine({ quantity: 5, totalPrice: 25 })], reason: 'damaged',
      });

      await expect(service.postPurchaseReturn(ret.id)).rejects.toThrow('Insufficient unreserved stock to return');

      const level = get(COLLECTIONS.STOCK_LEVELS, 'prod-1_wh-1')!;
      expect(level.quantity).toBe(10);
      expect(level.availableQuantity).toBe(4);
      expect(get(COLLECTIONS.PURCHASE_RETURNS, ret.id)!.status).toBe('draft');
      expect(journalCount('purchase_return')).toBe(0);
    });

    it('rejects a return that would consume quarantined stock (non-lot)', async () => {
      const { po, gr } = await setupPostedGr(service, 10);
      seedStockLevel({ quantity: 10, quarantinedQuantity: 7, availableQuantity: 3 });

      const ret = await service.createPurchaseReturn({
        purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
        items: [poLine({ quantity: 4, totalPrice: 20 })], reason: 'damaged',
      });

      await expect(service.postPurchaseReturn(ret.id)).rejects.toThrow('Insufficient unreserved stock to return');
      expect(get(COLLECTIONS.STOCK_LEVELS, 'prod-1_wh-1')!.quantity).toBe(10);
    });

    it('posts a return covered by availability and keeps quantity = available + reserved + held', async () => {
      const { po, gr } = await setupPostedGr(service, 10);
      seedStockLevel({ quantity: 10, reservedQuantity: 2, availableQuantity: 8 });

      const ret = await service.createPurchaseReturn({
        purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
        items: [poLine({ quantity: 6, totalPrice: 30 })], reason: 'damaged',
      });
      await service.postPurchaseReturn(ret.id);

      const level = get(COLLECTIONS.STOCK_LEVELS, 'prod-1_wh-1')!;
      expect(level.quantity).toBe(4);
      expect(level.availableQuantity).toBe(2);
      expect(get(COLLECTIONS.PURCHASE_RETURNS, ret.id)!.status).toBe('posted');
    });

    it('rejects a return that would consume reserved lot stock', async () => {
      const { po, gr } = await setupPostedGr(service, 10);
      seedStockLevel({ quantity: 10, reservedQuantity: 0, availableQuantity: 10 });
      seedStockLot({ quantity: 10, reservedQuantity: 7, availableQuantity: 3 });

      const ret = await service.createPurchaseReturn({
        purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
        items: [poLine({ quantity: 5, totalPrice: 25, lotNumber: 'LOT-1' })], reason: 'damaged lot',
      });

      await expect(service.postPurchaseReturn(ret.id)).rejects.toThrow('Lot LOT-1 has insufficient available quantity');
      expect(get(COLLECTIONS.STOCK_LOTS, 'lot-1')!.quantity).toBe(10);
      expect(journalCount('purchase_return')).toBe(0);
    });

    it('posts a lot return within the available lot quantity', async () => {
      const { po, gr } = await setupPostedGr(service, 10);
      seedStockLevel({ quantity: 10, reservedQuantity: 0, availableQuantity: 10 });
      seedStockLot({ quantity: 10, reservedQuantity: 2, availableQuantity: 8 });

      const ret = await service.createPurchaseReturn({
        purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
        items: [poLine({ quantity: 3, totalPrice: 15, lotNumber: 'LOT-1' })], reason: 'damaged lot',
      });
      await service.postPurchaseReturn(ret.id);

      const lot = get(COLLECTIONS.STOCK_LOTS, 'lot-1')!;
      expect(lot.quantity).toBe(7);
      expect(lot.availableQuantity).toBe(5);
      expect(journalCount('purchase_return')).toBe(1);
    });
  });

  describe('requisition and purchase-order line validation', () => {
    it('rejects a requisition with no lines', async () => {
      await expect(service.createRequisition({ department: 'Engineering', items: [] }))
        .rejects.toThrow('Requisition must contain at least one line');
      expect(count(COLLECTIONS.PURCHASE_REQUISITIONS)).toBe(0);
    });

    it('rejects non-positive and non-finite quantities', async () => {
      for (const quantity of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
        await expect(service.createRequisition({
          department: 'Engineering', items: [poLine({ quantity })],
        })).rejects.toThrow('quantity must be a positive finite number');
      }
      expect(count(COLLECTIONS.PURCHASE_REQUISITIONS)).toBe(0);
    });

    it('rejects a line with a blank or unknown product', async () => {
      await expect(service.createPurchaseOrder({
        supplierId: 'supplier-1', items: [poLine({ productId: '   ' })], subtotal: 0, tax: 0, total: 0,
      })).rejects.toThrow('a product is required');
      await expect(service.createPurchaseOrder({
        supplierId: 'supplier-1', items: [poLine({ productId: 'ghost' })], subtotal: 0, tax: 0, total: 0,
      })).rejects.toThrow('product ghost does not exist');
      expect(count(COLLECTIONS.PURCHASE_ORDERS)).toBe(0);
    });

    it('rejects a negative or non-finite unit price', async () => {
      await expect(service.createPurchaseOrder({
        supplierId: 'supplier-1', items: [poLine({ unitPrice: -1, totalPrice: -10 })], subtotal: -10, tax: 0, total: -10,
      })).rejects.toThrow('unit price must be a non-negative finite number');
      expect(count(COLLECTIONS.PURCHASE_ORDERS)).toBe(0);
    });

    it('recomputes line totals server-side on a requisition', async () => {
      const req = await service.createRequisition({
        department: 'Engineering', items: [poLine({ totalPrice: 999999 })],
      });
      const stored = get(COLLECTIONS.PURCHASE_REQUISITIONS, req.id)!;
      expect((stored.items as any[])[0].totalPrice).toBe(50);
    });

    it('rejects a caller-forged purchase order subtotal or total', async () => {
      await expect(service.createPurchaseOrder({
        supplierId: 'supplier-1', items: [poLine()], subtotal: 1, tax: 0, total: 50,
      })).rejects.toThrow('subtotal does not match the line items');
      await expect(service.createPurchaseOrder({
        supplierId: 'supplier-1', items: [poLine()], subtotal: 50, tax: 0, total: 1,
      })).rejects.toThrow('total does not match the line items');
      expect(count(COLLECTIONS.PURCHASE_ORDERS)).toBe(0);
    });

    it('rejects a negative tax', async () => {
      await expect(service.createPurchaseOrder({
        supplierId: 'supplier-1', items: [poLine()], tax: -5,
      })).rejects.toThrow('tax must be a non-negative finite number');
    });

    it('stores server-computed totals when the caller omits them', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1', items: [poLine(), poLine({ quantity: 2, totalPrice: 10 })],
      });
      const stored = get(COLLECTIONS.PURCHASE_ORDERS, po.id)!;
      expect(stored.subtotal).toBe(60);
      expect(stored.tax).toBe(0);
      expect(stored.total).toBe(60);
    });
  });

  describe('goods receipt prices are checked against the purchase order', () => {
    it('rejects a receipt line priced above the purchase order', async () => {
      const po = await createSentPo(service);
      await expect(service.createGoodsReceipt({
        purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
        items: [poLine({ unitPrice: 50, totalPrice: 500 })],
      })).rejects.toThrow('Receipt price mismatch');
      expect(count(COLLECTIONS.GOODS_RECEIPTS)).toBe(0);
    });

    it('rejects a receipt line priced below the purchase order', async () => {
      const po = await createSentPo(service);
      await expect(service.createGoodsReceipt({
        purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
        items: [poLine({ unitPrice: 0.01, totalPrice: 0.1 })],
      })).rejects.toThrow('Receipt price mismatch');
      expect(count(COLLECTIONS.GOODS_RECEIPTS)).toBe(0);
    });

    it('re-checks the price when posting a draft receipt that was tampered with', async () => {
      const po = await createSentPo(service);
      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1', items: [poLine()],
      });
      const stored = get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!;
      stored.items = [poLine({ unitPrice: 50, totalPrice: 500 })];

      await expect(service.postGoodsReceipt(gr.id)).rejects.toThrow('Receipt price mismatch');

      expect(get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!.status).toBe('draft');
      expect(count(COLLECTIONS.STOCK_MOVEMENTS)).toBe(0);
      expect(count(COLLECTIONS.JOURNAL_ENTRIES)).toBe(0);
    });

    it('accepts a receipt converted into another unit at the converted purchase-order price', async () => {
      seedProduct('prod-box', 'Boxed Widget', { uomConversions: [{ fromUnit: 'box', factor: 12 }] });
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [poLine({ productId: 'prod-box', productCode: 'PROD-BOX', productName: 'Boxed Widget', quantity: 120, totalPrice: 600 })],
        subtotal: 600, tax: 0, total: 600,
      });
      actAs('user-2');
      await service.approvePurchaseOrder(po.id);
      await service.sendPurchaseOrder(po.id);
      actAs('user-1');

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
        items: [poLine({ productId: 'prod-box', productCode: 'PROD-BOX', productName: 'Boxed Widget', quantity: 10, unit: 'box', unitPrice: 60, totalPrice: 600 })],
      });
      expect(gr.status).toBe('draft');

      await expect(service.createGoodsReceipt({
        purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
        items: [poLine({ productId: 'prod-box', productCode: 'PROD-BOX', productName: 'Boxed Widget', quantity: 1, unit: 'box', unitPrice: 70, totalPrice: 70 })],
      })).rejects.toThrow('Receipt price mismatch');
    });
  });

  describe('cancelling a draft goods receipt persists the cancellation', () => {
    // The runner reported "still offers cancel after cancelling" because it
    // clicked the confirm dialog's DISMISS button (ConfirmDialog's default
    // cancelLabel is also 'إلغاء', colliding with the row action label). The
    // write itself must be durable: the store has to leave a record no UI can
    // re-offer a cancel for.
    async function draftGr() {
      const po = await createSentPo(service);
      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1', items: [poLine()],
      });
      expect(get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!.status).toBe('draft');
      return gr;
    }

    it('writes status cancelled with the actor and timestamp', async () => {
      const gr = await draftGr();
      actAs('user-1');
      await service.cancelGoodsReceipt(gr.id);

      const stored = get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!;
      expect(stored.status).toBe('cancelled');
      expect(stored.cancelledBy).toBe('user-1');
      expect(stored.cancelledAt).toBeDefined();
    });

    it('leaves no cancelable draft behind after the cancellation', async () => {
      const gr = await draftGr();
      await service.cancelGoodsReceipt(gr.id);

      const cancelable = Object.values(mockStore.data[COLLECTIONS.GOODS_RECEIPTS] ?? {}).filter(
        (d) => (d as Record<string, unknown>).status === 'draft',
      );
      expect(cancelable).toHaveLength(0);
      expect(get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!.status).not.toBe('draft');
    });

    it('refuses to cancel a posted receipt', async () => {
      const { gr } = await setupPostedGr(service);
      await expect(service.cancelGoodsReceipt(gr.id)).rejects.toThrow('Cannot cancel a posted goods receipt');
      expect(get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!.status).toBe('posted');
    });

    it('refuses to cancel twice', async () => {
      const gr = await draftGr();
      await service.cancelGoodsReceipt(gr.id);
      await expect(service.cancelGoodsReceipt(gr.id)).rejects.toThrow('already cancelled');
      expect(get(COLLECTIONS.GOODS_RECEIPTS, gr.id)!.status).toBe('cancelled');
    });
  });
});
