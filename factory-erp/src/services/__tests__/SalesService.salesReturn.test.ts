import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  transactionTail: Promise.resolve(),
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
    runTransaction: vi.fn((_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const execute = async () => {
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
      };
      const result = mockStore.transactionTail.then(execute, execute);
      mockStore.transactionTail = result.then(() => undefined, () => undefined);
      return result;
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
const { qualityService } = await import('../QualityService');
const { customerInvoiceService } = await import('../CustomerInvoiceService');
const { paymentService } = await import('../PaymentService');

function seedBase() {
  mockStore.data[COLLECTIONS.CUSTOMERS] = {
    'cust-1': { id: 'cust-1', name: 'Test Customer', code: 'CUST-001', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-ar': { id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-rev': { id: 'acc-rev', code: '4100', name: 'Revenue', accountType: 'revenue', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-cogs': { id: 'acc-cogs', code: '5100', name: 'COGS', accountType: 'expense', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    // Cash leg for the AR-relief cross-path test. `allowPosting` must be true
    // or PaymentService refuses it as a non-posting account.
    'acc-cash': { id: 'acc-cash', code: '1110', name: 'Cash', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      // A company currency is required: a credit note created against an
      // unconfigured ledger has no correct currency to stamp, so the service
      // refuses rather than inventing one.
      id: 'default', currency: 'SAR', autoPostEnabled: true,
      defaultReceivablesAccountId: 'acc-ar', defaultRevenueAccountId: 'acc-rev',
      defaultCostOfGoodsSoldAccountId: 'acc-cogs', defaultInventoryAccountId: 'acc-inv',
      defaultCashAccountId: 'acc-cash',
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

async function setupControlledDelivery(
  service: SalesService,
  allocations: { lotId?: string; serialNumberIds?: string[] },
) {
  const deliveryQuantity = allocations.lotId ? 10 : (allocations.serialNumberIds?.length ?? 0);
  const delivery = await service.createDelivery({
    salesOrderId: 'so-1', customerId: 'cust-1', items: [retLine(deliveryQuantity)], deliveredBy: 'user-1', warehouseId: 'wh-1',
  });
  const pick = (await service.getPickListsByDelivery(delivery.id))[0]!;
  if (allocations.lotId) {
    await service.pickLine(pick.id, 'prod-1', 10, { lotId: allocations.lotId });
  } else {
    for (const serialNumberId of allocations.serialNumberIds ?? []) {
      await service.pickLine(pick.id, 'prod-1', 1, { serialNumberId });
    }
  }
  await service.packPickList(pick.id);
  await service.completeDelivery(delivery.id);
  return delivery;
}

describe('sales returns', () => {
  let service: SalesService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.transactionTail = Promise.resolve();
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

  it('rejects duplicate return lines whose summed quantity exceeds delivery', async () => {
    const del = await setupCompletedDelivery(service);
    await expect(service.createSalesReturn({
      deliveryId: del.id,
      warehouseId: 'wh-1',
      items: [retLine(6), retLine(6)],
      reason: 'too many',
    })).rejects.toThrow(/incoming 12/);
  });

  it('posts duplicate return lines with one summed stock update and traceable movements', async () => {
    const del = await setupCompletedDelivery(service);
    const ret = await service.createSalesReturn({
      deliveryId: del.id,
      warehouseId: 'wh-1',
      items: [retLine(4), retLine(3)],
      reason: 'duplicate lines',
    });

    expect(ret.items).toHaveLength(2);
    await service.postSalesReturn(ret.id);

    const lvl = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1'] as Record<string, unknown>;
     expect(lvl.quantity).toBe(7);
     expect(lvl.quarantinedQuantity).toBe(7);
     expect(lvl.availableQuantity).toBe(0);

    const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {})
      .filter((movement) => (movement as any).referenceType === 'sales_return')
      .map((movement) => (movement as any).quantity as number)
      .sort((a, b) => a - b);
    expect(movements).toEqual([3, 4]);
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
     expect(lvl.quantity).toBe(4);
     expect(lvl.quarantinedQuantity).toBe(4);
     expect(lvl.availableQuantity).toBe(0);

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

  it('uses the original delivery unit cost for return COGS', async () => {
    const delivery = await setupCompletedDelivery(service);
    expect(delivery.items[0]!.unitCost).toBe(40);
    mockStore.data[COLLECTIONS.PRODUCTS]!['prod-1']!.costPrice = 90;

    const ret = await service.createSalesReturn({
      deliveryId: delivery.id,
      warehouseId: 'wh-1',
      items: [retLine(2)],
      reason: 'cost snapshot test',
    });
    await service.postSalesReturn(ret.id);

    const returnJe = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})
      .find((entry) => (entry as any).sourceDocumentType === 'sales_return') as any;
    expect(returnJe.lines.find((line: any) => line.accountId === 'acc-inv').debit).toBe(80);
    expect(returnJe.lines.find((line: any) => line.accountId === 'acc-cogs').credit).toBe(80);
  });

  it('posts discounted delivery and return totals from net sales value', async () => {
    mockStore.data[COLLECTIONS.SALES_ORDERS] = {
      'so-1': {
        id: 'so-1', soNumber: 'SO-000001', customerId: 'cust-1', status: 'approved',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs',
          unitPrice: 100, totalPrice: 1000, discountAmount: 200,
        }],
        subtotal: 1000, discountTotal: 200, tax: 0, total: 800, orderedBy: 'user-2', warehouseId: 'wh-1',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };

    const delivery = await service.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1', items: [retLine(4)], deliveredBy: 'user-1', warehouseId: 'wh-1',
    });
    expect(delivery.items[0]).toMatchObject({ quantity: 4, totalPrice: 400, discountAmount: 80 });

    const picks = await service.getPickListsByDelivery(delivery.id);
    await service.pickLine(picks[0]!.id, 'prod-1', 4);
    await service.packPickList(picks[0]!.id);
    await service.completeDelivery(delivery.id);

    const deliveryJe = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})
      .find((entry) => (entry as any).sourceDocumentType === 'sales_delivery') as any;
    expect(deliveryJe.lines.find((line: any) => line.accountId === 'acc-ar').debit).toBe(320);
    expect(deliveryJe.lines.find((line: any) => line.accountId === 'acc-rev').credit).toBe(320);
    expect(deliveryJe.lines.find((line: any) => line.accountId === 'acc-cogs').debit).toBe(160);
    expect(deliveryJe.lines.find((line: any) => line.accountId === 'acc-inv').credit).toBe(160);

    const ret = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(2)], reason: 'discounted return',
    });
    expect(ret.items[0]).toMatchObject({ quantity: 2, totalPrice: 200, discountAmount: 40 });
    await service.postSalesReturn(ret.id);

    const returnJe = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})
      .find((entry) => (entry as any).sourceDocumentType === 'sales_return') as any;
    expect(returnJe.lines.find((line: any) => line.accountId === 'acc-rev').debit).toBe(160);
    expect(returnJe.lines.find((line: any) => line.accountId === 'acc-ar').credit).toBe(160);
    expect(returnJe.lines.find((line: any) => line.accountId === 'acc-inv').debit).toBe(80);
    expect(returnJe.lines.find((line: any) => line.accountId === 'acc-cogs').credit).toBe(80);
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

  it('rejects a return warehouse different from the completed delivery', async () => {
    const delivery = await setupCompletedDelivery(service);
    await expect(service.createSalesReturn({
      deliveryId: delivery.id,
      warehouseId: 'wh-2',
      items: [retLine(1)],
      reason: 'wrong warehouse',
    })).rejects.toThrow(/warehouse must match/i);

    const ret = await service.createSalesReturn({
      deliveryId: delivery.id,
      warehouseId: 'wh-1',
      items: [retLine(1)],
      reason: 'warehouse tampering',
    });
    mockStore.data[COLLECTIONS.SALES_RETURNS]![ret.id]!.warehouseId = 'wh-2';
    await expect(service.postSalesReturn(ret.id)).rejects.toThrow(/warehouse must match/i);
  });

  it('restores the original delivered lot allocation on posting', async () => {
    mockStore.data[COLLECTIONS.STOCK_LOTS] = {
      'lot-sale': {
        id: 'lot-sale', lotNumber: 'LOT-SALE', productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 10, reservedQuantity: 0, availableQuantity: 10,
        status: 'active', qualityStatus: 'passed', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const delivery = await setupControlledDelivery(service, { lotId: 'lot-sale' });
    expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-sale']!.quantity).toBe(0);

    const ret = await service.createSalesReturn({
      deliveryId: delivery.id,
      warehouseId: 'wh-1',
      items: [retLine(4)],
      reason: 'lot return',
    });
    await service.postSalesReturn(ret.id);

     expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-sale']).toMatchObject({
       quantity: 4,
       reservedQuantity: 0,
       quarantinedQuantity: 4,
       availableQuantity: 0,
       status: 'quarantine',
       qualityStatus: 'pending',
     });
    const ledger = mockStore.data[COLLECTIONS.DELIVERY_RETURN_LEDGERS]![delivery.id] as any;
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({
      returnId: ret.id,
      status: 'returned',
      items: [{ lotAllocations: [{ lotId: 'lot-sale', quantity: 4 }], serialNumberIds: [] }],
    });
  });

  it('keeps customer returns quarantined until explicit quality release', async () => {
    mockStore.data[COLLECTIONS.STOCK_LOTS] = {
      'lot-sale': {
        id: 'lot-sale', lotNumber: 'LOT-SALE', productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 10, reservedQuantity: 0, availableQuantity: 10,
        status: 'active', qualityStatus: 'passed', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const delivery = await setupControlledDelivery(service, { lotId: 'lot-sale' });
    const ret = await service.createSalesReturn({
      deliveryId: delivery.id,
      warehouseId: 'wh-1',
      items: [retLine(4)],
      reason: 'quality return',
    });
    await service.postSalesReturn(ret.id);

    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1']).toMatchObject({ quantity: 4, quarantinedQuantity: 4, availableQuantity: 0 });
    const inspection = Object.values(mockStore.data[COLLECTIONS.QUALITY_INSPECTIONS] ?? {}).find((candidate) => {
      const value = candidate as Record<string, unknown>;
      return value.referenceType === 'sales_return' && value.referenceId === ret.id;
    }) as Record<string, unknown>;
    expect(inspection).toBeDefined();
    // The auto-created inspection's scheduledDate is stamped with a real
    // `new Date()` while the mock freezes Timestamp.now() at mockTimestamp;
    // pin it so performed >= scheduled holds as it does in production.
    inspection.scheduledDate = mockTimestamp;
    await qualityService.startInspection(inspection!.id as string);
    await qualityService.completeInspection(inspection!.id as string, 'pass', [], 4, 0, 0);
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1']).toMatchObject({ quantity: 4, quarantinedQuantity: 4, availableQuantity: 0 });

    await qualityService.releaseCustomerReturnStock(ret.id, inspection!.id as string);
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1']).toMatchObject({ quantity: 4, quarantinedQuantity: 0, availableQuantity: 4 });
    expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-sale']).toMatchObject({ status: 'active', qualityStatus: 'passed', availableQuantity: 4 });
  });

  it('returns serials to in stock once and prevents duplicate serial ownership', async () => {
    mockStore.data[COLLECTIONS.SERIAL_NUMBERS] = {
      'serial-1': {
        id: 'serial-1', serialNumber: 'SN-1', productId: 'prod-1', warehouseId: 'wh-1',
        status: 'in_stock', qualityStatus: 'passed', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
      'serial-2': {
        id: 'serial-2', serialNumber: 'SN-2', productId: 'prod-1', warehouseId: 'wh-1',
        status: 'in_stock', qualityStatus: 'passed', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const delivery = await setupControlledDelivery(service, { serialNumberIds: ['serial-1', 'serial-2'] });
    const first = await service.createSalesReturn({
      deliveryId: delivery.id,
      warehouseId: 'wh-1',
      items: [retLine(1)],
      reason: 'serial return',
    });
    await service.postSalesReturn(first.id);

     expect(mockStore.data[COLLECTIONS.SERIAL_NUMBERS]!['serial-1']).toMatchObject({
       status: 'in_stock',
       qualityStatus: 'pending',
       warehouseId: 'wh-1',
       currentShipmentId: '',
     });
    expect(mockStore.data[COLLECTIONS.SERIAL_NUMBERS]!['serial-2']!.status).toBe('shipped');
    await expect(service.createSalesReturn({
      deliveryId: delivery.id,
      warehouseId: 'wh-1',
      items: [{ ...retLine(1), serialNumber: 'SN-1' }],
      reason: 'duplicate serial',
    })).rejects.toThrow(/already reserved or returned/i);

    const second = await service.createSalesReturn({
      deliveryId: delivery.id,
      warehouseId: 'wh-1',
      items: [{ ...retLine(1), serialNumber: 'SN-2' }],
      reason: 'second serial return',
    });
    await service.postSalesReturn(second.id);
    expect(mockStore.data[COLLECTIONS.SERIAL_NUMBERS]!['serial-2']!.status).toBe('in_stock');
  });

  it('rejects two sequential draft returns that exceed delivered quantity and releases on cancellation', async () => {
    const delivery = await setupCompletedDelivery(service);
    const first = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(6)], reason: 'first draft',
    });
    await expect(service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(5)], reason: 'second draft',
    })).rejects.toThrow(/already returned 0, reserved 6, incoming 5/i);

    await service.cancelSalesReturn(first.id);
    const replacement = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(10)], reason: 'released ownership',
    });
    expect(replacement.status).toBe('draft');
  });

  it('atomically allows only one of two concurrent draft returns within delivered quantity', async () => {
    const delivery = await setupCompletedDelivery(service);
    const results = await Promise.allSettled([
      service.createSalesReturn({
        deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(6)], reason: 'concurrent first',
      }),
      service.createSalesReturn({
        deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(5)], reason: 'concurrent second',
      }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const rejection = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect(rejection.reason instanceof Error ? rejection.reason.message : String(rejection.reason)).toMatch(/already returned 0, reserved (5|6)/i);
  });

  it('fails closed when posting a legacy draft without return ownership', async () => {
    const delivery = await setupCompletedDelivery(service);
    const ret = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(1)], reason: 'legacy fixture',
    });
    delete mockStore.data[COLLECTIONS.DELIVERY_RETURN_LEDGERS]![delivery.id];

    await expect(service.postSalesReturn(ret.id)).rejects.toThrow(/no delivery return ownership/i);
    expect(mockStore.data[COLLECTIONS.SALES_RETURNS]![ret.id]!.status).toBe('draft');
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1']!.quantity).toBe(0);
  });

  it('applies a return credit to paid amount, preserving balance = total - paidAmount', async () => {
    const delivery = await setupCompletedDelivery(service);
    const invoice = await customerInvoiceService.createInvoice({
      customerId: 'cust-1', invoiceDate: new Date('2026-06-15'), dueDate: new Date('2026-07-15'),
      deliveryId: delivery.id,
      lines: [retLine(10)],
    }, 'user-1', 'user@test.com');
    await customerInvoiceService.postInvoice(invoice.id, 'user-1', 'user@test.com');
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!.paidAmount = 300;
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!.balance = 700;
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!.status = 'partially_paid';

    const ret = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(10)], reason: 'full return',
    });
    await service.postSalesReturn(ret.id);

    // The credit is relief AGAINST the receivable, so it lands on `paidAmount`
    // (the CreditNoteService convention), not as a bare `balance` decrement.
    // Writing only `balance` used to break `balance = total - paidAmount`, and
    // every other AR writer re-derives balance from that identity — so the next
    // payment resurrected the credit. See the follow-up test below.
    const updatedInvoice = mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!;
    expect(updatedInvoice.paidAmount).toBe(1000);
    expect(updatedInvoice.balance).toBe(0);
    expect(updatedInvoice.balance).toBe(
      Math.max(0, (updatedInvoice.total as number) - (updatedInvoice.paidAmount as number)),
    );
    expect(updatedInvoice.status).toBe('paid');
    expect(mockStore.data[COLLECTIONS.SALES_RETURNS]![ret.id]!.status).toBe('posted');
  });

  it('keeps a return credit that no invoice can absorb as unappliedCredit', async () => {
    const delivery = await setupCompletedDelivery(service);
    const invoice = await customerInvoiceService.createInvoice({
      customerId: 'cust-1', invoiceDate: new Date('2026-06-15'), dueDate: new Date('2026-07-15'),
      deliveryId: delivery.id,
      lines: [retLine(10)],
    }, 'user-1', 'user@test.com');
    await customerInvoiceService.postInvoice(invoice.id, 'user-1', 'user@test.com');
    // Already settled: there is no outstanding receivable to relieve.
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!.paidAmount = 1000;
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!.balance = 0;
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!.status = 'paid';

    const ret = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(3)], reason: 'return after payment',
    });
    const result = await service.postSalesReturn(ret.id);

    // The ledger credits AR with the 300 return credit, so the subledger must
    // not silently drop it: it is persisted for a refund / credit note.
    expect(result.unappliedCredit).toBe(300);
    expect(mockStore.data[COLLECTIONS.SALES_RETURNS]![ret.id]!.unappliedCredit).toBe(300);
    expect(mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!.paidAmount).toBe(1000);
    expect(mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!.balance).toBe(0);
    expect(mockStore.data[COLLECTIONS.SALES_RETURNS]![ret.id]!.status).toBe('posted');
  });

  it('does not resurrect a settled return credit when a payment is posted afterwards', async () => {
    const delivery = await setupCompletedDelivery(service);
    const invoice = await customerInvoiceService.createInvoice({
      customerId: 'cust-1', invoiceDate: new Date('2026-06-15'), dueDate: new Date('2026-07-15'),
      deliveryId: delivery.id,
      lines: [retLine(10)],
    }, 'user-1', 'user@test.com');
    await customerInvoiceService.postInvoice(invoice.id, 'user-1', 'user@test.com');

    // 10 units @ 100 = 1000. Return 3 units => a 300 credit against the AR.
    const ret = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(3)], reason: 'partial return',
    });
    await service.postSalesReturn(ret.id);

    const afterReturn = mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!;
    expect(afterReturn.paidAmount).toBe(300);
    expect(afterReturn.balance).toBe(700);
    expect(afterReturn.status).toBe('partially_paid');

    // The customer settles exactly what is left outstanding. The mock's
    // `Timestamp.fromDate` is identity, so a Timestamp-like is passed to give
    // `postPayment` the `.toDate()` the real SDK type provides.
    const paymentDate = new Date('2026-06-20T00:00:00Z');
    const tsLike = {
      toDate: () => paymentDate,
      valueOf: () => paymentDate.valueOf(),
    } as unknown as Date;
    const payment = await paymentService.createPayment({
      direction: 'receivable',
      counterpartyId: 'cust-1',
      paymentDate: tsLike,
      amount: afterReturn.balance as number,
      paymentMethod: 'cash',
      accountId: 'acc-cash',
      currency: 'SAR',
      reference: 'SETTLE-AFTER-RETURN',
      allocations: [{ invoiceId: invoice.id, amountAllocated: afterReturn.balance as number }],
    }, 'user-1', 'user@test.com');
    await paymentService.postPayment(payment.id);

    // Before the fix this came back as balance 300 / partially_paid, because the
    // return credit had only ever been written to `balance` while postPayment
    // re-derives balance from `total - paidAmount` — so the next payment
    // resurrected 300 of credit that had already been granted.
    const afterPayment = mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![invoice.id]!;
    expect(afterPayment.paidAmount).toBe(1000);
    expect(afterPayment.balance).toBe(0);
    expect(afterPayment.status).toBe('paid');
  });

  // ── P0-05 on the return path ────────────────────────────────────────────────
  // A zero cost on a RETURN is worse than on a delivery: it would credit
  // inventory that was never relieved in the first place, manufacturing stock.
  it('refuses to post a return whose product has an unknown cost', async () => {
    const delivery = await setupCompletedDelivery(service);
    delete (mockStore.data[COLLECTIONS.PRODUCTS]!['prod-1'] as Record<string, unknown>).costPrice;
    const ret = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(2)], reason: 'unknown cost',
    });
    await expect(service.postSalesReturn(ret.id)).rejects.toThrow(/no usable cost price|was not found/i);
    // Fails closed: the return stays a draft and no stock came back in.
    expect(mockStore.data[COLLECTIONS.SALES_RETURNS]![ret.id]!.status).toBe('draft');
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-1']!.quantity).toBe(0);
  });

  it('accepts a return of an explicitly zero-cost product (a declared zero, not unknown)', async () => {
    const delivery = await setupCompletedDelivery(service);
    (mockStore.data[COLLECTIONS.PRODUCTS]!['prod-1'] as Record<string, unknown>).costPrice = 0;
    const ret = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(2)], reason: 'declared free item',
    });
    await service.postSalesReturn(ret.id);
    expect(mockStore.data[COLLECTIONS.SALES_RETURNS]![ret.id]!.status).toBe('posted');
  });

  // The deployed `journal_entries` create rule admits a posted entry only when
  // `validPostedJournalEntryFields()` holds:
  //   keys().hasAll(['periodId','postedBy','postedAt'])
  //   && postedBy == request.auth.uid && postedAt is timestamp
  // The return's journal is written inline (not via JournalService.postEntry),
  // so it has to carry them itself or the whole postSalesReturn transaction is
  // rejected atomically and the return stays at draft.
  it('stamps postedBy/postedAt on the inline sales_return entry so the journal create rule admits it', async () => {
    const delivery = await setupCompletedDelivery(service);
    const ret = await service.createSalesReturn({
      deliveryId: delivery.id, warehouseId: 'wh-1', items: [retLine(4)], reason: '4 units defective',
    });

    await service.postSalesReturn(ret.id);

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, unknown>[];
    const retJe = jes.find((j) => j.sourceDocumentType === 'sales_return') as Record<string, unknown>;
    expect(retJe).toBeDefined();
    expect(retJe.status).toBe('posted');
    expect(retJe.periodId).toBe('fp-1');
    expect(retJe.postedBy).toBe(mockAuthCtx.userId);
    expect(retJe.postedAt).toBeDefined();
    const postedAtMillis = retJe.postedAt instanceof Date
      ? (retJe.postedAt as Date).getTime()
      : (retJe.postedAt as { toDate: () => Date }).toDate().getTime();
    expect(Number.isFinite(postedAtMillis)).toBe(true);
    for (const required of ['periodId', 'postedBy', 'postedAt']) {
      expect(Object.keys(retJe)).toContain(required);
    }
  });
});
