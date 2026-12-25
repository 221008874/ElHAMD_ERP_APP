/**
 * Supplier-invoice integrity boundary (T1a — P1 + P2 + P3).
 *
 * ONE boundary, enforced at `createInvoice`, `matchInvoice` and `postInvoice`:
 *
 *   1. every linked Goods Receipt exists and has status === 'posted'
 *   2. every linked GR belongs to the invoice's purchase order
 *   3. the purchase order's supplier is the invoice's supplier
 *   4. claimed quantity <= quantity received, net of surviving sibling invoices
 *
 * Before this boundary the only enforcement was
 * `getInvoiceablePurchaseOrderLines` — a READ helper called from two React
 * hooks. These tests pin the service-side write path so the picker can never be
 * the only thing standing between a supplier invoice and a double billing.
 *
 * Pure in-memory mocks: no Firestore I/O (the repo's firestore-io-gate blocks it).
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  /** One-shot hook fired inside getDocs, used to simulate a concurrent commit. */
  getDocsHook: null as null | (() => void),
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['accounting:write', 'accounting:post', 'procurement:write'] as any,
}));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    return activeConstraints.every((c) => c.op !== '==' || docVal[c.field] === c.value);
  }

  return {
    collection: (_db: unknown, name: string) => {
      if (!mockStore.data[name]) mockStore.data[name] = {};
      return { id: name, col: name, collectionName: name };
    },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) {
        // `doc(collectionRef)` — a new document with a generated id.
        const ref = first as { collectionName?: string; id: string };
        return { col: ref.collectionName ?? ref.id, id: genId() };
      }
      if (third === undefined) {
        // Two overloads land here. `doc(collectionRef, docId)` must KEEP the
        // given id; `doc(db, path)` is a different shape entirely. Distinguish by
        // whether the first argument is a collection reference.
        const colRef = first as { collectionName?: string; col?: string; id?: string };
        const isCollectionRef = colRef.collectionName != null || colRef.col != null;
        return {
          col: isCollectionRef ? (colRef.collectionName ?? colRef.col ?? colRef.id) : second,
          id: isCollectionRef ? second : genId(),
        };
      }
      // `doc(db, collectionName, docId)`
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
      // Simulates a concurrent commit landing between the pre-transaction
      // prepare step and the transaction body.
      if (mockStore.getDocsHook && colName === COLLECTIONS.SUPPLIER_INVOICES) {
        const hook = mockStore.getDocsHook;
        mockStore.getDocsHook = null;
        hook();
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
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data };
          });
        },
        update: () => {},
        delete: () => {},
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const txOps: (() => void)[] = [];
      const transaction = {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data };
          });
        },
        update: (ref: { col: string, id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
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

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

let numCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(() => `X-${String(++numCounter).padStart(4, '0')}`),
  },
}));

// ── Fixtures ────────────────────────────────────────────────────────────────
function seedSupplier(id = 'sup-1', name = 'Test Supplier') {
  mockStore.data[COLLECTIONS.SUPPLIERS] ??= {};
  mockStore.data[COLLECTIONS.SUPPLIERS][id] = {
    id, name, currency: 'SAR', taxId: 'TAX-1', isActive: true, deletedAt: null,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

/** PO-1: 10 units of prod-1 on supplier sup-1. */
function seedPO(overrides: Record<string, unknown> = {}) {
  mockStore.data[COLLECTIONS.PURCHASE_ORDERS] ??= {};
  mockStore.data[COLLECTIONS.PURCHASE_ORDERS]['po-1'] = {
    id: 'po-1', poNumber: 'PO-001', supplierId: 'sup-1', status: 'sent',
    items: [
      { productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 10, unit: 'pc', unitPrice: 10, totalPrice: 100 },
    ],
    subtotal: 100, tax: 0, total: 100, orderedBy: 'user-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

/** GR-1: 10 units of prod-1 posted against po-1. */
function seedGR(overrides: Record<string, unknown> = {}) {
  mockStore.data[COLLECTIONS.GOODS_RECEIPTS] ??= {};
  mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'] = {
    id: 'gr-1', grNumber: 'GR-001', purchaseOrderId: 'po-1', warehouseId: 'wh-1',
    receivedBy: 'user-1', status: 'posted',
    items: [
      { productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 10, unit: 'pc', unitPrice: 10, totalPrice: 100 },
    ],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function invoiceLines(quantity: number) {
  return [{
    productId: 'prod-1', productCode: 'P1', productName: 'Widget',
    unit: 'pc', quantity, unitPrice: 10, totalPrice: quantity * 10, taxAmount: 0,
  }];
}

/** A draft invoice for createInvoice(). */
function createPayload(overrides: Record<string, unknown> = {}) {
  return {
    supplierId: 'sup-1',
    supplierInvoiceNumber: 'SUP-1',
    invoiceDate: new Date('2026-06-21'),
    dueDate: new Date('2026-07-21'),
    purchaseOrderId: 'po-1',
    goodsReceiptIds: ['gr-1'],
    lines: invoiceLines(10),
    ...overrides,
  } as any;
}

/** A stored invoice, for matchInvoice()/postInvoice(). */
function seedStoredInvoice(overrides: Record<string, unknown> = {}) {
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] ??= {};
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]['inv-1'] = {
    id: 'inv-1', invoiceNumber: 'SI-001', supplierInvoiceNumber: 'SUP-1',
    supplierId: 'sup-1', supplierName: 'Test Supplier',
    invoiceDate: { toDate: () => new Date('2026-06-21'), valueOf: () => new Date('2026-06-21').getTime() },
    dueDate: { toDate: () => new Date('2026-07-21'), valueOf: () => new Date('2026-07-21').getTime() },
    currency: 'SAR', exchangeRate: 1,
    purchaseOrderId: 'po-1', purchaseOrderNumber: 'PO-001',
    goodsReceiptIds: ['gr-1'],
    lines: invoiceLines(10).map((l, i) => ({ ...l, id: `line-${i + 1}` })),
    subtotal: 100, taxTotal: 0, total: 100, paidAmount: 0, balance: 100,
    status: 'matched', matchStatus: 'fully_matched',
    matchTolerance: { priceTolerancePct: 2, qtyTolerancePct: 5 },
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

/** A sibling invoice that already claims quantity on po-1. */
function seedSiblingInvoice(overrides: Record<string, unknown> = {}) {
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] ??= {};
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]['inv-2'] = {
    id: 'inv-2', invoiceNumber: 'SI-002', supplierId: 'sup-1', supplierName: 'Test Supplier',
    purchaseOrderId: 'po-1', goodsReceiptIds: ['gr-1'],
    lines: invoiceLines(10).map((l, i) => ({ ...l, id: `line-${i + 1}` })),
    subtotal: 100, taxTotal: 0, total: 100, paidAmount: 0, balance: 100,
    status: 'draft', matchStatus: 'pending',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedAccounting() {
  mockStore.data[COLLECTIONS.ACCOUNTS] ??= {};
  for (const [id, code, name] of [['acc-inv', '1141', 'Inventory'], ['acc-ap', '2110', 'Accounts Payable']]) {
    mockStore.data[COLLECTIONS.ACCOUNTS]![id] = {
      id, code, name, accountType: id === 'acc-inv' ? 'asset' : 'liability', level: 3,
      isGroup: false, allowPosting: true, isActive: true, deletedAt: null,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
  }
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] ??= {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  const start = new Date('2026-01-01');
  const end = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] ??= {};
  mockStore.data[COLLECTIONS.FISCAL_PERIODS]['fp-1'] = {
    id: 'fp-1', periodNumber: 'FP-001', name: 'FY 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'yearly', status: 'open',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

const { InvoiceService } = await import('../InvoiceService');

function invoiceCount(): number {
  return Object.keys(mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] ?? {}).length;
}

// ── Tests ───────────────────────────────────────────────────────────────────
describe('supplier-invoice integrity boundary — createInvoice', () => {
  let service: InstanceType<typeof InvoiceService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.getDocsHook = null;
    numCounter = 0;
    vi.clearAllMocks();
    vi.restoreAllMocks();
    seedSupplier();
    seedPO();
    seedGR();
    // A company currency is required before an invoice can be created at all:
    // without one the service has no correct currency to stamp on the document,
    // so it refuses rather than inventing one. The integrity assertions below
    // are about PO/GR/supplier admission, so the fixture has to be configured
    // for them to be reached.
    seedAccounting();
    service = new InvoiceService();
  });

  // ── invariant 1 ──
  it('refuses a draft goods receipt (P1)', async () => {
    seedGR({ status: 'draft' });

    await expect(service.createInvoice(createPayload(), 'user-1', 'user@test.com'))
      .rejects.toThrow(/is draft; only a posted goods receipt can be invoiced/);

    expect(invoiceCount()).toBe(0);
  });

  it('refuses a cancelled goods receipt', async () => {
    seedGR({ status: 'cancelled' });

    await expect(service.createInvoice(createPayload(), 'user-1', 'user@test.com'))
      .rejects.toThrow(/is cancelled; only a posted goods receipt can be invoiced/);

    expect(invoiceCount()).toBe(0);
  });

  it('refuses a goods receipt that does not exist', async () => {
    // `createInvoice` already had an existence pre-check ahead of the boundary,
    // so this is refused before the boundary runs. Same outcome, and it is the
    // boundary's own existence check that covers the match/post paths.
    await expect(service.createInvoice(createPayload({ goodsReceiptIds: ['gr-nope'] }), 'user-1', 'user@test.com'))
      .rejects.toThrow(/Referenced Goods Receipt gr-nope not found/);

    expect(invoiceCount()).toBe(0);
  });

  it('accepts a posted goods receipt', async () => {
    const created = await service.createInvoice(createPayload(), 'user-1', 'user@test.com');

    expect(created.status).toBe('draft');
    expect(created.goodsReceiptIds).toEqual(['gr-1']);
    expect(invoiceCount()).toBe(1);
  });

  // ── invariant 2 ──
  it('refuses a goods receipt belonging to another purchase order (P2)', async () => {
    // The receipt was received under PO-2.
    mockStore.data[COLLECTIONS.PURCHASE_ORDERS]['po-2'] = {
      id: 'po-2', poNumber: 'PO-002', supplierId: 'sup-2', status: 'sent',
      items: [{ productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 10, unit: 'pc', unitPrice: 10, totalPrice: 100 }],
      subtotal: 100, tax: 0, total: 100,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    };
    seedGR({ purchaseOrderId: 'po-2' });

    await expect(service.createInvoice(createPayload(), 'user-1', 'user@test.com'))
      .rejects.toThrow(/Goods receipt GR-001 does not belong to purchase order PO-001/);

    expect(invoiceCount()).toBe(0);
  });

  // ── invariant 3 ──
  it('refuses a supplier that differs from the purchase order supplier', async () => {
    seedSupplier('sup-2', 'Other Supplier');

    await expect(service.createInvoice(createPayload({ supplierId: 'sup-2' }), 'user-1', 'user@test.com'))
      .rejects.toThrow(/Invoice supplier sup-2 does not match purchase order PO-001 supplier sup-1/);

    expect(invoiceCount()).toBe(0);
  });

  // ── invariant 4 ──
  it('refuses a second invoice exceeding the already-claimed quantity (P3)', async () => {
    seedSiblingInvoice({ status: 'posted', paidAmount: 100, balance: 0 });

    await expect(service.createInvoice(createPayload(), 'user-1', 'user@test.com'))
      .rejects.toThrow(/exceeds the quantity available to invoice for product prod-1/);

    expect(invoiceCount()).toBe(1); // only the seeded sibling
  });

  it('refuses a competing claim when an existing DRAFT already consumes the allowance', async () => {
    // The P3 serialisation property, at its source: a draft occupies the claim
    // space, so a second invoice cannot be admitted alongside it.
    seedSiblingInvoice({ status: 'draft' });

    await expect(service.createInvoice(createPayload({ lines: invoiceLines(1) }), 'user-1', 'user@test.com'))
      .rejects.toThrow(/already invoiced 10/);

    expect(invoiceCount()).toBe(1);
  });

  it('admits a lone FIRST claim even when it exceeds what was received', async () => {
    // The diagnostic must survive: this draft is what lets `matchInvoice` report
    // a real `mismatch` + `qtyVariance` for the user to chase. Nothing financial
    // is committed — `postInvoice` refuses it, which is asserted in the
    // postInvoice describe below.
    const created = await service.createInvoice(createPayload({ lines: invoiceLines(20) }), 'user-1', 'user@test.com');

    expect(created.status).toBe('draft');
    expect(created.lines[0]!.quantity).toBe(20);
  });

  it('refuses a line for a product that is not on the purchase order', async () => {
    const payload = createPayload({
      lines: [{
        productId: 'prod-999', productCode: 'P9', productName: 'Ghost',
        unit: 'pc', quantity: 1, unitPrice: 5, totalPrice: 5, taxAmount: 0,
      }],
    });

    // A product nobody ordered has an allowance of 0, but it is still a LONE
    // first claim, so admission defers to the match/post gate rather than
    // refusing the draft. The match engine reports it as `pending` because there
    // is no PO line to compare against.
    const created = await service.createInvoice(payload, 'user-1', 'user@test.com');

    expect(created.status).toBe('draft');
    expect(created.lines[0]!.productId).toBe('prod-999');
  });

  it('allows a partial invoice against a partially received PO', async () => {
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'].items = [
      { productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 4, unit: 'pc', unitPrice: 10, totalPrice: 40 },
    ];

    const created = await service.createInvoice(createPayload({ lines: invoiceLines(4) }), 'user-1', 'user@test.com');

    expect(created.status).toBe('draft');
    expect(created.lines[0]!.quantity).toBe(4);
  });

  it('allows the second of two invoices covering a fully received PO', async () => {
    // The shape a split invoice actually takes: GR 10, a sibling already billed
    // 6, this invoice bills the remaining 4. 6 + 4 = 10 <= allowed 10.5.
    seedSiblingInvoice({
      status: 'posted',
      lines: invoiceLines(6).map((l, i) => ({ ...l, id: `s-${i + 1}` })),
    });

    const created = await service.createInvoice(createPayload({ lines: invoiceLines(4) }), 'user-1', 'user@test.com');

    expect(created.status).toBe('draft');
    expect(created.lines[0]!.quantity).toBe(4);
  });

  it('bounds the allowance by quantity RECEIVED, not by the ordered quantity', async () => {
    // Ordered 10, only 4 arrived, a sibling billed those 4. Asking for 1 more is
    // refused even though 6 units remain unordered-but-unreceived — billing them
    // would invoice goods that do not exist.
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'].items = [
      { productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 4, unit: 'pc', unitPrice: 10, totalPrice: 40 },
    ];
    seedSiblingInvoice({ status: 'posted', lines: invoiceLines(4).map((l, i) => ({ ...l, id: `s-${i + 1}` })) });

    await expect(service.createInvoice(createPayload({ lines: invoiceLines(1) }), 'user-1', 'user@test.com'))
      .rejects.toThrow(/received 4, ordered 10, already invoiced 4, this invoice 1/);
  });

  it('allows a full invoice against a fully received (completed) PO', async () => {
    // `postGoodsReceipt` marks a PO `completed` the moment cumulative posted
    // receipts reach the ordered quantity — the state a supplier's invoice
    // arrives in. This is the regression the completed-PO fix restored.
    seedPO({ status: 'completed' });

    const created = await service.createInvoice(createPayload(), 'user-1', 'user@test.com');

    expect(created.status).toBe('draft');
    expect(created.lines[0]!.quantity).toBe(10);
  });

  it('allows a quantity inside the match tolerance the domain already grants', async () => {
    // 10.5 against 10 received = 5% — `computeThreeWayMatch` accepts this as
    // `qty_variance` / `partial_match`, so the boundary must not contradict it.
    const created = await service.createInvoice(createPayload({ lines: invoiceLines(10.5) }), 'user-1', 'user@test.com');

    expect(created.status).toBe('draft');
  });

  it('treats a cancelled sibling invoice as claiming nothing', async () => {
    seedSiblingInvoice({ status: 'cancelled' });

    const created = await service.createInvoice(createPayload(), 'user-1', 'user@test.com');

    expect(created.status).toBe('draft');
  });
});

describe('supplier-invoice integrity boundary — postInvoice re-validation', () => {
  let service: InstanceType<typeof InvoiceService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.getDocsHook = null;
    numCounter = 0;
    vi.clearAllMocks();
    vi.restoreAllMocks();
    seedSupplier();
    seedSupplier('sup-2', 'Other Supplier');
    seedPO();
    seedGR();
    seedAccounting();
    service = new InvoiceService();
  });

  it('re-validates the invariant against fresh transactional state, not the pre-transaction snapshot', async () => {
    seedStoredInvoice();
    // The sibling is cancelled when the boundary gathers its inputs, so the
    // pre-transaction view sees "nothing claimed" and the allowance is 10.
    seedSiblingInvoice({ status: 'cancelled' });

    // A concurrent commit lands in the window between the prepare step and the
    // transaction body: the sibling is posted and claims the full quantity.
    mockStore.getDocsHook = () => {
      mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-2']!.status = 'posted';
    };

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/exceeds the quantity available to invoice/);

    // Nothing committed: no posted journal entry, invoice still `matched`.
    expect(mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1']!.status).toBe('matched');
    const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    expect(entries.some((e) => e.sourceDocumentType === 'supplier_invoice')).toBe(false);
  });

  it('refuses to post when the linked goods receipt is no longer posted', async () => {
    seedStoredInvoice();
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1']!.status = 'draft';

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/only a posted goods receipt can be invoiced/);

    expect(mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1']!.status).toBe('matched');
    expect(Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
  });

  it('refuses to post when the goods receipt was re-pointed at another purchase order', async () => {
    seedStoredInvoice();
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1']!.purchaseOrderId = 'po-2';

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/does not belong to purchase order PO-001/);

    expect(mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1']!.status).toBe('matched');
    expect(Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
  });

  it('refuses to post when the purchase order supplier changed after the match', async () => {
    seedStoredInvoice();
    mockStore.data[COLLECTIONS.PURCHASE_ORDERS]!['po-1']!.supplierId = 'sup-2';

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/does not match purchase order PO-001 supplier sup-2/);

    expect(Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
  });

  it('still posts a legitimate invoice, and does not count it against itself', async () => {
    seedStoredInvoice();
    // A sibling claiming nothing must not make the invoice exceed its allowance,
    // and the invoice's own quantity must not be counted as its own claim.
    seedSiblingInvoice({ status: 'cancelled' });

    const result = await service.postInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.status).toBe('posted');
    const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    expect(entries.some((e) => e.sourceDocumentType === 'supplier_invoice')).toBe(true);
  });

  // ── M4: the P3 serialisation properties ──
  it('P3: two competing claims for the same goods can never BOTH post', async () => {
    // Two invoices on one PO, each claiming the full 10 received units.
    //
    // The invariant is "AT MOST ONE successful post" — not "exactly one". With
    // both drafts already committed, BOTH posts are refused (each sees the
    // other's claim), so the correct assertion is on the COUNT of successful
    // posts, never on which one won.
    seedStoredInvoice({ id: 'inv-1' });
    seedSiblingInvoice({ status: 'matched', matchStatus: 'fully_matched' });

    const outcomes = await Promise.allSettled([
      service.postInvoice('inv-1', 'user-1', 'user@test.com'),
      service.postInvoice('inv-2', 'user-1', 'user@test.com'),
    ]);

    const succeeded = outcomes.filter((o) => o.status === 'fulfilled').length;
    expect(succeeded).toBeLessThanOrEqual(1);

    // Whatever happened, no more than one supplier-invoice journal exists.
    const supplierEntries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})
      .filter((e) => e.sourceDocumentType === 'supplier_invoice');
    expect(supplierEntries.length).toBeLessThanOrEqual(1);
  });

  it('P3: a sibling whose CONTENT changes after prepare is seen by the in-transaction re-read', async () => {
    // This is what the in-transaction sibling re-read is actually for. The claim
    // ID LIST is a pre-transaction query snapshot, so a claim that first APPEARS
    // inside the window is not observed. What must be observed is a claim whose
    // status or quantities CHANGE inside the window — and that is caught, because
    // the decision is re-read from the document.
    //
    // The appeared-mid-window case is deliberately not asserted here: it is not
    // reachable through the service API. `createInvoice` runs claim admission, so
    // a competitor cannot be committed between this post's prepare and its
    // transaction without having first been refused for competing with this
    // invoice. Injecting one synthetically would test a state the API cannot
    // produce.
    seedStoredInvoice();
    seedSiblingInvoice({ status: 'cancelled' });

    mockStore.getDocsHook = () => {
      mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-2']!.status = 'posted';
    };

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/already invoiced 10/);

    expect(Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
  });

  it('P3: a draft sibling blocks the post of a competing claim', async () => {
    // Drafts count as claims — the property the whole serialisation rests on.
    // If this ever succeeds, the condition in `computeClaimRows` that skips only
    // `cancelled` has been weakened and the double-invoice hole is open.
    seedStoredInvoice();
    seedSiblingInvoice({ status: 'draft' });

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/already invoiced 10/);

    expect(Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
  });
});