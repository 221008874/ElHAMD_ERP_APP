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
  permissions: ['sales:write', 'sales:approve', 'procurement:write', 'procurement:approve', 'inventory:write', 'accounting:write', 'accounting:post'] as any,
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
const { accountingEventHandler } = await import('../AccountingEventHandler');
const { SalesService } = await import('../SalesService');
const { InvoiceService } = await import('../InvoiceService');
const { CreditNoteService } = await import('../CreditNoteService');
const { customerInvoiceService } = await import('../CustomerInvoiceService');
const { accountingReportService } = await import('../AccountingReportService');
const { journalService } = await import('../JournalService');

function seedAccount(id: string, code: string, type: string) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS]![id] = {
    id, code, name: code, accountType: type, level: 3, isGroup: false,
    allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedBase(withVat = true) {
  seedAccount('acc-inv', '1141', 'asset');
  seedAccount('acc-ap', '2110', 'liability');
  seedAccount('acc-ar', '1130', 'asset');
  seedAccount('acc-rev', '4100', 'revenue');
  seedAccount('acc-cogs', '5100', 'expense');
  seedAccount('acc-vat-in', '1160', 'asset');
  seedAccount('acc-vat-out', '2130', 'liability');
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', currency: 'SAR', autoPostEnabled: true,
      defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap',
      defaultReceivablesAccountId: 'acc-ar', defaultRevenueAccountId: 'acc-rev',
      defaultCostOfGoodsSoldAccountId: 'acc-cogs',
      ...(withVat ? { defaultVatReceivableAccountId: 'acc-vat-in', defaultVatPayableAccountId: 'acc-vat-out' } : {}),
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const s = new Date('2026-01-01'); const e = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': { id: 'fp-1', status: 'open', startDate: { toDate: () => s, valueOf: () => s.getTime() }, endDate: { toDate: () => e, valueOf: () => e.getTime() }, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.SUPPLIERS] = {
    'sup-1': { id: 'sup-1', name: 'Supplier', code: 'SUP-1', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.CUSTOMERS] = {
    'cust-1': { id: 'cust-1', name: 'Customer', code: 'CUST-1', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', costPrice: 40, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

function balanced(lines: Array<{ debit: number; credit: number }>) {
  const d = lines.reduce((sum, l) => sum + l.debit, 0);
  const c = lines.reduce((sum, l) => sum + l.credit, 0);
  expect(Math.abs(d - c)).toBeLessThan(0.005);
  return { d, c };
}

describe('VAT GL postings', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase(true);
  });

  it('supplier invoice splits VAT input out of inventory (balanced)', async () => {
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SUPPLIER_INVOICE',
      sourceDocumentId: 'inv-1',
      sourceModule: 'procurement',
      description: 'test',
      entryDate: new Date('2026-06-15'),
      data: {
        invoiceNumber: 'SI-1', supplierName: 'S', total: 1150,
        lines: [{ productName: 'Widget', quantity: 10, unitPrice: 100, totalPrice: 1000, taxAmount: 150 }],
      },
    });
    expect(resolved).not.toBeNull();
    const lines = resolved!.lines;
    expect(lines).toHaveLength(3);
    expect(lines.find((l) => l.accountId === 'acc-inv')!.debit).toBe(1000);
    expect(lines.find((l) => l.accountId === 'acc-vat-in')!.debit).toBe(150);
    expect(lines.find((l) => l.accountId === 'acc-ap')!.credit).toBe(1150);
    const { d } = balanced(lines);
    expect(d).toBe(1150);
  });

  it('zero-tax supplier invoice keeps the legacy shape without VAT accounts', async () => {
    seedBase(false);
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SUPPLIER_INVOICE',
      sourceDocumentId: 'inv-1',
      sourceModule: 'procurement',
      description: 'test',
      entryDate: new Date('2026-06-15'),
      data: {
        invoiceNumber: 'SI-1', supplierName: 'S', total: 100,
        lines: [{ productName: 'Widget', quantity: 1, unitPrice: 100, totalPrice: 100, taxAmount: 0 }],
      },
    });
    expect(resolved!.lines).toHaveLength(2);
    balanced(resolved!.lines);
  });

  it('taxed invoice fails loudly when the VAT account is missing', async () => {
    seedBase(false);
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SUPPLIER_INVOICE',
      sourceDocumentId: 'inv-1',
      sourceModule: 'procurement',
      description: 'test',
      entryDate: new Date('2026-06-15'),
      data: {
        invoiceNumber: 'SI-1', supplierName: 'S', total: 115,
        lines: [{ productName: 'Widget', quantity: 1, unitPrice: 100, totalPrice: 100, taxAmount: 15 }],
      },
    });
    expect(resolved).toBeNull();
  });

  it('delivery posts AR gross / revenue net / VAT payable (balanced)', async () => {
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SALES_DELIVERY',
      sourceDocumentId: 'del-1',
      sourceModule: 'sales',
      description: 'test',
      entryDate: new Date('2026-06-15'),
      data: {
        deliveryNumber: 'DLV-1', soNumber: 'SO-1', customerName: 'C', taxTotal: 150,
        items: [{ productName: 'Widget', totalPrice: 1000, totalCost: 400 }],
      },
    });
    const lines = resolved!.lines;
    expect(lines.find((l) => l.accountId === 'acc-ar')!.debit).toBe(1150);
    expect(lines.find((l) => l.accountId === 'acc-rev')!.credit).toBe(1000);
    expect(lines.find((l) => l.accountId === 'acc-vat-out')!.credit).toBe(150);
    const { d } = balanced(lines);
    expect(d).toBe(1550); // 1150 AR + 400 COGS
  });

  it('discounted delivery uses net revenue and AR while preserving VAT and COGS', async () => {
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SALES_DELIVERY',
      sourceDocumentId: 'del-discounted',
      sourceModule: 'sales',
      description: 'test',
      entryDate: new Date('2026-06-15'),
      data: {
        deliveryNumber: 'DLV-D', soNumber: 'SO-D', customerName: 'C', taxTotal: 135,
        items: [{
          productName: 'Widget', totalPrice: 1000, discountAmount: 100, taxAmount: 135, totalCost: 400,
        }],
      },
    });
    const lines = resolved!.lines;
    expect(lines.find((l) => l.accountId === 'acc-ar')!.debit).toBe(1035);
    expect(lines.find((l) => l.accountId === 'acc-rev')!.credit).toBe(900);
    expect(lines.find((l) => l.accountId === 'acc-vat-out')!.credit).toBe(135);
    expect(lines.find((l) => l.accountId === 'acc-cogs')!.debit).toBe(400);
    expect(lines.find((l) => l.accountId === 'acc-inv')!.credit).toBe(400);
    balanced(lines);
  });

  it('sales return reverses discounted net revenue and AR while preserving VAT and COGS', async () => {
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SALES_RETURN',
      sourceDocumentId: 'ret-discounted',
      sourceModule: 'sales',
      description: 'test',
      entryDate: new Date('2026-06-15'),
      data: {
        returnNumber: 'SRT-D', customerName: 'C', taxTotal: 135,
        items: [{
          productName: 'Widget', grossAmount: 1000, discountAmount: 100, netAmount: 900, taxAmount: 135, totalCost: 400,
        }],
      },
    });
    const lines = resolved!.lines;
    expect(lines.find((l) => l.accountId === 'acc-rev')!.debit).toBe(900);
    expect(lines.find((l) => l.accountId === 'acc-vat-out')!.debit).toBe(135);
    expect(lines.find((l) => l.accountId === 'acc-ar')!.credit).toBe(1035);
    expect(lines.find((l) => l.accountId === 'acc-inv')!.debit).toBe(400);
    expect(lines.find((l) => l.accountId === 'acc-cogs')!.credit).toBe(400);
    balanced(lines);
  });

  it('sales return reverses revenue, VAT, AR, COGS and inventory (balanced)', async () => {
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SALES_RETURN',
      sourceDocumentId: 'ret-1',
      sourceModule: 'sales',
      description: 'test',
      entryDate: new Date('2026-06-15'),
      data: {
        returnNumber: 'SRT-1', customerName: 'C', taxTotal: 150,
        items: [{ productName: 'Widget', totalPrice: 1000, totalCost: 400 }],
      },
    });
    const lines = resolved!.lines;
    expect(lines.find((l) => l.accountId === 'acc-rev')!.debit).toBe(1000);
    expect(lines.find((l) => l.accountId === 'acc-vat-out')!.debit).toBe(150);
    expect(lines.find((l) => l.accountId === 'acc-ar')!.credit).toBe(1150);
    expect(lines.find((l) => l.accountId === 'acc-inv')!.debit).toBe(400);
    expect(lines.find((l) => l.accountId === 'acc-cogs')!.credit).toBe(400);
    balanced(lines);
  });

  it('credit notes split VAT on both directions (balanced)', async () => {
    const ar = await accountingEventHandler.resolveEntry({
      eventType: 'CREDIT_NOTE_AR', sourceDocumentId: 'cn-1', sourceModule: 'sales',
      description: 'test', entryDate: new Date('2026-06-15'),
      data: { creditNoteNumber: 'CN-1', counterpartyName: 'C', amount: 230, taxAmount: 30, total: 230 },
    });
    expect(ar!.lines).toHaveLength(3);
    expect(ar!.lines.find((l) => l.accountId === 'acc-rev')!.debit).toBe(200);
    expect(ar!.lines.find((l) => l.accountId === 'acc-vat-out')!.debit).toBe(30);
    expect(ar!.lines.find((l) => l.accountId === 'acc-ar')!.credit).toBe(230);
    balanced(ar!.lines);

    const ap = await accountingEventHandler.resolveEntry({
      eventType: 'CREDIT_NOTE_AP', sourceDocumentId: 'cn-2', sourceModule: 'procurement',
      description: 'test', entryDate: new Date('2026-06-15'),
      data: { creditNoteNumber: 'CN-2', counterpartyName: 'S', amount: 115, taxAmount: 15, total: 115 },
    });
    expect(ap!.lines).toHaveLength(3);
    expect(ap!.lines.find((l) => l.accountId === 'acc-ap')!.debit).toBe(115);
    expect(ap!.lines.find((l) => l.accountId === 'acc-inv')!.credit).toBe(100);
    expect(ap!.lines.find((l) => l.accountId === 'acc-vat-in')!.credit).toBe(15);
    balanced(ap!.lines);
  });

  it('end-to-end: taxed delivery + return post correct VAT and reconcile to the VAT report', async () => {
    const sales = new SalesService();
    mockStore.data[COLLECTIONS.SALES_ORDERS] = {
      'so-1': {
        id: 'so-1', soNumber: 'SO-1', customerId: 'cust-1', status: 'approved',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
        subtotal: 1000, tax: 150, total: 1150, orderedBy: 'u', warehouseId: 'wh-1',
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
    const del = await sales.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
      deliveredBy: 'u', warehouseId: 'wh-1',
    });
    expect(del.taxTotal).toBe(150);
    const picks = await sales.getPickListsByDelivery(del.id);
    await sales.pickLine(picks[0]!.id, 'prod-1', 10);
    await sales.packPickList(picks[0]!.id);
    await sales.completeDelivery(del.id);

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    const delJe = jes.find((j) => (j as Record<string, unknown>).sourceDocumentType === 'sales_delivery') as unknown as {
      lines: Array<{ accountId: string; debit: number; credit: number }>;
    };
    expect(delJe.lines.find((l) => l.accountId === 'acc-vat-out')!.credit).toBe(150);
    expect(delJe.lines.find((l) => l.accountId === 'acc-rev')!.credit).toBe(1000);
    expect(delJe.lines.find((l) => l.accountId === 'acc-ar')!.debit).toBe(1150);

    // Partial return of half the value reverses half the VAT
    const ret = await sales.createSalesReturn({
      deliveryId: del.id, warehouseId: 'wh-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 5, unit: 'pcs', unitPrice: 100, totalPrice: 500 }],
      reason: 'damaged',
    });
    expect(ret.taxTotal).toBe(75);
    await sales.postSalesReturn(ret.id);

    // Customer invoice for the delivery must carry the same VAT
    const inv = await customerInvoiceService.createInvoice({
      customerId: 'cust-1', invoiceDate: new Date('2026-06-15'), dueDate: new Date('2026-07-15'),
      deliveryId: del.id,
      lines: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', quantity: 10, unitPrice: 100, totalPrice: 1000, taxAmount: 150 }],
    }, 'u', 'u@e');
    expect(inv.taxTotal).toBe(150);
    await customerInvoiceService.postInvoice(inv.id, 'u', 'u@e');

    const vat = await accountingReportService.getVatSummary(new Date('2026-01-01'), new Date('2026-12-31'));
    expect(vat.outputVat).toBe(150);
    expect(vat.outputInvoices).toBe(1);

    // GL VAT payable balance reconciles to the report
    const { data: posted } = await journalService.getPostedEntries();
    let vatOut = 0;
    for (const e of posted) {
      for (const l of e.lines) {
        if (l.accountId === 'acc-vat-out') vatOut += l.credit - l.debit;
      }
    }
    // +150 delivery − 75 return = 75
    expect(vatOut).toBe(75);
  });

  it('rejects a customer invoice whose tax differs from the delivery VAT', async () => {
    const sales = new SalesService();
    mockStore.data[COLLECTIONS.SALES_ORDERS] = {
      'so-1': {
        id: 'so-1', soNumber: 'SO-1', customerId: 'cust-1', status: 'approved',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
        subtotal: 1000, tax: 150, total: 1150, orderedBy: 'u', warehouseId: 'wh-1',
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
    const del = await sales.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
      deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const picks = await sales.getPickListsByDelivery(del.id);
    await sales.pickLine(picks[0]!.id, 'prod-1', 10);
    await sales.packPickList(picks[0]!.id);
    await sales.completeDelivery(del.id);
    await expect(customerInvoiceService.createInvoice({
      customerId: 'cust-1', invoiceDate: new Date('2026-06-15'), dueDate: new Date('2026-07-15'),
      deliveryId: del.id,
      lines: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', quantity: 10, unitPrice: 100, totalPrice: 1000, taxAmount: 100 }],
    }, 'u', 'u@e')).rejects.toThrow(/does not match delivery VAT/);
  });

  it('rejects a customer invoice when the delivery belongs to another customer', async () => {
    const sales = new SalesService();
    mockStore.data[COLLECTIONS.SALES_ORDERS] = {
      'so-1': {
        id: 'so-1', soNumber: 'SO-1', customerId: 'cust-1', status: 'approved',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
        subtotal: 1000, tax: 0, total: 1000, orderedBy: 'u', warehouseId: 'wh-1',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    mockStore.data[COLLECTIONS.CUSTOMERS]!['cust-2'] = {
      id: 'cust-2', name: 'Other Customer', code: 'CUST-2', createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
      'sl-1': {
        id: 'sl-1', productId: 'prod-1', warehouseId: 'wh-1', productName: 'Widget', productCode: 'PC-1',
        quantity: 10, reservedQuantity: 0, availableQuantity: 10, createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const delivery = await sales.createDelivery({
      salesOrderId: 'so-1', customerId: 'cust-1',
      items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
      deliveredBy: 'u', warehouseId: 'wh-1',
    });
    const picks = await sales.getPickListsByDelivery(delivery.id);
    await sales.pickLine(picks[0]!.id, 'prod-1', 10);
    await sales.packPickList(picks[0]!.id);
    await sales.completeDelivery(delivery.id);

    await expect(customerInvoiceService.createInvoice({
      customerId: 'cust-2', invoiceDate: new Date('2026-06-15'), dueDate: new Date('2026-07-15'),
      deliveryId: delivery.id,
      lines: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', quantity: 10, unitPrice: 100, totalPrice: 1000 }],
    }, 'u', 'u@e')).rejects.toThrow(/Delivery customer does not match invoice customer/);
  });

  it('requires accounting post permission before posting a customer invoice', async () => {
    const invoice = await customerInvoiceService.createInvoice({
      customerId: 'cust-1', invoiceDate: new Date('2026-06-15'), dueDate: new Date('2026-07-15'),
      lines: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', quantity: 1, unitPrice: 100, totalPrice: 100 }],
    }, 'u', 'u@e');

    vi.mocked(AuthorizationService.requireAllPermissions).mockRejectedValueOnce(new Error('Missing accounting:post'));

    await expect(customerInvoiceService.postInvoice(invoice.id, 'u', 'u@e')).rejects.toThrow('Missing accounting:post');
    expect((await customerInvoiceService.getById(invoice.id))!.status).toBe('draft');
  });

  it('posts a taxed supplier invoice end-to-end with VAT input separated', async () => {
    const invoices = new InvoiceService();
    mockStore.data[COLLECTIONS.PURCHASE_ORDERS] = {
      'po-1': {
        id: 'po-1', poNumber: 'PO-1', supplierId: 'sup-1', status: 'sent',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
        subtotal: 1000, tax: 0, total: 1000, orderedBy: 'u',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {
      'gr-1': {
        id: 'gr-1', grNumber: 'GR-1', purchaseOrderId: 'po-1', warehouseId: 'wh-1',
        status: 'posted', receivedBy: 'u',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10, unit: 'pcs', unitPrice: 100, totalPrice: 1000 }],
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      'inv-1': {
        id: 'inv-1', invoiceNumber: 'SI-1', supplierInvoiceNumber: 'S-1', supplierId: 'sup-1', supplierName: 'Supplier',
        invoiceDate: { toDate: () => new Date('2026-06-15'), valueOf: () => new Date('2026-06-15').getTime() },
        dueDate: { toDate: () => new Date('2026-07-15'), valueOf: () => new Date('2026-07-15').getTime() },
        currency: 'SAR', goodsReceiptIds: ['gr-1'], purchaseOrderId: 'po-1',
        lines: [{ id: 'l1', productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', quantity: 10, unitPrice: 100, totalPrice: 1000, taxAmount: 150, matchResult: 'matched' }],
        subtotal: 1000, taxTotal: 150, total: 1150, paidAmount: 0, balance: 1150,
        status: 'matched', matchStatus: 'fully_matched',
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    await invoices.postInvoice('inv-1', 'u', 'u@e');
    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    const je = jes.find((j) => (j as Record<string, unknown>).sourceDocumentType === 'supplier_invoice') as unknown as {
      lines: Array<{ accountId: string; debit: number; credit: number }>;
    };
    expect(je).toBeDefined();
    expect(je.lines.find((l) => l.accountId === 'acc-inv')!.debit).toBe(1000);
    expect(je.lines.find((l) => l.accountId === 'acc-vat-in')!.debit).toBe(150);
    expect(je.lines.find((l) => l.accountId === 'acc-ap')!.credit).toBe(1150);
    balanced(je.lines);

    // VAT input report reconciles to the GL
    const vat = await accountingReportService.getVatSummary(new Date('2026-01-01'), new Date('2026-12-31'));
    expect(vat.inputVat).toBe(150);
    const { data: posted } = await journalService.getPostedEntries();
    let vatIn = 0;
    for (const e of posted) {
      for (const l of e.lines) {
        if (l.accountId === 'acc-vat-in') vatIn += l.debit - l.credit;
      }
    }
    expect(vatIn).toBe(150);
  });
});
