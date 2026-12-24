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
  permissions: ['procurement:write', 'procurement:approve'] as any,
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
      if (third === undefined) return { col: second };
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
    updateDoc: vi.fn(async () => {}),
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
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { AuthorizationService } = await import('../AuthorizationService');
const { ProcurementService } = await import('../ProcurementService');

function seedSupplier() {
  mockStore.data[COLLECTIONS.SUPPLIERS] = {
    'supplier-1': { id: 'supplier-1', name: 'Test Supplier', code: 'SUP-001', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', baseUnit: 'pcs', unitPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

async function setupSentPO(service: ProcurementService, qty: number, tolerance?: number) {
  const po = await service.createPurchaseOrder({
    supplierId: 'supplier-1',
    items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: qty, unit: 'pcs', unitPrice: 5, totalPrice: qty * 5 }],
    subtotal: qty * 5, tax: 0, total: qty * 5,
    ...(tolerance !== undefined ? { overReceiptTolerancePct: tolerance } : {}),
  });
  const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
  await service.approvePurchaseOrder(po.id);
  await service.sendPurchaseOrder(po.id);
  return po;
}

describe('receipt-vs-remaining + backorder + short-close', () => {
  let service: ProcurementService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    mockStore.data[COLLECTIONS.WAREHOUSES] = {
      'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    seedSupplier();
    service = new ProcurementService();
  });

  it('rejects GR creation exceeding ordered qty with default zero tolerance', async () => {
    const po = await setupSentPO(service, 10);
    await expect(service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 12, unit: 'pcs', unitPrice: 5, totalPrice: 60 }],
    })).rejects.toThrow(/Over-receipt blocked/);
    expect(Object.values(mockStore.data[COLLECTIONS.GOODS_RECEIPTS] ?? {})).toHaveLength(0);
  });

  it('honours per-PO over-receipt tolerance', async () => {
    const po = await setupSentPO(service, 10, 20);
    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 12, unit: 'pcs', unitPrice: 5, totalPrice: 60 }],
    });
    expect(gr.status).toBe('draft');
  });

  it('rejects unknown product on receipt', async () => {
    const po = await setupSentPO(service, 10);
    await expect(service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
      items: [{ productId: 'prod-X', productCode: 'PX', productName: 'Ghost', quantity: 1, unit: 'pcs', unitPrice: 5, totalPrice: 5 }],
    })).rejects.toThrow(/not on purchase order/);
  });

  it('reports backorder remaining after a partial posted GR', async () => {
    // Seed accounting config so postGoodsReceipt can post inline JE
    mockStore.data[COLLECTIONS.ACCOUNTS] = {
      'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'acc-ap': { id: 'acc-ap', code: '2110', name: 'AP', accountType: 'liability', allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
      default: { id: 'default', autoPostEnabled: true, defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const s = new Date('2026-01-01'); const e = new Date('2026-12-31');
    mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
      'fp-1': { id: 'fp-1', status: 'open', startDate: { toDate: () => s, valueOf: () => s.getTime() }, endDate: { toDate: () => e, valueOf: () => e.getTime() }, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const po = await setupSentPO(service, 10);
    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 6, unit: 'pcs', unitPrice: 5, totalPrice: 30 }],
    });
    await service.postGoodsReceipt(gr.id);
    const backorder = await service.getPurchaseOrderBackorder(po.id);
    expect(backorder).toHaveLength(1);
    expect(backorder[0]).toMatchObject({ orderedQty: 10, receivedQty: 6, remainingQty: 4 });
    const poNow = await service.purchaseOrders.getById(po.id);
    expect(poNow!.status).toBe('partially_received');
  });

  it('short-closes a partially received PO and blocks further receipts', async () => {
    const po = await setupSentPO(service, 10);
    await service.shortClosePurchaseOrder(po.id, 'supplier discontinued line');
    const closed = await service.purchaseOrders.getById(po.id);
    expect(closed!.status).toBe('completed');
    expect(closed!.shortClosed).toBe(true);
    expect(closed!.shortCloseReason).toBe('supplier discontinued line');
    await expect(service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 5, totalPrice: 5 }],
    })).rejects.toThrow(/short-closed|sent purchase order/);
  });

  it('requires a reason for short-close', async () => {
    const po = await setupSentPO(service, 10);
    await expect(service.shortClosePurchaseOrder(po.id, '  ')).rejects.toThrow(/reason is required/);
  });
});
