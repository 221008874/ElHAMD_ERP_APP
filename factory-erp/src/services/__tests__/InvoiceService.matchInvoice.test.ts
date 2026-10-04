/**
 * InvoiceService.matchInvoice — three-way match (Invoice ↔ PO ↔ GR) tests.
 *
 * The matching domain model is driven by the existing types:
 *   - each invoice line compares invoice qty vs GR received qty (qty tolerance)
 *     and invoice price vs PO ordered price (price tolerance);
 *   - fully/partially matched invoices become `status: 'matched'`;
 *   - a hard mismatch (qty/price over tolerance, or missing GR) keeps the
 *     invoice `draft`;
 *   - posted/paid/cancelled invoices cannot be matched;
 *   - matching is idempotent (re-matching recomputes the same result).
 *
 * Flows covered: valid match, qty/price mismatch, repeated match, missing
 * documents, already-posted invoice.
 */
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
  permissions: ['accounting:write', 'procurement:write'] as any,
}));

vi.mock('firebase/firestore', () => {
  // `getDocs` previously returned an empty result for EVERY query, which was
  // harmless while matching read documents only. The supplier-invoice integrity
  // boundary reads two query-shaped inputs before the transaction (posted
  // receipts across the PO, and the sibling invoices already claiming them), so
  // the mock now honours `==` constraints the same way the richer mock in
  // `InvoiceService.postInvoice.test.ts` already did.
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    return activeConstraints.every(
      (c) => c.op !== '==' || docVal[c.field] === c.value,
    );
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
    if (third === undefined) return { col: second, id: genId() };
    return { col: second, id: third };
  }),
  getDoc: vi.fn(async (ref: { col: string; id: string }) => {
    const docData = mockStore.data[ref.col]?.[ref.id];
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
    return {
      docs: entries.map(([id, d]) => ({
        id,
        data: () => { const { id: _id, ...rest } = d; return rest; },
      })),
      size: entries.length,
    };
  }),
  addDoc: vi.fn(async () => ({ id: genId() })),
  updateDoc: vi.fn(async () => {}),
  deleteDoc: vi.fn(async () => {}),
  setDoc: vi.fn(async () => {}),
  query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
    const parsed: { field: string; op: string; value: unknown }[] = [];
    for (const c of constraints) {
      if (c && typeof c === 'object' && 'field' in (c as any) && 'op' in (c as any)) {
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
  Timestamp: {
    now: vi.fn(() => mockTimestamp),
    fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
  },
  writeBatch: vi.fn(() => ({
    set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}),
  })),
  runTransaction: vi.fn(async (_db: unknown, fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
    const txOps: (() => void)[] = [];
    const transaction = {
      set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
        txOps.push(() => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
        });
      },
      update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
        txOps.push(() => {
          if (mockStore.data[ref.col]?.[ref.id]) {
            mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
          }
        });
      },
      get: vi.fn(async (ref: { col: string; id: string }) => {
        const docData = mockStore.data[ref.col]?.[ref.id];
        if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
        return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
      }),
    };
    const result = await fn(transaction);
    txOps.forEach((op) => op());
    return result;
  }),
  };
});

function genId() {
  mockStore.docCounter++;
  return `mock-${mockStore.docCounter}`;
}

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('../DocumentNumberService', () => ({
  documentNumberService: { next: vi.fn().mockResolvedValue('SI-001') },
}));

const { InvoiceService } = await import('../InvoiceService');

// ── Helpers ─────────────────────────────────────────────────
function seedPO() {
  if (!mockStore.data[COLLECTIONS.PURCHASE_ORDERS]) mockStore.data[COLLECTIONS.PURCHASE_ORDERS] = {};
  mockStore.data[COLLECTIONS.PURCHASE_ORDERS]['po-1'] = {
    id: 'po-1', poNumber: 'PO-001', supplierId: 'sup-1', status: 'sent',
    items: [
      { productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 10, unit: 'pc', unitPrice: 10, totalPrice: 100 },
    ],
    subtotal: 100, tax: 0, total: 100,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedGR() {
  if (!mockStore.data[COLLECTIONS.GOODS_RECEIPTS]) mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {};
  mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'] = {
    id: 'gr-1', grNumber: 'GR-001', purchaseOrderId: 'po-1', warehouseId: 'wh-1', receivedBy: 'u1', status: 'posted',
    items: [
      { productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 10, unit: 'pc', unitPrice: 10, totalPrice: 100 },
    ],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedInvoice(overrides: Partial<Record<string, unknown>> = {}) {
  if (!mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]) mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {};
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]['inv-1'] = {
    id: 'inv-1', invoiceNumber: 'SI-001',
    supplierId: 'sup-1', supplierName: 'Test Supplier',
    supplierInvoiceNumber: 'SUP-1',
    invoiceDate: { toDate: () => new Date('2026-06-21'), valueOf: () => new Date('2026-06-21').getTime() },
    dueDate: { toDate: () => new Date('2026-07-21'), valueOf: () => new Date('2026-07-21').getTime() },
    currency: 'SAR', exchangeRate: 1,
    purchaseOrderId: 'po-1', purchaseOrderNumber: 'PO-001',
    goodsReceiptIds: ['gr-1'],
    lines: [
      { id: 'line-1', productId: 'prod-1', productCode: 'P1', productName: 'Widget', unit: 'pc', quantity: 10, unitPrice: 10, totalPrice: 100, taxAmount: 0 },
    ],
    subtotal: 100, taxTotal: 0, total: 100,
    paidAmount: 0, balance: 100,
    status: 'draft', matchStatus: 'pending',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}
function getInvoice() {
  return mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'];
}

describe('InvoiceService.matchInvoice — three-way matching', () => {
  let service: InvoiceService;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    seedPO();
    seedGR();
    seedInvoice();
    service = new InvoiceService();
  });

  it('fully matches an invoice against PO and GR (valid match)', async () => {
    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.overallStatus).toBe('fully_matched');
    expect(result.lineResults).toHaveLength(1);
    expect(result.lineResults[0].matchResult).toBe('matched');
    expect(result.lineResults[0].invQty).toBe(10);
    expect(result.lineResults[0].grQty).toBe(10);
    expect(result.lineResults[0].poQty).toBe(10);
    expect(result.lineResults[0].poPrice).toBe(10);
    expect(result.lineResults[0].invPrice).toBe(10);
    expect(result.matchedBy).toBe('user@test.com');

    // Invoice becomes eligible for posting.
    const inv = getInvoice();
    expect(inv.status).toBe('matched');
    expect(inv.matchStatus).toBe('fully_matched');
    expect(inv.lines[0].matchResult).toBe('matched');
  });

  it('price mismatch over tolerance → stays draft (mismatch)', async () => {
    // Invoice unit price 25 vs PO/GR 10 → 150% over the 2% tolerance.
    seedInvoice({
      lines: [
        { id: 'line-1', productId: 'prod-1', productCode: 'P1', productName: 'Widget', unit: 'pc', quantity: 10, unitPrice: 25, totalPrice: 250, taxAmount: 0 },
      ],
      subtotal: 250, total: 250,
    });

    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.overallStatus).toBe('mismatch');
    expect(result.lineResults[0].matchResult).toBe('mismatch');
    expect(result.totalPriceVariance).toBe(15);

    // Invoice NOT eligible for posting.
    const inv = getInvoice();
    expect(inv.status).toBe('draft');
    expect(inv.matchStatus).toBe('mismatch');
  });

  it('quantity beyond what was received → mismatch + qtyVariance, and cannot post', async () => {
    // Invoice qty 20 against 10 received / 10 ordered.
    //
    // The match engine's job is to EXPLAIN what is wrong, so the variance is
    // reported rather than thrown. This is the diagnostic that
    // `computeThreeWayMatch` exists to produce; the authoritative refusal lives
    // at `postInvoice` and is asserted in `InvoiceService.integrity.test.ts`.
    seedInvoice({
      lines: [
        { id: 'line-1', productId: 'prod-1', productCode: 'P1', productName: 'Widget', unit: 'pc', quantity: 20, unitPrice: 10, totalPrice: 200, taxAmount: 0 },
      ],
      subtotal: 200, total: 200,
    });

    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.overallStatus).toBe('mismatch');
    expect(result.lineResults[0].matchResult).toBe('mismatch');
    expect(result.lineResults[0].qtyVariance).toBe(10);
    expect(result.totalQtyVariance).toBe(10);

    // A mismatch keeps the invoice un-postable.
    const inv = getInvoice();
    expect(inv.status).toBe('draft');
    expect(inv.matchStatus).toBe('mismatch');
  });

  it('within-tolerance variance → partial_match, invoice becomes matched', async () => {
    // Invoice qty 10.3 vs GR 10 → 3% over qty, but within 5% tolerance.
    seedInvoice({
      lines: [
        { id: 'line-1', productId: 'prod-1', productCode: 'P1', productName: 'Widget', unit: 'pc', quantity: 10.3, unitPrice: 10, totalPrice: 103, taxAmount: 0 },
      ],
      subtotal: 103, total: 103,
    });

    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.overallStatus).toBe('partial_match');
    expect(result.lineResults[0].matchResult).toBe('qty_variance');

    const inv = getInvoice();
    expect(inv.status).toBe('matched');
    expect(inv.matchStatus).toBe('partial_match');
  });

  it('a product absent from every linked receipt → missing_gr', async () => {
    // GR carries a different product, so prod-1 has no received quantity at all.
    // The match engine reports this as a variance; the boundary does not need to
    // throw, because a `mismatch` result already makes the invoice un-postable.
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'] = {
      id: 'gr-1', grNumber: 'GR-001', purchaseOrderId: 'po-1', warehouseId: 'wh-1', receivedBy: 'u1', status: 'posted',
      items: [
        { productId: 'prod-999', productCode: 'P9', productName: 'Other', quantity: 5, unit: 'pc', unitPrice: 1, totalPrice: 5 },
      ],
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };

    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.lineResults[0].matchResult).toBe('missing_gr');
    expect(result.overallStatus).toBe('mismatch');
    expect(getInvoice().status).toBe('draft');
  });

  it('a referenced purchase order that does not exist → pending (nothing grounded)', async () => {
    seedInvoice({ purchaseOrderId: 'po-missing' });

    // A missing PO leaves nothing to compare against. The match reports `pending`
    // and the invoice stays `draft`, which `postInvoice` refuses — the existing
    // fail-closed behaviour, with the match's own diagnostic preserved.
    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.overallStatus).toBe('pending');
    expect(result.lineResults[0].matchResult).toBe('pending');
    expect(getInvoice().status).toBe('draft');
  });

  it('missing goods-receipt document is refused by the integrity boundary', async () => {
    // Invoice references a GR id with no stored document.
    //
    // This used to assert the opposite ("does not throw (treated as no received
    // qty)"). That was fail-closed for POSTING — the match came back
    // `missing_gr`, the invoice stayed `draft` — but it still let a match run to
    // completion against a receipt that does not exist, and the write path had
    // no equivalent guard at all. The boundary now refuses it outright.
    seedInvoice({ goodsReceiptIds: ['gr-missing'] });

    await expect(service.matchInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      /Goods receipt gr-missing not found/,
    );
  });

  it('a goods receipt from another purchase order is refused (P2)', async () => {
    // GR-1 was received under PO-2, but the invoice is raised on PO-1.
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'].purchaseOrderId = 'po-2';

    await expect(service.matchInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      /does not belong to purchase order PO-001/,
    );
  });

  it('a draft (unposted) goods receipt is refused (P1)', async () => {
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'].status = 'draft';

    await expect(service.matchInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      /is draft; only a posted goods receipt can be invoiced/,
    );
  });

  it('a competing sibling claim does NOT block matching — the diagnostic still runs', async () => {
    // A surviving sibling already claims the full received quantity. Matching is
    // the EXPLAIN step, so it must still produce its result; the authoritative
    // refusal belongs to `postInvoice` (see InvoiceService.integrity.test.ts).
    // If this ever throws, the quantity invariant has leaked back into the match
    // path and the variance diagnostic is gone.
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]['inv-2'] = {
      ...mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]['inv-1'],
      id: 'inv-2', invoiceNumber: 'SI-002', status: 'posted',
      paidAmount: 100, balance: 0,
    };

    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.overallStatus).toBe('fully_matched');
    expect(getInvoice().status).toBe('matched');
  });

  it('invoice not found → throws invoice-not-found', async () => {
    delete mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'];
    await expect(service.matchInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow('Invoice not found');
  });

  it('repeated match is idempotent and returns the same result', async () => {
    const first = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');
    const second = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(second.overallStatus).toBe(first.overallStatus);
    expect(second.overallStatus).toBe('fully_matched');
    expect(getInvoice().status).toBe('matched');
    expect(getInvoice().lines[0].matchResult).toBe('matched');
  });

  it('already-posted invoice cannot be matched', async () => {
    seedInvoice({ status: 'posted', matchStatus: 'fully_matched' });

    await expect(service.matchInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'already been posted',
    );

    // Nothing mutated.
    expect(getInvoice().status).toBe('posted');
  });

  it('cancelled invoice cannot be matched', async () => {
    seedInvoice({ status: 'cancelled' });

    await expect(service.matchInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'cancelled',
    );
    expect(getInvoice().status).toBe('cancelled');
  });

  it('G10: INVOICE_MATCHED audit carries before/after field snapshots (action name unchanged)', async () => {
    await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, any>[];
    const matched = audits.filter((a) => a.action === 'INVOICE_MATCHED');
    expect(matched).toHaveLength(1);
    // Existing keys intact.
    expect(matched[0]!.details.invoiceNumber).toBe('SI-001');
    expect(matched[0]!.details.overallStatus).toBe('fully_matched');
    // Changed-field snapshots: draft/pending → matched/fully_matched.
    expect(matched[0]!.details.before).toEqual({ status: 'draft', matchStatus: 'pending' });
    expect(matched[0]!.details.after).toEqual({ status: 'matched', matchStatus: 'fully_matched' });
  });
});
