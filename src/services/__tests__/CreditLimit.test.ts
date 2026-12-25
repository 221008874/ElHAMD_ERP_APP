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
  permissions: ['sales:write', 'sales:approve', 'inventory:write', 'accounting:write'] as any,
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
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    runTransaction: vi.fn((_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const execute = async () => {
        const txn = {
          get: async (ref: { col: string; id: string }) => { const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined }; return { id: ref.id, exists: () => true, data: () => ({ ...d }) }; },
          set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; },
          update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } },
          delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
        };
        return cb(txn);
      };
      const result = mockStore.transactionTail.then(execute, execute);
      mockStore.transactionTail = result.then(() => undefined, () => undefined);
      return result;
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

// P0-03: `postInvoice` now emits a `CUSTOMER_INVOICE` journal entry for a
// DELIVERY-LESS invoice, so it reads the accounting settings and resolves
// accounts. This suite is about CREDIT LIMITS, not accounting: without these the
// first `postInvoice` call fails on the accounting precondition and the
// credit-limit assertions are never reached.
//
// Only the emission is stubbed — `postInvoice`'s status change, `postedBy`,
// `postedAt` and the `CREDIT_OVERRIDE` audit entry all still run for real, which
// is exactly what these tests assert. The CUSTOMER_INVOICE event itself is proved
// against the real handler in `CustomerInvoiceService.deliveryless.test.ts`.
vi.mock('../AccountingEventHandler', () => ({
  accountingEventHandler: {
    resolveEntry: vi.fn(async () => ({
      lines: [{ accountId: 'acc-ar', accountCode: '1130', accountName: 'AR', debit: 1, credit: 0 }],
      currency: 'SAR',
    })),
    emit: vi.fn(async () => 'je-mocked-1'),
  },
}));

const { SalesService } = await import('../SalesService');
const { customerInvoiceService } = await import('../CustomerInvoiceService');

function seedCustomer(limit?: number) {
  mockStore.data[COLLECTIONS.CUSTOMERS] = {
    'cust-1': {
      id: 'cust-1', name: 'Customer A', code: 'CUST-1',
      ...(limit === undefined ? {} : { creditLimit: limit }),
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

function seedOrder(id: string, status: string, total = 1000) {
  if (!mockStore.data[COLLECTIONS.SALES_ORDERS]) mockStore.data[COLLECTIONS.SALES_ORDERS] = {};
  mockStore.data[COLLECTIONS.SALES_ORDERS]![id] = {
    id, soNumber: `SO-${id}`, customerId: 'cust-1', status,
    items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: total / 10, totalPrice: total }],
    subtotal: total, tax: 0, total, orderedBy: 'u', warehouseId: 'wh-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  if (!mockStore.data[COLLECTIONS.PRODUCTS]) mockStore.data[COLLECTIONS.PRODUCTS] = {};
  mockStore.data[COLLECTIONS.PRODUCTS]!['prod-1'] = {
    id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', costPrice: 40,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  if (!mockStore.data[COLLECTIONS.STOCK_LEVELS]) mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
  mockStore.data[COLLECTIONS.STOCK_LEVELS]![`sl-${id}`] = {
    id: `sl-${id}`, productId: 'prod-1', warehouseId: 'wh-1',
    quantity: 100, reservedQuantity: 0, availableQuantity: 100,
    quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedInvoice(id: string, status: string, balance: number, paid: number, total = 1000) {
  if (!mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]) mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {};
  mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]![id] = {
    id, invoiceNumber: `CIN-${id}`, customerId: 'cust-1', customerName: 'Customer A',
    status, total, paidAmount: paid, balance, currency: 'SAR',
    invoiceDate: mockTimestamp, dueDate: mockTimestamp,
    lines: [], subtotal: total, discountTotal: 0, taxTotal: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function audits(): Record<string, unknown>[] {
  return Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
}

describe('customer credit-limit enforcement', () => {
  let sales: SalesService;
beforeEach(() => {
  mockStore.data = {};
  mockStore.docCounter = 0;
  mockStore.transactionTail = Promise.resolve();
  vi.clearAllMocks();
  // P0-03: `postInvoice` reads this before recognising revenue/AR. Every sibling
  // posting service requires auto-posting to be on, so a system in which an
  // invoice cannot be posted is not a valid fixture for the credit-limit rules.
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', currency: 'SAR', autoPostEnabled: true,
      defaultReceivablesAccountId: 'acc-ar', defaultRevenueAccountId: 'acc-rev',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  sales = new SalesService();
});

  it('confirms below the limit and exactly at the limit', async () => {
    seedCustomer(5000);
    seedOrder('so-1', 'pending', 1000);
    await sales.confirmSalesOrder('so-1');
    expect((await sales.salesOrders.getById('so-1'))!.status).toBe('approved');

    // so-1 (1000 undelivered) still counts: limit 2000, new order 1000 → exactly at limit
    seedCustomer(2000);
    seedOrder('so-2', 'pending', 1000);
    await sales.confirmSalesOrder('so-2');
    expect((await sales.salesOrders.getById('so-2'))!.status).toBe('approved');
  });

  it('blocks over-limit confirmation with exposure numbers', async () => {
    seedCustomer(500);
    seedOrder('so-1', 'pending', 1000);
    await expect(sales.confirmSalesOrder('so-1')).rejects.toThrow(/Credit limit exceeded.*exposure 0 \+ 1000 exceeds limit 500/);
    expect((await sales.salesOrders.getById('so-1'))!.status).toBe('pending');
  });

  it('allows an explicit audited override', async () => {
    seedCustomer(500);
    seedOrder('so-1', 'pending', 1000);
    await sales.confirmSalesOrder('so-1', { creditOverrideReason: 'Key account, CFO approved' });
    expect((await sales.salesOrders.getById('so-1'))!.status).toBe('approved');
    expect(audits().some((a) => a.action === 'CREDIT_OVERRIDE')).toBe(true);
  });

  it('counts open AR but ignores paid invoices and customers without limits', async () => {
    seedCustomer(1000);
    seedInvoice('paid-1', 'paid', 0, 900, 900);
    seedOrder('so-1', 'pending', 1000);
    await sales.confirmSalesOrder('so-1'); // 900 paid invoice does not count
    expect((await sales.salesOrders.getById('so-1'))!.status).toBe('approved');

    seedInvoice('open-1', 'partially_paid', 100, 900, 1000);
    seedOrder('so-2', 'pending', 1000); // 100 AR + 1000 order > 1000 limit
    await expect(sales.confirmSalesOrder('so-2')).rejects.toThrow(/AR open 100/);

    seedCustomer(undefined);
    seedOrder('so-3', 'pending', 99999);
    await sales.confirmSalesOrder('so-3'); // no limit → unlimited
    expect((await sales.salesOrders.getById('so-3'))!.status).toBe('approved');
  });

  it('counts undelivered remainders of open orders, not full totals', async () => {
    seedCustomer(1000);
    // Approved order of 1000 with 6/10 delivered → remainder 600
    seedOrder('so-open', 'approved', 1000);
    if (!mockStore.data[COLLECTIONS.DELIVERIES]) mockStore.data[COLLECTIONS.DELIVERIES] = {};
    mockStore.data[COLLECTIONS.DELIVERIES]!['del-1'] = {
      id: 'del-1', deliveryNumber: 'DLV-1', salesOrderId: 'so-open', customerId: 'cust-1',
      status: 'completed',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 6, unit: 'pcs', unitPrice: 100, totalPrice: 600 }],
      deliveredBy: 'u', warehouseId: 'wh-1', createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
    // 400 remainder + 700 new order = 1100 > 1000 → blocked
    seedOrder('so-new', 'pending', 700);
    await expect(sales.confirmSalesOrder('so-new')).rejects.toThrow(/orders open 400/);
  });

  it('counts the delivered pool once across duplicate product lines', async () => {
    seedCustomer(10000);
    // Same product on two lines: 5 + 5 = 10 units ordered. One delivery of 6
    // completed. The delivered pool must be consumed FIFO across lines
    // (5 from line 1, 1 from line 2) → remainder 4 units = 400, NOT the
    // per-line sum 5 + 5 = 1000 the old double-count produced.
    if (!mockStore.data[COLLECTIONS.SALES_ORDERS]) mockStore.data[COLLECTIONS.SALES_ORDERS] = {};
    mockStore.data[COLLECTIONS.SALES_ORDERS]!['so-dup'] = {
      id: 'so-dup', soNumber: 'SO-DUP', customerId: 'cust-1', status: 'approved',
      items: [
        { productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 },
        { productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 },
      ],
      subtotal: 1000, tax: 0, total: 1000, orderedBy: 'u', warehouseId: 'wh-1',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
    if (!mockStore.data[COLLECTIONS.DELIVERIES]) mockStore.data[COLLECTIONS.DELIVERIES] = {};
    mockStore.data[COLLECTIONS.DELIVERIES]!['del-dup'] = {
      id: 'del-dup', deliveryNumber: 'DLV-DUP', salesOrderId: 'so-dup', customerId: 'cust-1',
      status: 'completed',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 6, unit: 'pcs', unitPrice: 100, totalPrice: 600 }],
      deliveredBy: 'u', warehouseId: 'wh-1', createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
    // ordersOpen 400 + new order 500 = 900 ≤ 10000 → confirms; assert exposure.
    seedOrder('so-check', 'pending', 500);
    await sales.confirmSalesOrder('so-check');
    await expect(customerInvoiceService.getCustomerExposure('cust-1'))
      .resolves.toMatchObject({ limit: 10000, arOpen: 0, ordersOpen: 900, total: 900 });
  });

  it('blocks invoice posting over the limit, with override path', async () => {
    seedCustomer(500);
    seedInvoice('draft-1', 'draft', 600, 0, 600);
    // A delivery-less invoice posts its own journal entry, so the real posting
    // preconditions apply: an open fiscal period covering today and the
    // resolved accounts must exist (the handler's LINES are stubbed, not the
    // period/account checks around them).
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), 0, 1);
    const periodEnd = new Date(now.getFullYear(), 11, 31);
    mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
      'fp-open': {
        id: 'fp-open', status: 'open',
        startDate: { toDate: () => periodStart, valueOf: () => periodStart.getTime() },
        endDate: { toDate: () => periodEnd, valueOf: () => periodEnd.getTime() },
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    mockStore.data[COLLECTIONS.ACCOUNTS] = {
      'acc-ar': {
        id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset',
        isGroup: false, allowPosting: true, isActive: true,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    await expect(customerInvoiceService.postInvoice('draft-1', 'u', 'u@e')).rejects.toThrow(/Credit limit exceeded/);
    expect((await customerInvoiceService.getById('draft-1'))!.status).toBe('draft');

    await customerInvoiceService.postInvoice('draft-1', 'u', 'u@e', { creditOverrideReason: 'Disputed, finance approved' });
    const posted = await customerInvoiceService.getById('draft-1');
    expect(posted!.status).toBe('posted');
    expect(posted!.postedBy).toBe('u');
    expect(posted!.postedAt).toBeDefined();
    expect(audits().some((a) => a.action === 'CREDIT_OVERRIDE')).toBe(true);
  });

  it('cancels a draft customer invoice with reason and audit metadata', async () => {
    seedInvoice('draft-cancel', 'draft', 100, 0, 100);

    await customerInvoiceService.cancelInvoice('draft-cancel', 'u', 'u@e', 'Customer request');

    const invoice = await customerInvoiceService.getById('draft-cancel');
    expect(invoice!.status).toBe('cancelled');
    expect(invoice!.cancelledBy).toBe('u');
    expect(invoice!.cancelledAt).toBeDefined();
    expect(invoice!.cancelReason).toBe('Customer request');
  });

  function deliveryPayload() {
    return {
      salesOrderId: 'so-1',
      customerId: 'cust-1',
      items: [{ productId: 'prod-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
      deliveredBy: 'user-1',
      warehouseId: 'wh-1',
    };
  }

  function deliveryCount(): number {
    return Object.keys(mockStore.data[COLLECTIONS.DELIVERIES] ?? {}).length;
  }

  function pickListCount(): number {
    return Object.keys(mockStore.data[COLLECTIONS.PICK_LISTS] ?? {}).length;
  }

  it('G06 blocks delivery creation over the limit and commits nothing', async () => {
    seedCustomer(500);
    seedOrder('so-1', 'approved', 1000);
    await expect(sales.createDelivery(deliveryPayload())).rejects.toThrow(
      /Credit limit exceeded.*exposure 0 \+ 1000 exceeds limit 500/,
    );
    expect(deliveryCount()).toBe(0);
    expect(pickListCount()).toBe(0);
  });

  it('G06 allows delivery creation within the limit', async () => {
    seedCustomer(5000);
    seedOrder('so-1', 'approved', 1000);
    const delivery = await sales.createDelivery(deliveryPayload());
    expect(delivery.status).toBe('pending');
    expect(delivery.deliveryNumber).toMatch(/^DEL-/);
    expect(deliveryCount()).toBe(1);
    expect(pickListCount()).toBe(1);
  });

  it('G06 allows delivery creation exactly at the limit', async () => {
    seedCustomer(1000);
    seedOrder('so-1', 'approved', 1000);
    const delivery = await sales.createDelivery(deliveryPayload());
    expect(delivery.status).toBe('pending');
    expect(deliveryCount()).toBe(1);
  });

  it('G06 allows over-limit delivery with an audited override', async () => {
    seedCustomer(500);
    seedOrder('so-1', 'approved', 1000);
    const delivery = await sales.createDelivery(deliveryPayload(), { creditOverrideReason: 'Key account, CFO approved' });
    expect(delivery.status).toBe('pending');
    expect(deliveryCount()).toBe(1);
    expect(audits().some((a) => a.action === 'CREDIT_OVERRIDE')).toBe(true);
  });

  it('serializes concurrent customer credit reservations', async () => {
    seedCustomer(1000);
    const results = await Promise.allSettled([
      customerInvoiceService.reserveCustomerCredit('cust-1', 600, { reservationKey: 'sales_order:so-a' }),
      customerInvoiceService.reserveCustomerCredit('cust-1', 600, { reservationKey: 'sales_order:so-b' }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(Error);

    const ledger = mockStore.data[COLLECTIONS.CUSTOMER_CREDIT_RESERVATIONS]!['cust-1'] as Record<string, unknown>;
    expect(ledger.reservedAmount).toBe(600);
    expect(Object.keys(ledger.reservations as Record<string, unknown>)).toHaveLength(1);

    const reservation = (fulfilled[0] as PromiseFulfilledResult<{ reservationKey: string } | null>).value;
    if (!reservation) throw new Error('Expected a credit reservation');
    await customerInvoiceService.releaseCustomerCreditReservation('cust-1', reservation.reservationKey);
    expect(mockStore.data[COLLECTIONS.CUSTOMER_CREDIT_RESERVATIONS]!['cust-1']).toMatchObject({
      reservedAmount: 0,
      reservations: {},
    });
  });
});
