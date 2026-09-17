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

vi.mock('firebase/firestore', () => ({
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
  getDocs: vi.fn(async () => ({ docs: [], size: 0 })),
  addDoc: vi.fn(async () => ({ id: genId() })),
  updateDoc: vi.fn(async () => {}),
  deleteDoc: vi.fn(async () => {}),
  setDoc: vi.fn(async () => {}),
  query: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  startAfter: vi.fn(),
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
}));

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

  it('quantity mismatch over tolerance → stays draft (mismatch)', async () => {
    // Invoice qty 20 vs GR 10 → 100% over the 5% tolerance.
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

  it('missing goods receipt for a product → mismatch (missing_gr)', async () => {
    // GR has a different product, so prod-1 has no received quantity.
    if (mockStore.data[COLLECTIONS.GOODS_RECEIPTS]) {
      mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'] = {
        id: 'gr-1', grNumber: 'GR-001', purchaseOrderId: 'po-1', warehouseId: 'wh-1', receivedBy: 'u1', status: 'posted',
        items: [
          { productId: 'prod-999', productCode: 'P9', productName: 'Other', quantity: 5, unit: 'pc', unitPrice: 1, totalPrice: 5 },
        ],
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };
    }

    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.lineResults[0].matchResult).toBe('missing_gr');
    expect(result.overallStatus).toBe('mismatch');

    const inv = getInvoice();
    expect(inv.status).toBe('draft');
  });

  it('invalid/missing documents → referenced PO not found', async () => {
    // Invoice references a PO that does not exist in the store.
    seedInvoice({ purchaseOrderId: 'po-missing' });

    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    // No PO to compare → pending (nothing grounded), invoice stays draft.
    expect(result.overallStatus).toBe('pending');
    expect(result.lineResults[0].matchResult).toBe('pending');
    expect(getInvoice().status).toBe('draft');
  });

  it('missing goods-receipt document does not throw (treated as no received qty)', async () => {
    // Invoice references a GR id with no stored document.
    seedInvoice({ goodsReceiptIds: ['gr-missing'] });

    const result = await service.matchInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.lineResults[0].matchResult).toBe('missing_gr');
    expect(result.overallStatus).toBe('mismatch');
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
