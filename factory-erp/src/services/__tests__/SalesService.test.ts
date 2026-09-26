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
const { accountingEventHandler } = await import('../AccountingEventHandler');

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

function seedPriceListEntry(customerId: string, productId: string, unitPrice: number): void {
  if (!mockStore.data[COLLECTIONS.PRICE_LISTS]) mockStore.data[COLLECTIONS.PRICE_LISTS] = {};
  const from = new Date('2000-01-01');
  const to = new Date('2099-12-31');
  mockStore.data[COLLECTIONS.PRICE_LISTS]!['price-1'] = {
    customerId,
    productId,
    unitPrice,
    currency: 'SAR',
    effectiveFrom: { toDate: () => from, valueOf: () => from.getTime() },
    effectiveTo: { toDate: () => to, valueOf: () => to.getTime() },
    isActive: true,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

function seedFiscalPeriod() {
  if (!mockStore.data[COLLECTIONS.FISCAL_PERIODS]) mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {};
  const s = new Date('2026-01-01');
  const e = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS]['fp-1'] = {
    id: 'fp-1',
    periodNumber: 'FP-001',
    name: 'FY 2026',
    startDate: { toDate: () => s, valueOf: () => s.getTime() },
    endDate: { toDate: () => e, valueOf: () => e.getTime() },
    granularity: 'yearly',
    status: 'open',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

function seedAccountingSettings() {
  if (!mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]) mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
    id: 'default',
    currency: 'SAR',
    autoPostEnabled: true,
    fiscalYearStartMonth: 1,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    defaultReceivablesAccountId: 'acc-ar',
    defaultRevenueAccountId: 'acc-rev',
    defaultCostOfGoodsSoldAccountId: 'acc-cogs',
    defaultInventoryAccountId: 'acc-inv',
  };
}

function seedDeliveryAccounts() {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  const seed = (id: string, code: string, name: string) => {
    mockStore.data[COLLECTIONS.ACCOUNTS]![id] = {
      id,
      code,
      name,
      accountType: 'asset',
      level: 3,
      isGroup: false,
      allowPosting: true,
      isActive: true,
      deletedAt: null,
      createdAt: mockTimestamp,
      updatedAt: mockTimestamp,
    };
  };
  seed('acc-ar', '1130', 'Accounts Receivable');
  seed('acc-rev', '4100', 'Revenue');
}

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

describe('SalesService', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    vi.mocked(accountingEventHandler.emit).mockResolvedValue('entry-1');
    service = new SalesService();
  });

  describe('createQuotation', () => {
    it('should create a quotation in draft status with atomic audit', async () => {
      const qte = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 }],
        subtotal: 500,
        tax: 50,
        total: 550,
      });

      expect(qte.status).toBe('draft');
      expect(qte.quoteNumber).toMatch(/^QTE-/);
      expect(qte.createdBy).toBe('user-1');

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('create');
    });
  });

  describe('quotation approval and editing', () => {
    it('rejects an already expired quotation at creation', async () => {
      await expect(service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2000-01-01'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 100, totalPrice: 100 }],
        subtotal: 100,
        tax: 0,
        total: 100,
      })).rejects.toThrow(/today or later/i);
    });

    it('rejects approval of an expired draft and leaves it unchanged', async () => {
      const quotation = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 100, totalPrice: 100 }],
        subtotal: 100,
        tax: 0,
        total: 100,
      });
      mockStore.data[COLLECTIONS.QUOTATIONS]![quotation.id]!.validUntil = { toDate: () => new Date('2000-01-01') };

      await expect(service.approveQuotation(quotation.id)).rejects.toThrow(/expired/i);
      expect((await service.quotations.getById(quotation.id))!.status).toBe('draft');
    });

    it('approves a draft and blocks edits after approval', async () => {
      const quotation = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 100, totalPrice: 200 }],
        subtotal: 200,
        tax: 0,
        total: 200,
      });

      const updated = await service.updateQuotation(quotation.id, {
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 110, totalPrice: 220 }],
        notes: 'Revised draft',
      });
      expect(updated.status).toBe('draft');
      expect(updated.total).toBe(220);

      await service.approveQuotation(quotation.id);
      const approved = await service.quotations.getById(quotation.id);
      expect(approved!.status).toBe('approved');
      expect(approved!.approvedBy).toBe('user-1');
      expect(approved!.approvedAt).toBe(mockTimestamp);
      expect(getAuditLogs().some((audit) => audit.action === 'QUOTATION_APPROVED')).toBe(true);

      await expect(service.updateQuotation(quotation.id, { notes: 'Late edit' })).rejects.toThrow(/cannot be edited/i);
    });
  });

  describe('quotation price-list safeguards', () => {
    it('accepts a matching active price without an override', async () => {
      seedPriceListEntry('cust-1', 'prod-1', 100);
      const quotation = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 100, totalPrice: 100 }],
        subtotal: 100,
        tax: 0,
        total: 100,
      });
      expect(quotation.items[0]!.priceListUnitPrice).toBe(100);
      expect(quotation.items[0]!.priceListOverrideReason).toBeUndefined();
    });

    it('rejects a mismatched active price without a per-line reason', async () => {
      seedPriceListEntry('cust-1', 'prod-1', 100);
      await expect(service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 90, totalPrice: 90 }],
        subtotal: 90,
        tax: 0,
        total: 90,
      })).rejects.toThrow(/override reason/i);
      expect(Object.keys(mockStore.data[COLLECTIONS.QUOTATIONS] ?? {})).toHaveLength(0);
      expect(getAuditLogs()).toHaveLength(0);
    });

    it('accepts and audits a mismatched active price with a per-line reason', async () => {
      seedPriceListEntry('cust-1', 'prod-1', 100);
      const quotation = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{
          productId: 'prod-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 90, totalPrice: 90,
          priceListOverrideReason: 'Approved strategic discount',
        }],
        subtotal: 90,
        tax: 0,
        total: 90,
      });
      expect(quotation.items[0]!.priceListOverrideReason).toBe('Approved strategic discount');
      expect(quotation.items[0]!.priceListUnitPrice).toBe(100);

      const audit = getAuditLogs().find((entry) => entry.action === 'PRICE_LIST_OVERRIDE');
      expect(audit).toBeTruthy();
      expect(audit!.details).toMatchObject({
        overrides: [{ productId: 'prod-1', quotationUnitPrice: 90, priceListUnitPrice: 100, reason: 'Approved strategic discount' }],
      });
    });
  });

  describe('convertToOrder', () => {
    it('rejects a draft quotation before creating an order', async () => {
      const quotation = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 100, totalPrice: 100 }],
        subtotal: 100,
        tax: 0,
        total: 100,
      });

      await expect(service.convertToOrder(quotation.id, {
        customerId: quotation.customerId,
        items: quotation.items,
        subtotal: quotation.subtotal,
        tax: quotation.tax,
        total: quotation.total,
      })).rejects.toThrow(/approved before conversion/i);
      expect(Object.keys(mockStore.data[COLLECTIONS.SALES_ORDERS] ?? {})).toHaveLength(0);
      expect((await service.quotations.getById(quotation.id))!.status).toBe('draft');
    });

    it('rejects an approved quotation that expired before conversion', async () => {
      const quotation = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 100, totalPrice: 100 }],
        subtotal: 100,
        tax: 0,
        total: 100,
      });
      await service.approveQuotation(quotation.id);
      mockStore.data[COLLECTIONS.QUOTATIONS]![quotation.id]!.validUntil = { toDate: () => new Date('2000-01-01') };

      await expect(service.convertToOrder(quotation.id, {
        customerId: quotation.customerId,
        items: quotation.items,
        subtotal: quotation.subtotal,
        tax: quotation.tax,
        total: quotation.total,
      })).rejects.toThrow(/expired/i);
      expect(Object.keys(mockStore.data[COLLECTIONS.SALES_ORDERS] ?? {})).toHaveLength(0);
    });

    it('should convert a quotation using quote commercial data and link both documents', async () => {
      const qte = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 }],
        subtotal: 500,
        tax: 0,
        total: 500,
        notes: 'Quoted commercial terms',
      });
      await service.approveQuotation(qte.id);

      const order = await service.convertToOrder(qte.id, {
        customerId: 'wrong-customer',
        quotationId: 'wrong-quotation',
        items: [{ productId: 'wrong-product', productName: 'Wrong', quantity: 1, unit: 'pcs', unitPrice: 1, totalPrice: 1 }],
        subtotal: 1,
        tax: 2,
        total: 3,
        notes: 'Wrong terms',
        warehouseId: 'wh-1',
        costCenterId: 'cc-1',
        deliveryDate: new Date('2026-07-25'),
      });

      expect(order.status).toBe('pending');
      expect(order.soNumber).toMatch(/^SO-/);
      expect(order.customerId).toBe('cust-1');
      expect(order.quotationId).toBe(qte.id);
      expect(order.items).toEqual(qte.items);
      expect(order.subtotal).toBe(500);
      expect(order.tax).toBe(0);
      expect(order.total).toBe(500);
      expect(order.notes).toBe('Quoted commercial terms');
      expect(order.warehouseId).toBe('wh-1');
      expect(order.costCenterId).toBe('cc-1');
      expect(order.deliveryDate).toEqual(new Date('2026-07-25'));

      const updatedQuote = await service.quotations.getById(qte.id);
      expect(updatedQuote!.status).toBe('converted');
      expect(updatedQuote!.salesOrderId).toBe(order.id);
      expect(updatedQuote!.salesOrderNumber).toBe(order.soNumber);
      expect(updatedQuote!.convertedBy).toBe('user-1');
      expect(updatedQuote!.convertedAt).toBe(mockTimestamp);

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'create')).toBeTruthy();
    });

    it('should convert an approved quotation', async () => {
      const qte = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 }],
        subtotal: 500,
        tax: 0,
        total: 500,
      });
      await service.approveQuotation(qte.id);

      const order = await service.convertToOrder(qte.id, {
        customerId: qte.customerId,
        items: qte.items,
        subtotal: qte.subtotal,
        tax: qte.tax,
        total: qte.total,
      });

      const updatedQuote = await service.quotations.getById(qte.id);
      expect(order.quotationId).toBe(qte.id);
      expect(updatedQuote!.status).toBe('converted');
    });

    it('should reject converting the same quotation twice (duplicate-order guard)', async () => {
      const qte = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 }],
        subtotal: 500,
        tax: 0,
        total: 500,
      });
      await service.approveQuotation(qte.id);

      await service.convertToOrder(qte.id, {
        customerId: 'cust-1',
        items: qte.items,
        subtotal: qte.subtotal,
        tax: qte.tax,
        total: qte.total,
      });

      await expect(
        service.convertToOrder(qte.id, {
          customerId: 'cust-1',
          items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 }],
          subtotal: 500,
          tax: 0,
          total: 500,
        }),
      ).rejects.toThrow(/already converted/i);

      const orders = Object.values(mockStore.data[COLLECTIONS.SALES_ORDERS] ?? {});
      expect(orders).toHaveLength(1);
    });
  });

  describe('G03 multi-line quotations', () => {
    const line1 = { productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 100, totalPrice: 200, discountRate: 10, taxRate: 15 };
    const line2 = { productId: 'prod-2', productCode: 'P2', productName: 'Gadget', quantity: 1, unit: 'pcs', unitPrice: 50, totalPrice: 50 };

    it('should compute multi-line totals with per-line discount/tax', async () => {
      const qte = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [line1, line2],
        subtotal: 0,
        tax: 0,
        total: 0,
      });

      // line1: gross 200 − discount 20 + tax 27; line2: gross 50, no discount/tax
      expect(qte.subtotal).toBe(250);
      expect(qte.discountTotal).toBe(20);
      expect(qte.tax).toBe(27);
      expect(qte.total).toBe(257);
      expect(qte.items).toHaveLength(2);
      expect(qte.items[0].discountAmount).toBe(20);
      expect(qte.items[0].taxAmount).toBe(27);
      expect(qte.items[1].discountAmount).toBe(0);
      expect(qte.items[1].taxAmount).toBe(0);
    });

    it('should keep pre-G03 single-product lines readable and convertible', async () => {
      // Old docs carry no discount/tax fields at all — they must read as
      // zero discount/tax and convert with identical totals.
      const qte = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 }],
        subtotal: 500,
        tax: 50,
        total: 550,
      });

      expect(qte.discountTotal).toBe(0);
      expect(qte.tax).toBe(0);
      expect(qte.total).toBe(500);
      await service.approveQuotation(qte.id);

      const order = await service.convertToOrder(qte.id, {
        customerId: 'cust-1',
        items: qte.items,
        subtotal: qte.subtotal,
        tax: qte.tax,
        total: qte.total,
      });

      expect(order.items).toHaveLength(1);
      expect(order.items[0].productId).toBe('prod-1');
      expect(order.items[0].quantity).toBe(5);
      expect(order.total).toBe(500);
    });

    it('should map all quote lines to the sales order on convert', async () => {
      const qte = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [line1, line2],
        subtotal: 0,
        tax: 0,
        total: 0,
      });
      await service.approveQuotation(qte.id);

      const order = await service.convertToOrder(qte.id, {
        customerId: 'cust-1',
        quotationId: qte.id,
        items: qte.items,
        subtotal: qte.subtotal,
        discountTotal: qte.discountTotal,
        tax: qte.tax,
        total: qte.total,
      });

      expect(order.items).toHaveLength(2);
      expect(order.items.map((l: { productId: string }) => l.productId)).toEqual(['prod-1', 'prod-2']);
      expect(order.subtotal).toBe(250);
      expect(order.discountTotal).toBe(20);
      expect(order.tax).toBe(27);
      expect(order.total).toBe(257);
      expect(order.quotationId).toBe(qte.id);

      const updatedQuote = await service.quotations.getById(qte.id);
      expect(updatedQuote!.status).toBe('converted');
    });

    it('should ignore stale caller-passed totals on convert', async () => {
      const qte = await service.createQuotation({
        customerId: 'cust-1',
        validUntil: new Date('2099-07-21'),
        items: [line1, line2],
        subtotal: 0,
        tax: 0,
        total: 0,
      });
      await service.approveQuotation(qte.id);

      const order = await service.convertToOrder(qte.id, {
        customerId: 'cust-1',
        items: qte.items,
        subtotal: 1,
        tax: 2,
        total: 3,
      });

      expect(order.subtotal).toBe(250);
      expect(order.tax).toBe(27);
      expect(order.total).toBe(257);
    });
  });

  describe('createDelivery', () => {
    beforeEach(() => {
      seedDeliveryOrder();
    });

    it('should create a delivery in pending status with atomic audit', async () => {
      const delivery = await service.createDelivery({
        salesOrderId: 'so-1',
        customerId: 'cust-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 100, totalPrice: 200 }],
        deliveredBy: 'user-1',
        warehouseId: 'wh-1',
      });

      expect(delivery.status).toBe('pending');
      expect(delivery.deliveryNumber).toMatch(/^DEL-/);
      expect(delivery.warehouseId).toBe('wh-1');
      expect(delivery.items[0]!.unitCost).toBe(40);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('create');
    });

    it('rejects a delivery customer that differs from the sales order customer', async () => {
      await expect(service.createDelivery({
        salesOrderId: 'so-1',
        customerId: 'cust-2',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 100, totalPrice: 200 }],
        deliveredBy: 'user-1',
        warehouseId: 'wh-1',
      })).rejects.toThrow(/customer must match/i);
      expect(mockStore.data[COLLECTIONS.DELIVERIES]).toBeUndefined();
    });

    it('rejects a delivery warehouse that differs from the sales order warehouse', async () => {
      await expect(service.createDelivery({
        salesOrderId: 'so-1',
        customerId: 'cust-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 100, totalPrice: 200 }],
        deliveredBy: 'user-1',
        warehouseId: 'wh-2',
      })).rejects.toThrow(/warehouse must match/i);
      expect(mockStore.data[COLLECTIONS.DELIVERIES]).toBeUndefined();
    });

    it('uses order commercial fields instead of caller line values', async () => {
      const order = mockStore.data[COLLECTIONS.SALES_ORDERS]!['so-1']!;
      order.items = [{
        productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs',
        unitPrice: 100, totalPrice: 1000, discountRate: 10, taxRate: 15,
      }];
      order.tax = 135;

      const delivery = await service.createDelivery({
        salesOrderId: 'so-1',
        customerId: 'cust-1',
        items: [{
          productId: 'prod-1', productCode: 'BAD-CODE', productName: 'Bad Product', quantity: 2,
          unit: 'box', unitPrice: 1, totalPrice: 2, discountRate: 90, discountAmount: 1.5,
          taxRate: 90, taxAmount: 1.5,
        }],
        deliveredBy: 'user-1',
        warehouseId: 'wh-1',
      });

      expect(delivery.items[0]).toMatchObject({
        productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs',
        unitPrice: 100, totalPrice: 200, discountRate: 10, discountAmount: 20,
        taxRate: 15, taxAmount: 27, unitCost: 40,
      });
      expect(delivery.taxTotal).toBe(27);
    });

    it('rejects a blank linked sales order path', async () => {
      await expect(service.createDelivery({
        salesOrderId: '   ',
        customerId: 'cust-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 100, totalPrice: 100 }],
        deliveredBy: 'user-1',
        warehouseId: 'wh-1',
      })).rejects.toThrow(/requires a linked sales order/i);
      expect(mockStore.data[COLLECTIONS.DELIVERIES]).toBeUndefined();
    });
  });

  describe('completeDelivery', () => {
    // New required path: pick + pack before completion.
    async function packDelivery(deliveryId: string) {
      const picks = await service.getPickListsByDelivery(deliveryId);
      expect(picks).toHaveLength(1);
      const delivery = await service.deliveries.getById(deliveryId);
      for (const item of delivery!.items) {
        await service.pickLine(picks[0]!.id, item.productId, item.quantity);
      }
      await service.packPickList(picks[0]!.id);
    }
    beforeEach(() => {
      seedDeliveryOrder();
      mockStore.data[COLLECTIONS.CUSTOMERS] = {
        'cust-1': {
          id: 'cust-1', name: 'Test Customer', code: 'CUST-001',
          status: 'active', createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };
      seedFiscalPeriod();
      seedAccountingSettings();
      seedDeliveryAccounts();
      vi.mocked(accountingEventHandler.resolveEntry).mockResolvedValue({
        lines: [
          { accountId: 'acc-ar', accountCode: '1130', accountName: 'Accounts Receivable', debit: 300, credit: 0, description: 'Delivery test' },
          { accountId: 'acc-rev', accountCode: '4100', accountName: 'Revenue', debit: 0, credit: 300, description: 'Sales Revenue from test' },
        ],
        currency: 'SAR',
      });
    });

    it('should complete a delivery with stock decrement and atomic audit', async () => {
      const stockCol = COLLECTIONS.STOCK_LEVELS;
      mockStore.data[stockCol] = {};
      mockStore.data[stockCol]['sl-prod-1'] = {
        productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, availableQuantity: 10,
        productName: 'Widget', productCode: 'W-001',
      };

      const delivery = await service.createDelivery({
        salesOrderId: 'so-1',
        customerId: 'cust-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        deliveredBy: 'user-1',
        warehouseId: 'wh-1',
      });

      await packDelivery(delivery.id);
      await service.completeDelivery(delivery.id);
      const updated = await service.deliveries.getById(delivery.id);
      expect(updated!.status).toBe('completed');

      const stockData = mockStore.data[stockCol]['sl-prod-1'];
      expect(stockData.quantity).toBe(7);
      expect(stockData.availableQuantity).toBe(7);

      const audits = getAuditLogs();
      const completeAudit = audits.find((a) => a.action === 'COMPLETED');
      expect(completeAudit).toBeTruthy();
    });

    it('consumes the selected lot with aggregate stock during delivery', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
        'sl-prod-1': {
          productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, reservedQuantity: 0, availableQuantity: 10,
          productName: 'Widget', productCode: 'W-001',
        },
      };
      mockStore.data[COLLECTIONS.STOCK_LOTS] = {
        'lot-sale': {
          id: 'lot-sale', lotNumber: 'LOT-SALE', productId: 'prod-1', warehouseId: 'wh-1',
          quantity: 10, reservedQuantity: 0, availableQuantity: 10,
          status: 'active', qualityStatus: 'passed', createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };
      const delivery = await service.createDelivery({
        salesOrderId: 'so-1', customerId: 'cust-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        deliveredBy: 'user-1', warehouseId: 'wh-1',
      });
      const pick = (await service.getPickListsByDelivery(delivery.id))[0]!;
      await service.pickLine(pick.id, 'prod-1', 3, { lotId: 'lot-sale' });
      await service.packPickList(pick.id);
      await service.completeDelivery(delivery.id);

      expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-sale']!.quantity).toBe(7);
      expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-sale']!.availableQuantity).toBe(7);
      expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-prod-1']!.quantity).toBe(7);
    });

    it('consumes a selected serial during delivery', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
        'sl-serial': {
          productId: 'prod-1', warehouseId: 'wh-1', quantity: 1, reservedQuantity: 0, availableQuantity: 1,
          productName: 'Widget', productCode: 'W-001',
        },
      };
      mockStore.data[COLLECTIONS.SERIAL_NUMBERS] = {
        'serial-1': {
          id: 'serial-1', serialNumber: 'SN-1', productId: 'prod-1', warehouseId: 'wh-1',
          status: 'in_stock', qualityStatus: 'passed', createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };
      const delivery = await service.createDelivery({
        salesOrderId: 'so-1', customerId: 'cust-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 1, unit: 'pcs', unitPrice: 100, totalPrice: 100, serialNumber: 'SN-1' }],
        deliveredBy: 'user-1', warehouseId: 'wh-1',
      });
      const pick = (await service.getPickListsByDelivery(delivery.id))[0]!;
      await service.pickLine(pick.id, 'prod-1', 1, { serialNumberId: 'serial-1' });
      await service.packPickList(pick.id);
      await service.completeDelivery(delivery.id);

      expect(mockStore.data[COLLECTIONS.SERIAL_NUMBERS]!['serial-1']!.status).toBe('shipped');
      expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-serial']!.quantity).toBe(0);
    });

    it('rejects an unselected lot during a lot-controlled pick', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
        'sl-prod-1': {
          productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, reservedQuantity: 0, availableQuantity: 10,
          productName: 'Widget', productCode: 'W-001',
        },
      };
      mockStore.data[COLLECTIONS.STOCK_LOTS] = {
        'lot-sale': {
          id: 'lot-sale', lotNumber: 'LOT-SALE', productId: 'prod-1', warehouseId: 'wh-1',
          quantity: 10, reservedQuantity: 0, availableQuantity: 10,
          status: 'active', qualityStatus: 'passed', createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };
      const delivery = await service.createDelivery({
        salesOrderId: 'so-1', customerId: 'cust-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        deliveredBy: 'user-1', warehouseId: 'wh-1',
      });
      const pick = (await service.getPickListsByDelivery(delivery.id))[0]!;
      await expect(service.pickLine(pick.id, 'prod-1', 3)).rejects.toThrow(/lot must be selected/i);
      expect(mockStore.data[COLLECTIONS.PICK_LISTS]![pick.id]!.lines[0]!.pickedQty).toBe(0);
    });

    it('should complete a delivery consuming the order reservation', async () => {
      const stockCol = COLLECTIONS.STOCK_LEVELS;
      mockStore.data[stockCol] = {
        'sl-prod-1': {
          productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, reservedQuantity: 0, availableQuantity: 10,
          productName: 'Widget', productCode: 'W-001',
        },
      };
      const order = await service.salesOrders.create({
        customerId: 'cust-1', status: 'pending', warehouseId: 'wh-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        subtotal: 300, tax: 0, total: 300,
      });
      await service.confirmSalesOrder(order.id);

      const delivery = await service.createDelivery({
        salesOrderId: order.id,
        customerId: 'cust-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        deliveredBy: 'user-1',
        warehouseId: 'wh-1',
      });

      await packDelivery(delivery.id);
      await service.completeDelivery(delivery.id);

      const stockData = mockStore.data[stockCol]['sl-prod-1'];
      expect(stockData.quantity).toBe(7);
      expect(stockData.reservedQuantity).toBe(0);
      expect(stockData.availableQuantity).toBe(7);
      const reservation = Object.values(mockStore.data[COLLECTIONS.INVENTORY_RESERVATIONS] ?? {})[0]!;
      expect(reservation).toMatchObject({ salesOrderId: order.id, status: 'consumed', reservedQuantity: 0, consumedQuantity: 3 });
    });

    it('does not let a legacy delivery consume another order reservation', async () => {
      const stockCol = COLLECTIONS.STOCK_LEVELS;
      mockStore.data[stockCol] = {
        'sl-prod-1': {
          productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, reservedQuantity: 0, availableQuantity: 10,
          productName: 'Widget', productCode: 'W-001',
        },
      };
      mockStore.data[COLLECTIONS.SALES_ORDERS] = {
        'legacy-so': {
          id: 'legacy-so', soNumber: 'SO-LEGACY', customerId: 'cust-1', status: 'approved', warehouseId: 'wh-1',
          items: [{ productId: 'prod-1', productCode: 'W-001', productName: 'Widget', quantity: 8, unit: 'pcs', unitPrice: 100, totalPrice: 800 }],
          subtotal: 800, tax: 0, total: 800, orderedBy: 'user-2',
          createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };
      const ownedOrder = await service.salesOrders.create({
        customerId: 'cust-1', status: 'pending', warehouseId: 'wh-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        subtotal: 300, tax: 0, total: 300,
      });
      await service.confirmSalesOrder(ownedOrder.id);
      const delivery = await service.createDelivery({
        salesOrderId: 'legacy-so', customerId: 'cust-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 8, unit: 'pcs', unitPrice: 100, totalPrice: 800 }],
        deliveredBy: 'user-1', warehouseId: 'wh-1',
      });
      await packDelivery(delivery.id);

      await expect(service.completeDelivery(delivery.id)).rejects.toThrow(/no reservation ownership record/i);

      expect(mockStore.data[stockCol]!['sl-prod-1']).toMatchObject({
        quantity: 10, reservedQuantity: 3, availableQuantity: 7,
      });
      expect((await service.deliveries.getById(delivery.id))!.status).toBe('pending');
      const ownedReservation = Object.values(mockStore.data[COLLECTIONS.INVENTORY_RESERVATIONS] ?? {})
        .find((entry) => entry.salesOrderId === ownedOrder.id)!;
      expect(ownedReservation).toMatchObject({ status: 'active', reservedQuantity: 3, consumedQuantity: 0 });
    });

    it('should post a SALES_DELIVERY journal entry inline on successful completion', async () => {
      const stockCol = COLLECTIONS.STOCK_LEVELS;
      mockStore.data[stockCol] = {};
      mockStore.data[stockCol]['sl-prod-1'] = {
        productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, availableQuantity: 10,
        productName: 'Widget', productCode: 'W-001',
      };

      const delivery = await service.createDelivery({
        salesOrderId: 'so-1',
        customerId: 'cust-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        deliveredBy: 'user-1',
        warehouseId: 'wh-1',
      });

      await packDelivery(delivery.id);
      await service.completeDelivery(delivery.id);

      expect(accountingEventHandler.resolveEntry).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'SALES_DELIVERY', sourceDocumentId: delivery.id }),
      );

      const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {};
      const entries = Object.values(col);
      const salesJe = entries.find((e) => (e as Record<string, unknown>).sourceDocumentType === 'sales_delivery');
      expect(salesJe).toBeTruthy();
      expect((salesJe as Record<string, unknown>).sourceDocumentId).toBe(delivery.id);
      expect((salesJe as Record<string, unknown>).entryNumber).toMatch(/^JE-/);
      expect((salesJe as Record<string, unknown>).periodId).toBe('fp-1');
      expect((salesJe as Record<string, unknown>).status).toBe('posted');
      expect((salesJe as Record<string, unknown>).lines).toHaveLength(2);

      const balances = mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] ?? {};
      expect(Object.keys(balances).length).toBeGreaterThan(0);
    });

    it('should fail loudly (no delivery mutation) when the journal cannot be resolved', async () => {
      const stockCol = COLLECTIONS.STOCK_LEVELS;
      mockStore.data[stockCol] = {};
      mockStore.data[stockCol]['sl-prod-1'] = {
        productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, availableQuantity: 10,
        productName: 'Widget', productCode: 'W-001',
      };

      const delivery = await service.createDelivery({
        salesOrderId: 'so-1',
        customerId: 'cust-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        deliveredBy: 'user-1',
        warehouseId: 'wh-1',
      });

      await packDelivery(delivery.id);
      vi.mocked(accountingEventHandler.resolveEntry).mockResolvedValue(null);

      await expect(service.completeDelivery(delivery.id)).rejects.toThrow(
        'Failed to post the accounting journal entry for this delivery.',
      );

      const updated = await service.deliveries.getById(delivery.id);
      expect(updated!.status).toBe('pending');
      const stockData = mockStore.data[stockCol]['sl-prod-1'];
      expect(stockData.quantity).toBe(10);
      expect(stockData.availableQuantity).toBe(10);
    });
  });

  describe('confirmSalesOrder', () => {
    it('should confirm a pending sales order and reserve stock', async () => {
      const stockCol = COLLECTIONS.STOCK_LEVELS;
      mockStore.data[stockCol] = {};
      mockStore.data[stockCol]['sl-prod-1'] = {
        productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, availableQuantity: 10,
        productName: 'Widget', productCode: 'W-001',
      };

      const order = await service.salesOrders.create({
        customerId: 'cust-1',
        status: 'pending',
        warehouseId: 'wh-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        subtotal: 300,
        tax: 0,
        total: 300,
      });

      await service.confirmSalesOrder(order.id);

      const updated = await service.salesOrders.getById(order.id);
      expect(updated!.status).toBe('approved');
      expect(updated!.approvedBy).toBe('user-1');

      const stockData = mockStore.data[stockCol]['sl-prod-1'];
      expect(stockData.quantity).toBe(10);
      expect(stockData.reservedQuantity).toBe(3);
      expect(stockData.availableQuantity).toBe(7);

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'CONFIRMED')).toBeTruthy();
    });

    it('keeps reservation ownership independent for two orders of the same product', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
        'sl-prod-1': {
          productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, reservedQuantity: 0, availableQuantity: 10,
          productName: 'Widget', productCode: 'W-001',
        },
      };
      const first = await service.salesOrders.create({
        customerId: 'cust-1', status: 'pending', warehouseId: 'wh-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        subtotal: 300, tax: 0, total: 300,
      });
      const second = await service.salesOrders.create({
        customerId: 'cust-1', status: 'pending', warehouseId: 'wh-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 4, unit: 'pcs', unitPrice: 100, totalPrice: 400 }],
        subtotal: 400, tax: 0, total: 400,
      });

      await service.confirmSalesOrder(first.id);
      await service.confirmSalesOrder(second.id);

      const reservations = Object.values(mockStore.data[COLLECTIONS.INVENTORY_RESERVATIONS] ?? {});
      expect(reservations).toHaveLength(2);
      expect(reservations).toEqual(expect.arrayContaining([
        expect.objectContaining({ salesOrderId: first.id, reservedQuantity: 3, status: 'active' }),
        expect.objectContaining({ salesOrderId: second.id, reservedQuantity: 4, status: 'active' }),
      ]));
      expect(new Set(reservations.map((entry) => entry.id)).size).toBe(2);
      expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-prod-1']).toMatchObject({
        quantity: 10,
        reservedQuantity: 7,
        availableQuantity: 3,
      });
    });

    it('aggregates duplicate product lines before reserving stock', async () => {
      const stockCol = COLLECTIONS.STOCK_LEVELS;
      mockStore.data[stockCol] = {};
      mockStore.data[stockCol]['sl-prod-1'] = {
        productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, availableQuantity: 10,
        productName: 'Widget', productCode: 'W-001',
      };

      const order = await service.salesOrders.create({
        customerId: 'cust-1',
        status: 'pending',
        warehouseId: 'wh-1',
        items: [
          { productId: 'prod-1', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 100, totalPrice: 200 },
          { productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 },
        ],
        subtotal: 500,
        tax: 0,
        total: 500,
      });

      await service.confirmSalesOrder(order.id);

      const stockData = mockStore.data[stockCol]['sl-prod-1'];
      expect(stockData.reservedQuantity).toBe(5);
      expect(stockData.availableQuantity).toBe(5);
    });
    it('should reject confirmation when available stock is insufficient', async () => {
      const stockCol = COLLECTIONS.STOCK_LEVELS;
      mockStore.data[stockCol] = {};
      mockStore.data[stockCol]['sl-prod-1'] = {
        productId: 'prod-1', warehouseId: 'wh-1', quantity: 2, availableQuantity: 2,
        productName: 'Widget', productCode: 'W-001',
      };

      const order = await service.salesOrders.create({
        customerId: 'cust-1',
        status: 'pending',
        warehouseId: 'wh-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 }],
        subtotal: 500,
        tax: 0,
        total: 500,
      });

      await expect(service.confirmSalesOrder(order.id)).rejects.toThrow();

      const updated = await service.salesOrders.getById(order.id);
      expect(updated!.status).toBe('pending');
    });

    it('should reject confirmation without a warehouse', async () => {
      const order = await service.salesOrders.create({
        customerId: 'cust-1',
        status: 'pending',
        items: [],
        subtotal: 0,
        tax: 0,
        total: 0,
      });

      await expect(service.confirmSalesOrder(order.id)).rejects.toThrow(/warehouse/);
    });
  });

  describe('cancelSalesOrder', () => {
    it('should cancel an approved order and release only its reservation', async () => {
      const stockCol = COLLECTIONS.STOCK_LEVELS;
      mockStore.data[stockCol] = {
        'sl-prod-1': {
          productId: 'prod-1', warehouseId: 'wh-1', quantity: 10, reservedQuantity: 0, availableQuantity: 10,
          productName: 'Widget', productCode: 'W-001',
        },
      };

      const first = await service.salesOrders.create({
        customerId: 'cust-1', status: 'pending', warehouseId: 'wh-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 3, unit: 'pcs', unitPrice: 100, totalPrice: 300 }],
        subtotal: 300, tax: 0, total: 300,
      });
      const second = await service.salesOrders.create({
        customerId: 'cust-1', status: 'pending', warehouseId: 'wh-1',
        items: [{ productId: 'prod-1', productName: 'Widget', quantity: 2, unit: 'pcs', unitPrice: 100, totalPrice: 200 }],
        subtotal: 200, tax: 0, total: 200,
      });

      await service.confirmSalesOrder(first.id);
      await service.confirmSalesOrder(second.id);
      expect(mockStore.data[stockCol]['sl-prod-1'].reservedQuantity).toBe(5);

      await service.cancelSalesOrder(first.id);

      expect((await service.salesOrders.getById(first.id))!.status).toBe('cancelled');
      expect((await service.salesOrders.getById(second.id))!.status).toBe('approved');
      expect(mockStore.data[stockCol]['sl-prod-1'].reservedQuantity).toBe(2);
      expect(mockStore.data[stockCol]['sl-prod-1'].availableQuantity).toBe(8);

      const reservations = Object.values(mockStore.data[COLLECTIONS.INVENTORY_RESERVATIONS] ?? {});
      const firstReservation = reservations.find((entry) => entry.salesOrderId === first.id)!;
      const secondReservation = reservations.find((entry) => entry.salesOrderId === second.id)!;
      expect(firstReservation).toMatchObject({ status: 'released', reservedQuantity: 0, releasedQuantity: 3 });
      expect(secondReservation).toMatchObject({ status: 'active', reservedQuantity: 2, releasedQuantity: 0 });
      expect(getAuditLogs().some((a) => a.action === 'CANCELLED')).toBe(true);
    });

    it('should cancel a pending order without stock changes', async () => {
      const order = await service.salesOrders.create({
        customerId: 'cust-1',
        status: 'pending',
        warehouseId: 'wh-1',
        items: [],
        subtotal: 0,
        tax: 0,
        total: 0,
      });

      await service.cancelSalesOrder(order.id);

      const updated = await service.salesOrders.getById(order.id);
      expect(updated!.status).toBe('cancelled');
    });
  });
});
