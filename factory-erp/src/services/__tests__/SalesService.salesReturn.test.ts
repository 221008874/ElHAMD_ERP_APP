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

const { SalesService } = await import('../SalesService');

function seedBase() {
  mockStore.data[COLLECTIONS.CUSTOMERS] = {
    'cust-1': { id: 'cust-1', name: 'Test Customer', code: 'CUST-001', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-ar': { id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-rev': { id: 'acc-rev', code: '4100', name: 'Revenue', accountType: 'revenue', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-cogs': { id: 'acc-cogs', code: '5100', name: 'COGS', accountType: 'expense', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', createdAt: mockTimestamp, updatedAt: mockTimestamp },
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
  mockStore.data[COLLECTIONS.SALES_ORDERS] = {
    'so-1': {
      id: 'so-1', soNumber: 'SO-000001', customerId: 'cust-1', status: 'approved',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
      subtotal: 1000, tax: 0, total: 1000, orderedBy: 'user-2', warehouseId: 'wh-1',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'sl-1': {
      id: 'sl-1', productId: 'prod-1', warehouseId: 'wh-1', productName: 'Widget', productCode: 'PC-1',
      quantity: 10, reservedQuantity: 0, availableQuantity: 10, quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

const retLine = (qty: number) => ({
  productId: 'prod-1', productCode: 'PC-1', productName: 'Widget',
  quantity: qty, unit: 'pcs', unitPrice: 100, totalPrice: qty * 100,
});

async function setupCompletedDelivery(service: SalesService) {
  const del = await service.createDelivery({
    salesOrderId: 'so-1', customerId: 'cust-1', items: [retLine(10)], deliveredBy: 'user-1', warehouseId: 'wh-1',
  });
  const picks = await service.getPickListsByDelivery(del.id);
  for (const item of del.items) {
    await service.pickLine(picks[0]!.id, item.productId, item.quantity);
  }
  await service.packPickList(picks[0]!.id);
  await service.completeDelivery(del.id);
  return del;
}

describe('sales returns', () => {
  let service: SalesService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new SalesService();
  });

  it('rejects a return exceeding the delivered quantity', async () => {
    const del = await setupCompletedDelivery(service);
    await expect(service.createSalesReturn({
      deliveryId: del.id, warehouseId: 'wh-1', items: [retLine(11)], reason: 'too many',
    })).rejects.toThrow(/exceeds delivered/);
  });

  it('rejects a return against a pending delivery', async () => {
    const del = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [retLine(10)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    });
    await expect(service.createSalesReturn({
      deliveryId: del.id, warehouseId: 'wh-1', items: [retLine(1)], reason: 'early',
    })).rejects.toThrow(/completed delivery/);
  });

  it('posts a return: stock back in, Dr Revenue/Cr AR + Dr Inv/Cr COGS', async () => {
    const del = await setupCompletedDelivery(service);
    const ret = await service.createSalesReturn({
      deliveryId: del.id, warehouseId: 'wh-1', items: [retLine(4)], reason: '4 units defective',
    });
    expect(ret.status).toBe('draft');
    expect(ret.returnNumber).toMatch(/^SRT-/);

    await service.postSalesReturn(ret.id);
    const posted = await service.salesReturns.getById(ret.id);
    expect(posted!.status).toBe('posted');
    expect(posted!.postedEntryId).toBeDefined();

    const lvl = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as Record<string, unknown>;
    expect(lvl.quantity).toBe(4); // 10 − 10 + 4
    expect(lvl.availableQuantity).toBe(4);

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    const retJe = jes.find((j) => (j as any).sourceDocumentType === 'sales_return');
    expect(retJe).toBeDefined();
    expect((retJe as any).periodId).toBe('fp-1');
    const lines = (retJe as any).lines;
    expect(lines.find((l: any) => l.accountId === 'acc-rev').debit).toBe(400);
    expect(lines.find((l: any) => l.accountId === 'acc-ar').credit).toBe(400);
    expect(lines.find((l: any) => l.accountId === 'acc-inv').debit).toBe(160);
    expect(lines.find((l: any) => l.accountId === 'acc-cogs').credit).toBe(160);

    const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {});
    const retMov = movements.find((m) => (m as any).referenceType === 'sales_return');
    expect(retMov).toBeDefined();
    expect((retMov as any).movementType).toBe('in');
  });

  it('blocks a second return beyond delivered in total', async () => {
    const del = await setupCompletedDelivery(service);
    const first = await service.createSalesReturn({
      deliveryId: del.id, warehouseId: 'wh-1', items: [retLine(4)], reason: 'bad',
    });
    await service.postSalesReturn(first.id);
    await expect(service.createSalesReturn({
      deliveryId: del.id, warehouseId: 'wh-1', items: [retLine(7)], reason: 'more',
    })).rejects.toThrow(/already returned 4/);
  });
});
