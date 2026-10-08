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
  permissions: ['procurement:write', 'procurement:approve', 'sales:write', 'sales:approve', 'inventory:write', 'accounting:write', 'accounting:post', 'quality:write'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
  function matches(v: Record<string, unknown>, cs: { field: string; op: string; value: unknown }[]) {
    for (const c of cs) {
      if (c.op === '==') { if (v[c.field] !== c.value) return false; }
      else if (c.op === 'in') { if (!(c.value as unknown[]).includes(v[c.field])) return false; }
    }
    return true;
  }
  return {
    collection: (_db: unknown, name: string) => { if (!mockStore.data[name]) mockStore.data[name] = {}; return { id: name, col: name, collectionName: name }; },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: genId() }; }
      if (third === undefined) return { col: second }; return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>; const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName]; if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData); if (cs.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, cs));
      const docs = entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId(); if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async () => {}), deleteDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => { const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined }; return { id: ref.id, exists: () => true, data: () => ({ ...d }) }; },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      }; return cb(txn);
    }),
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = []; return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { AuthorizationService } = await import('../AuthorizationService');
const { ProcurementService } = await import('../ProcurementService');
const { SalesService } = await import('../SalesService');

function seedBase() {
  mockStore.data[COLLECTIONS.WAREHOUSES] = {
    'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.SUPPLIERS] = { 'sup-1': { id: 'sup-1', name: 'Supplier A', code: 'SUP-1', createdAt: mockTimestamp, updatedAt: mockTimestamp } };
  mockStore.data[COLLECTIONS.CUSTOMERS] = { 'cust-1': { id: 'cust-1', name: 'Customer A', code: 'CUST-1', createdAt: mockTimestamp, updatedAt: mockTimestamp } };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', baseUnit: 'pcs', unitPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-ar': { id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-rev': { id: 'acc-rev', code: '4100', name: 'Revenue', accountType: 'revenue', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-cogs': { id: 'acc-cogs', code: '5100', name: 'COGS', accountType: 'expense', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'AP', accountType: 'liability', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', autoPostEnabled: true,
      defaultReceivablesAccountId: 'acc-ar', defaultRevenueAccountId: 'acc-rev',
      defaultCostOfGoodsSoldAccountId: 'acc-cogs', defaultInventoryAccountId: 'acc-inv',
      defaultPayablesAccountId: 'acc-ap', createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const s = new Date('2026-01-01'); const e = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': { id: 'fp-1', status: 'open', startDate: { toDate: () => s, valueOf: () => s.getTime() }, endDate: { toDate: () => e, valueOf: () => e.getTime() }, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', costPrice: 40, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

const line = (qty: number, price = 5) => ({
  productId: 'prod-1', productCode: 'PC-1', productName: 'Widget',
  quantity: qty, unit: 'pcs', unitPrice: price, totalPrice: qty * price,
});

function seedNcr(id: string, extra: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.NCRS]) mockStore.data[COLLECTIONS.NCRS] = {};
  mockStore.data[COLLECTIONS.NCRS]![id] = {
    id, ncrNumber: `NCR-${id}`, title: 't', description: 'd', severity: 'major', source: 'supplier',
    productId: 'prod-1', affectedQuantity: 2, reportedBy: 'u', reportedByName: 'U',
    reportedDate: mockTimestamp, status: 'open', createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...extra,
  };
}

describe('returns ↔ NCR linkage', () => {
  let procurement: ProcurementService;
  let sales: SalesService;
  const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    procurement = new ProcurementService();
    sales = new SalesService();
  });

  async function setupPostedGr() {
    const po = await procurement.createPurchaseOrder({
      supplierId: 'sup-1', items: [line(10)], subtotal: 50, tax: 0, total: 50,
    });
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
    await procurement.approvePurchaseOrder(po.id);
    await procurement.sendPurchaseOrder(po.id);
    const gr = await procurement.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1', items: [line(10)],
    });
    await procurement.postGoodsReceipt(gr.id);
    return { po, gr };
  }

  it('purchase return with NCR auto-sets return_to_supplier disposition on post', async () => {
    const { po, gr } = await setupPostedGr();
    seedNcr('ncr-1', { goodsReceiptId: gr.id });

    const ret = await procurement.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [line(2)], reason: 'defective', ncrId: 'ncr-1',
    });
    expect(ret.ncrNumber).toBe('NCR-ncr-1');

    await procurement.postPurchaseReturn(ret.id);
    const ncr = mockStore.data[COLLECTIONS.NCRS]!['ncr-1'] as Record<string, unknown>;
    expect(ncr.disposition).toBe('return_to_supplier');
    expect(ncr.status).toBe('corrective_action');

    const linked = await procurement.getPurchaseReturnsForNcr('ncr-1');
    expect(linked.map((r) => r.id)).toContain(ret.id);
  });

  it('purchase return rejects mismatched or closed NCR links', async () => {
    const { po, gr } = await setupPostedGr();
    seedNcr('ncr-other-gr', { goodsReceiptId: 'gr-elsewhere' });
    seedNcr('ncr-closed', { goodsReceiptId: gr.id, status: 'closed' });
    await expect(procurement.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [line(1)], reason: 'x', ncrId: 'ncr-other-gr',
    })).rejects.toThrow(/different goods receipt/);
    await expect(procurement.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [line(1)], reason: 'x', ncrId: 'ncr-closed',
    })).rejects.toThrow(/not open/);
    await expect(procurement.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [line(1)], reason: 'x', ncrId: 'ncr-missing',
    })).rejects.toThrow(/Linked NCR not found/);
  });

  it('purchase return preserves a pre-set NCR disposition on post', async () => {
    const { po, gr } = await setupPostedGr();
    seedNcr('ncr-1', { goodsReceiptId: gr.id, disposition: 'scrap', status: 'corrective_action' });
    const ret = await procurement.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [line(1)], reason: 'x', ncrId: 'ncr-1',
    });
    await procurement.postPurchaseReturn(ret.id);
    const ncr = mockStore.data[COLLECTIONS.NCRS]!['ncr-1'] as Record<string, unknown>;
    expect(ncr.disposition).toBe('scrap');
  });

  it('sales return links an open customer NCR without changing its disposition', async () => {
    mockStore.data[COLLECTIONS.SALES_ORDERS] = {
      'so-1': {
        id: 'so-1', soNumber: 'SO-1', customerId: 'cust-1', status: 'approved',
        items: [{ ...line(10, 100) }], subtotal: 1000, tax: 0, total: 1000,
        orderedBy: 'u', warehouseId: 'wh-1', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
      'sl-1': {
        id: 'sl-1', productId: 'prod-1', warehouseId: 'wh-1', productName: 'Widget', productCode: 'PC-1',
        quantity: 10, reservedQuantity: 0, availableQuantity: 10, minimumStockLevel: 0,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const del = await sales.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [{ ...line(10, 100) }], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const picks1 = await sales.getPickListsByDelivery(del.id);
    await sales.pickLine(picks1[0]!.id, 'prod-1', 10);
    await sales.packPickList(picks1[0]!.id);
    await sales.completeDelivery(del.id);
    seedNcr('ncr-c1', { source: 'customer' });

    const ret = await sales.createSalesReturn({
      deliveryId: del.id, warehouseId: 'wh-1', items: [{ ...line(2, 100) }], reason: 'customer complaint', ncrId: 'ncr-c1',
    });
    expect(ret.ncrNumber).toBe('NCR-ncr-c1');
    await sales.postSalesReturn(ret.id);
    const ncr = mockStore.data[COLLECTIONS.NCRS]!['ncr-c1'] as Record<string, unknown>;
    expect(ncr.disposition).toBeUndefined();
    expect(ncr.status).toBe('open');

    const linked = await sales.getSalesReturnsForNcr('ncr-c1');
    expect(linked.map((r) => r.id)).toContain(ret.id);
  });

  it('sales return rejects an NCR for a product not on the return', async () => {
    mockStore.data[COLLECTIONS.SALES_ORDERS] = {
      'so-1': {
        id: 'so-1', soNumber: 'SO-1', customerId: 'cust-1', status: 'approved',
        items: [{ ...line(10, 100) }], subtotal: 1000, tax: 0, total: 1000,
        orderedBy: 'u', warehouseId: 'wh-1', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
      'sl-1': {
        id: 'sl-1', productId: 'prod-1', warehouseId: 'wh-1', productName: 'Widget', productCode: 'PC-1',
        quantity: 10, reservedQuantity: 0, availableQuantity: 10, minimumStockLevel: 0,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const del = await sales.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [{ ...line(10, 100) }], deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const picks2 = await sales.getPickListsByDelivery(del.id);
    await sales.pickLine(picks2[0]!.id, 'prod-1', 10);
    await sales.packPickList(picks2[0]!.id);
    await sales.completeDelivery(del.id);
    seedNcr('ncr-other-prod', { source: 'customer', productId: 'prod-999' });
    await expect(sales.createSalesReturn({
      deliveryId: del.id, warehouseId: 'wh-1', items: [{ ...line(1, 100) }], reason: 'x', ncrId: 'ncr-other-prod',
    })).rejects.toThrow(/not on this return/);
  });
});
