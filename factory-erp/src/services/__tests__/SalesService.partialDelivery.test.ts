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
  permissions: ['sales:write', 'sales:approve', 'inventory:write', 'accounting:write', 'accounting:post'] as any,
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

const { SalesService, salesOrderReservationId } = await import('../SalesService');

function seedBase() {
  mockStore.data[COLLECTIONS.CUSTOMERS] = {
    'cust-1': { id: 'cust-1', name: 'Test Customer', code: 'CUST-001', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-ar': { id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-rev': { id: 'acc-rev', code: '4100', name: 'Revenue', accountType: 'revenue', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-cogs': { id: 'acc-cogs', code: '5100', name: 'COGS', accountType: 'expense', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', autoPostEnabled: true,
      defaultReceivablesAccountId: 'acc-ar', defaultRevenueAccountId: 'acc-rev',
      defaultCostOfGoodsSoldAccountId: 'acc-cogs', defaultInventoryAccountId: 'acc-inv',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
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

function seedOrder(status = 'approved', reservationQty = 0) {
  mockStore.data[COLLECTIONS.SALES_ORDERS] = {
    'so-1': {
      id: 'so-1', soNumber: 'SO-000001', customerId: 'cust-1', status,
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
      subtotal: 1000, tax: 0, total: 1000, orderedBy: 'user-2', warehouseId: 'wh-1',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'sl-1': {
      id: 'sl-1', productId: 'prod-1', warehouseId: 'wh-1', productName: 'Widget', productCode: 'PC-1',
      quantity: 10, reservedQuantity: reservationQty, availableQuantity: 10 - reservationQty,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  if (reservationQty > 0) {
    const reservationId = salesOrderReservationId('so-1', 'sl-1');
    mockStore.data[COLLECTIONS.INVENTORY_RESERVATIONS] = {
      [reservationId]: {
        id: reservationId, salesOrderId: 'so-1', salesOrderNumber: 'SO-000001',
        productId: 'prod-1', warehouseId: 'wh-1', stockLevelId: 'sl-1',
        originalQuantity: 10, reservedQuantity: reservationQty, consumedQuantity: 10 - reservationQty,
        releasedQuantity: 0, status: 'active', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
  }
}

const delLine = (qty: number) => ({
  productId: 'prod-1', productCode: 'PC-1', productName: 'Widget',
  quantity: qty, unit: 'pcs', unitPrice: 100, totalPrice: qty * 100,
});

describe('partial delivery + backorder + short-close + ship', () => {
  let service: SalesService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new SalesService();
  });

  async function packDelivery(deliveryId: string) {
    const picks = await service.getPickListsByDelivery(deliveryId);
    expect(picks).toHaveLength(1);
    const delivery = await service.deliveries.getById(deliveryId);
    for (const item of delivery!.items) {
      await service.pickLine(picks[0]!.id, item.productId, item.quantity);
    }
    await service.packPickList(picks[0]!.id);
  }

  it('delivers partially then completes, tracking the order status', async () => {
    seedOrder('approved', 10);
    const d1 = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(6)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    });
    await packDelivery(d1.id);
    await service.completeDelivery(d1.id);
    expect((await service.salesOrders.getById('so-1'))!.status).toBe('partially_delivered');
    const reservationId = salesOrderReservationId('so-1', 'sl-1');
    expect(mockStore.data[COLLECTIONS.INVENTORY_RESERVATIONS]![reservationId]).toMatchObject({
      status: 'active', reservedQuantity: 4, consumedQuantity: 6,
    });

    const backorder = await service.getSalesOrderBackorder('so-1');
    expect(backorder[0]).toMatchObject({ orderedQty: 10, deliveredQty: 6, remainingQty: 4 });

    const d2 = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(4)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    });
    await packDelivery(d2.id);
    await service.completeDelivery(d2.id);
    expect((await service.salesOrders.getById('so-1'))!.status).toBe('completed');
    expect(mockStore.data[COLLECTIONS.INVENTORY_RESERVATIONS]![reservationId]).toMatchObject({
      status: 'consumed', reservedQuantity: 0, consumedQuantity: 10,
    });
    expect((await service.getSalesOrderBackorder('so-1'))[0]!.remainingQty).toBe(0);
  });

  it('counts open (pending) deliveries in the over-delivery guard', async () => {
    seedOrder('approved');
    await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(6)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    });
    // The first delivery is still pending (nothing completed yet) but it has
    // already promised 6 of the 10 ordered units.
    await expect(service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(6)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    })).rejects.toThrow(/Over-delivery blocked/);
  });

  it('blocks over-delivery at creation', async () => {
    seedOrder('approved');
    await expect(service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(11)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    })).rejects.toThrow(/Over-delivery blocked/);
  });

  it('rejects deliveries against non-approved or short-closed orders', async () => {
    seedOrder('pending');
    await expect(service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(1)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    })).rejects.toThrow(/approved sales order/);

    seedOrder('approved');
    await service.shortCloseSalesOrder('so-1', 'customer cancelled remainder');
    await expect(service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(1)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    })).rejects.toThrow(/short-closed/);
  });

  it('short-closes with reason and records flags', async () => {
    seedOrder('approved');
    await service.shortCloseSalesOrder('so-1', 'customer cancelled remainder');
    const so = await service.salesOrders.getById('so-1');
    expect(so!.status).toBe('completed');
    expect(so!.shortClosed).toBe(true);
    expect(so!.shortCloseReason).toBe('customer cancelled remainder');
    await expect(service.shortCloseSalesOrder('so-1', 'again')).rejects.toThrow(/short-closed|approved or partially/);
    await expect(service.shortCloseSalesOrder('missing', 'x')).rejects.toThrow(/not found/);
  });

  it('short-close releases the undelivered reservation back to availability', async () => {
    seedOrder('approved', 4);

    await service.shortCloseSalesOrder('so-1', 'customer cancelled remainder');

    const after = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as Record<string, unknown>;
    expect(after.reservedQuantity).toBe(0);
    expect(after.availableQuantity).toBe(10); // quantity 10 − reserved 0 − held 0
    const so = await service.salesOrders.getById('so-1');
    expect(so!.status).toBe('completed');
    expect(so!.shortClosed).toBe(true);
    const reservationId = salesOrderReservationId('so-1', 'sl-1');
    expect(mockStore.data[COLLECTIONS.INVENTORY_RESERVATIONS]![reservationId]).toMatchObject({
      status: 'released', reservedQuantity: 0, releasedQuantity: 4,
    });
  });

  it('short-close rejects inconsistent aggregate ownership without releasing stock', async () => {
    seedOrder('approved', 4);
    const stock = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as Record<string, unknown>;
    stock.reservedQuantity = 1;
    stock.availableQuantity = 9;

    await expect(service.shortCloseSalesOrder('so-1', 'customer cancelled remainder')).rejects.toThrow(
      /reservation mismatch/i,
    );

    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1']).toMatchObject({
      quantity: 10,
      reservedQuantity: 1,
      availableQuantity: 9,
    });
    expect((await service.salesOrders.getById('so-1'))!.status).toBe('approved');
  });

  it('ships before completing and records carrier info', async () => {
    seedOrder('approved');
    const d = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [delLine(10)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    });
    await service.shipDelivery(d.id, { carrier: 'SMSA', trackingNumber: 'TRK-1' });
    const shipped = await service.deliveries.getById(d.id);
    expect(shipped!.status).toBe('shipped');
    expect(shipped!.carrier).toBe('SMSA');
    expect(shipped!.trackingNumber).toBe('TRK-1');
    await expect(service.shipDelivery(d.id)).rejects.toThrow(/pending/);
    await packDelivery(d.id);
    await service.completeDelivery(d.id);
    expect((await service.deliveries.getById(d.id))!.status).toBe('completed');
    expect((await service.salesOrders.getById('so-1'))!.status).toBe('completed');
  });
});
