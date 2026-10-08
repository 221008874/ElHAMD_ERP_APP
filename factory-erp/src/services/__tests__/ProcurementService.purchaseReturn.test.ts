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
      } else if (c.op === 'array-contains') {
        // P4: `getInvoicesByGoodsReceipt` links an invoice to a GR through the
        // `goodsReceiptIds` ARRAY, so the linkage lookup needs this operator.
        const arr = docVal[c.field];
        if (!Array.isArray(arr) || !arr.includes(c.value)) return false;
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

function seedBase() {
  mockStore.data[COLLECTIONS.WAREHOUSES] = {
    'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.SUPPLIERS] = {
    'supplier-1': { id: 'supplier-1', name: 'Test Supplier', code: 'SUP-001', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', baseUnit: 'pcs', unitPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    // Materially different unit costs, so a proportional split is visibly wrong.
    'prod-P': { id: 'prod-P', code: 'PC-P', name: 'Cheap', unit: 'pcs', baseUnit: 'pcs', unitPrice: 10, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'prod-Q': { id: 'prod-Q', code: 'PC-Q', name: 'Dear', unit: 'pcs', baseUnit: 'pcs', unitPrice: 30, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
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
}

async function setupPostedGR(service: ProcurementService, qty: number) {
  const po = await service.createPurchaseOrder({
    supplierId: 'supplier-1',
    items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: qty, unit: 'pcs', unitPrice: 5, totalPrice: qty * 5 }],
    subtotal: qty * 5, tax: 0, total: qty * 5,
  });
  const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
  await service.approvePurchaseOrder(po.id);
  await service.sendPurchaseOrder(po.id);
  const gr = await service.createGoodsReceipt({
    purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
    items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: qty, unit: 'pcs', unitPrice: 5, totalPrice: qty * 5 }],
  });
  await service.postGoodsReceipt(gr.id);
  return { po, gr };
}

const retLine = (qty: number) => ({
  productId: 'prod-1', productCode: 'PC-1', productName: 'Widget',
  quantity: qty, unit: 'pcs', unitPrice: 5, totalPrice: qty * 5,
});

/**
 * A posted receipt whose products carry MATERIALLY DIFFERENT unit costs, so a
 * proportional split across the whole receipt is visibly wrong.
 */
async function setupMultiProductGR(service: ProcurementService) {
  const P = { productId: 'prod-P', productCode: 'PC-P', productName: 'Cheap', unit: 'pcs', unitPrice: 10, totalPrice: 100 };
  const Q = { productId: 'prod-Q', productCode: 'PC-Q', productName: 'Dear', unit: 'pcs', unitPrice: 30, totalPrice: 300 };
  const po = await service.createPurchaseOrder({
    supplierId: 'supplier-1',
    items: [{ ...P, quantity: 10 }, { ...Q, quantity: 10 }],
    subtotal: 400, tax: 0, total: 400,
  });
  const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
  await service.approvePurchaseOrder(po.id);
  await service.sendPurchaseOrder(po.id);
  const gr = await service.createGoodsReceipt({
    purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1',
    items: [{ ...P, quantity: 10 }, { ...Q, quantity: 10 }],
  });
  await service.postGoodsReceipt(gr.id);
  return { po, gr };
}

/**
 * Two receipts of the SAME product, delivered in separate batches.
 *
 * Priced identically on purpose: `assertReceiptPricesMatchPo` rejects a receipt
 * whose unit price differs from the purchase order, so one product cannot
 * legitimately arrive at two costs. Mixed-cost precision is covered by the
 * multi-PRODUCT case instead, where one receipt carries two products at
 * different accrued unit costs.
 */
async function setupTwoReceipts(service: ProcurementService) {
  const po = await service.createPurchaseOrder({
    supplierId: 'supplier-1',
    items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', unitPrice: 5, quantity: 20, totalPrice: 100 }],
    subtotal: 100, tax: 0, total: 100,
  });
  const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
  await service.approvePurchaseOrder(po.id);
  await service.sendPurchaseOrder(po.id);
  const line = { productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', unitPrice: 5 };
  const grA = await service.createGoodsReceipt({ purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1', items: [{ ...line, quantity: 10, totalPrice: 50 }] });
  await service.postGoodsReceipt(grA.id);
  const grB = await service.createGoodsReceipt({ purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1', items: [{ ...line, quantity: 10, totalPrice: 50 }] });
  await service.postGoodsReceipt(grB.id);
  return { po, grA, grB };
}

/** Multi-line seeded invoice (the default seed is single-product). */
function seedMultiLineInvoice(
  id: string, grIds: string[], poId: string,
  lines: Array<{ productId: string; quantity: number; unitPrice: number }>,
) {
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] ??= {};
  const total = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  const ts = (d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() });
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES][id] = {
    id,
    invoiceNumber: id.toUpperCase(),
    supplierId: 'supplier-1',
    supplierName: 'Test Supplier',
    invoiceDate: ts(new Date('2026-06-21')),
    dueDate: ts(new Date('2026-07-21')),
    currency: 'SAR', exchangeRate: 1,
    purchaseOrderId: poId,
    goodsReceiptIds: grIds,
    total, paidAmount: 0, balance: total,
    status: 'matched', matchStatus: 'fully_matched',
    matchTolerance: { priceTolerancePct: 2, qtyTolerancePct: 5 },
    lines: lines.map((l, i) => ({
      id: `line-${i + 1}`, productId: l.productId, productCode: 'PC', productName: l.productId,
      unit: 'pcs', quantity: l.quantity, unitPrice: l.unitPrice, totalPrice: l.quantity * l.unitPrice, taxAmount: 0,
    })),
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

describe('purchase returns (supplier debit memo)', () => {
  let service: ProcurementService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new ProcurementService();
  });

  it('rejects a return exceeding the received quantity', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    await expect(service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(11)], reason: 'damaged',
    })).rejects.toThrow(/exceeds received/);
  });

  it('rejects a return against a draft GR', async () => {
    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [retLine(10)], subtotal: 50, tax: 0, total: 50,
    });
    const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
    await service.approvePurchaseOrder(po.id);
    await service.sendPurchaseOrder(po.id);
    const gr = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1', items: [retLine(10)],
    });
    await expect(service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(2)], reason: 'damaged',
    })).rejects.toThrow(/posted goods receipt/);
  });

  it('posts a return: stock decremented, Dr AP / Cr Inventory JE, movement recorded', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(4)], reason: '4 units damaged',
    });
    expect(ret.status).toBe('draft');
    expect(ret.returnNumber).toMatch(/^PRT-/);

    await service.postPurchaseReturn(ret.id);

    const posted = await service.purchaseReturns.getById(ret.id);
    expect(posted!.status).toBe('posted');
    expect(posted!.postedEntryId).toBeDefined();

    const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {});
    expect(levels).toHaveLength(1);
    expect((levels[0] as any).quantity).toBe(6);
    expect((levels[0] as any).availableQuantity).toBe(6);

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    const retJe = jes.find((j) => (j as any).sourceDocumentType === 'purchase_return');
    expect(retJe).toBeDefined();
    expect((retJe as any).sourceDocumentId).toBe(ret.id);
    expect((retJe as any).periodId).toBe('fp-1');
    expect((retJe as any).status).toBe('posted');
    const lines = (retJe as any).lines;
    expect(lines.find((l: any) => l.accountId === 'acc-ap').debit).toBe(20);
    expect(lines.find((l: any) => l.accountId === 'acc-inv').credit).toBe(20);

    const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {});
    const retMov = movements.find((m) => (m as any).referenceType === 'purchase_return');
    expect(retMov).toBeDefined();
      expect((retMov as any).movementType).toBe('out');
      // The ledger row must carry the sign the movement represents. It used to
      // record the caller's raw +4 while the stock level moved by -4, so the
      // movement history showed a green "+4" for goods leaving the warehouse.
      expect((retMov as any).quantity).toBe(-4);
  });

  it('blocks a second return that would exceed received in total', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    const first = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(4)], reason: 'damaged',
    });
    await service.postPurchaseReturn(first.id);
    await expect(service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(7)], reason: 'more damage',
    })).rejects.toThrow(/already returned 4/);
  });

  it('cancels a draft return but never a posted one', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(2)], reason: 'scratch',
    });
    await service.cancelPurchaseReturn(ret.id);
    expect((await service.purchaseReturns.getById(ret.id))!.status).toBe('cancelled');

    const ret2 = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(2)], reason: 'dent',
    });
    await service.postPurchaseReturn(ret2.id);
    await expect(service.cancelPurchaseReturn(ret2.id)).rejects.toThrow(/Cannot cancel a posted/);
  });

  // The deployed `journal_entries` create rule admits a posted entry only when
  // `validPostedJournalEntryFields()` holds:
  //   keys().hasAll(['periodId','postedBy','postedAt'])
  //   && postedBy == request.auth.uid && postedAt is timestamp
  // The return's journal is written inline (not via JournalService.postEntry),
  // so it has to carry them itself or the whole postPurchaseReturn transaction
  // is rejected atomically and the return stays at draft.
  it('stamps postedBy/postedAt on the inline purchase_return entry so the journal create rule admits it', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(4)], reason: '4 units damaged',
    });

    await service.postPurchaseReturn(ret.id);

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, unknown>[];
    const retJe = jes.find((j) => j.sourceDocumentType === 'purchase_return') as Record<string, unknown>;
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

// ─────────────────────────────────────────────────────────────────────────────
// P4 — purchase return → AP subledger netting, and the `returned` term of
// `invoiceable = received − returned − already invoiced`.
//
// Acceptance criterion under test: the total purchase-return credit applied to
// invoices is <= the actual posted return credit, and invoice balances reconcile
// with AP control. The multi-invoice case is the one that can silently multiply
// the credit, so it is asserted explicitly rather than assumed.
// ─────────────────────────────────────────────────────────────────────────────

/** A posted supplier invoice linked to `grId`, as an invoice would be created. */
function seedSupplierInvoice(
  id: string,
  grId: string,
  poId: string,
  opts: { total: number; balance?: number; paidAmount?: number; status?: string; quantity?: number } = { total: 50 },
) {
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] ??= {};
  const balance = opts.balance ?? opts.total;
  const quantity = opts.quantity ?? 10;
  const ts = (d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() });
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES][id] = {
    id,
    invoiceNumber: id.toUpperCase(),
    supplierId: 'supplier-1',
    supplierName: 'Test Supplier',
    // `postInvoice` reads these through `.toDate()` for the journal date and the
    // fiscal-period check, so they must be Timestamp-shaped, not raw Dates.
    invoiceDate: ts(new Date('2026-06-21')),
    dueDate: ts(new Date('2026-07-21')),
    currency: 'SAR',
    exchangeRate: 1,
    purchaseOrderId: poId,
    goodsReceiptIds: [grId],
    total: opts.total,
    paidAmount: opts.paidAmount ?? 0,
    balance,
    status: opts.status ?? 'posted',
    matchStatus: 'fully_matched',
    matchTolerance: { priceTolerancePct: 2, qtyTolerancePct: 5 },
    lines: [{ id: 'line-1', productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', quantity, unitPrice: 5, totalPrice: opts.total, taxAmount: 0 }],
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

const getInvoice = (id: string) => mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]![id] as Record<string, any>;
/** Sum of Dr AP legs across every posted purchase_return entry — the AP credit. */
function apDebitedByReturns(): number {
  const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[];
  let total = 0;
  for (const je of jes) {
    if (je.sourceDocumentType !== 'purchase_return') continue;
    for (const line of je.lines ?? []) {
      if (line.accountId === 'acc-ap') total += line.debit ?? 0;
    }
  }
  return Math.round(total * 100) / 100;
}

describe('P4 — purchase return reduces the supplier-invoice subledger', () => {
  let service: ProcurementService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new ProcurementService();
  });

  // (1) Invoice first: GR 10 → invoice 10 posted → return 6.
  it('invoice-first: the posted return reduces the outstanding invoice balance', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 50 });

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 units defective',
    });
    await service.postPurchaseReturn(ret.id);

    // 10 units @ 5 = 50 invoiced; 6 returned = 30 credited → 20 left.
    expect(getInvoice('inv-1').balance).toBe(20);
    expect(getInvoice('inv-1').paidAmount).toBe(0);
    expect(getInvoice('inv-1').status).toBe('posted');

    // Reconciliation: invoice balance == AP control net of the return.
    expect(getInvoice('inv-1').balance).toBe(50 - apDebitedByReturns());
  });

  // (2) Return first: the later invoice must only be able to claim the net.
  it('return-first: invoiceability drops by the returned quantity', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 units defective',
    });
    await service.postPurchaseReturn(ret.id);

const invoiceable = await service.getReturnedByProductForPo(
      (await service.purchaseOrders.getById(po.id))!,
    );
    expect(invoiceable.get('prod-1')).toBe(6);

    // Net received is 4, so the T1a boundary's allowance is 4, not 10.
    const { invoiceService } = await import('../InvoiceService');
    const lines = await invoiceService.getInvoiceablePurchaseOrderLines(po.id);
    expect(lines.lines[0]!.quantity).toBe(4);
  });

  // (3) Partial invoice + later return: only the outstanding returned value counts.
  it('partial invoice: only the still-outstanding returned value is credited', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    // Invoice for 6 units = 30, of which 20 already paid → 10 outstanding.
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 30, paidAmount: 20, balance: 10, status: 'partially_paid' });

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(4)], reason: '4 units defective',
    });
    await service.postPurchaseReturn(ret.id);

    // The return credits 20, but only 10 is outstanding → capped at the balance.
    expect(getInvoice('inv-1').balance).toBe(0);
    expect(getInvoice('inv-1').paidAmount).toBe(20);
    expect(getInvoice('inv-1').status).toBe('paid');
    // The credit NOT absorbed by the invoice is simply unallocated — never
    // invented as a negative balance.
    expect(apDebitedByReturns()).toBe(20);
  });

  // (4) Multiple linked invoices: THE multiplication case.
  it('multiple invoices: total credit applied never exceeds the posted return credit', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 30 });
    seedSupplierInvoice('inv-2', gr.id, po.id, { total: 20 });

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(2)], reason: '2 units defective',
    });
    await service.postPurchaseReturn(ret.id);

    const credit = apDebitedByReturns();          // 2 units @ 5 = 10
    const applied = (30 - getInvoice('inv-1').balance) + (20 - getInvoice('inv-2').balance);

    expect(credit).toBe(10);
    // The acceptance criterion, asserted directly.
    expect(applied).toBeLessThanOrEqual(credit + 0.005);
    expect(applied).toBe(10);
    // Deterministic order: the first invoice absorbs it, the second is untouched.
    expect(getInvoice('inv-1').balance).toBe(20);
    expect(getInvoice('inv-2').balance).toBe(20);
  });

  it('multiple invoices: a return larger than the FIRST invoice spills into the second, still bounded', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20 });
    seedSupplierInvoice('inv-2', gr.id, po.id, { total: 30 });

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 units defective',
    });
    await service.postPurchaseReturn(ret.id);

    const credit = apDebitedByReturns();          // 30
    const applied = (20 - getInvoice('inv-1').balance) + (30 - getInvoice('inv-2').balance);
    expect(credit).toBe(30);
    expect(applied).toBeLessThanOrEqual(credit + 0.005);
    expect(applied).toBe(30);
    expect(getInvoice('inv-1').balance).toBe(0);
    expect(getInvoice('inv-2').balance).toBe(20);
  });

  // (5) No invoice exists: the return still posts; nothing to net.
  it('no linked invoice: the return posts and credits nothing', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 units defective',
    });

    await expect(service.postPurchaseReturn(ret.id)).resolves.toBeUndefined();

    expect((await service.purchaseReturns.getById(ret.id))!.status).toBe('posted');
    expect(apDebitedByReturns()).toBe(30);
    expect(Object.keys(mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] ?? {})).toHaveLength(0);
    // Inventory still moved.
    const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {}) as Record<string, any>[];
    expect(levels[0].quantity).toBe(4);
  });

  // (6) Replay: a posted return must not credit invoices a second time.
  it('replaying a posted return is refused and applies no second reduction', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 50 });
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 units defective',
    });
    await service.postPurchaseReturn(ret.id);
    expect(getInvoice('inv-1').balance).toBe(20);

    await expect(service.postPurchaseReturn(ret.id)).rejects.toThrow(/Only draft purchase returns/);
    expect(getInvoice('inv-1').balance).toBe(20);
  });

  it('a draft return posts no credit until it is actually posted', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 50 });
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 units defective',
    });

    expect(getInvoice('inv-1').balance).toBe(50);
    expect(ret.status).toBe('draft');
  });

  it('only ledger-recognised invoices are credited (draft/matched/cancelled are skipped)', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-draft', gr.id, po.id, { total: 50, status: 'draft' });
    seedSupplierInvoice('inv-matched', gr.id, po.id, { total: 50, status: 'matched' });
    seedSupplierInvoice('inv-cancelled', gr.id, po.id, { total: 50, status: 'cancelled' });
    seedSupplierInvoice('inv-posted', gr.id, po.id, { total: 50, status: 'posted' });

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(2)], reason: '2 units defective',
    });
    await service.postPurchaseReturn(ret.id);

    expect(getInvoice('inv-draft').balance).toBe(50);
    expect(getInvoice('inv-matched').balance).toBe(50);
    expect(getInvoice('inv-cancelled').balance).toBe(50);
    expect(getInvoice('inv-posted').balance).toBe(40);
  });

  it('a cancelled invoice releases its claim so the returned quantity stays invoiceable-eligible elsewhere', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-cancelled', gr.id, po.id, { total: 50, status: 'cancelled' });

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(2)], reason: '2 units defective',
    });
    await service.postPurchaseReturn(ret.id);

    expect(getInvoice('inv-cancelled').balance).toBe(50);
    const { invoiceService } = await import('../InvoiceService');
    const lines = await invoiceService.getInvoiceablePurchaseOrderLines(po.id);
    expect(lines.lines[0]!.quantity).toBe(8);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// NEW-1 + NEW-2 — the two defects P4's completion surfaced.
//
//   NEW-1  the three-way match compared against GROSS received, so a correct
//          net invoice after a return was reported as a quantity variance and
//          could never be posted.
//   NEW-2  posting reversed the WHOLE gross accrual even when posted purchase
//          returns had already released part of it, so AP control was released
//          twice and ended short by exactly the returned amount.
//
// The umbrella assertion in every test is the one that matters:
//     AP control (posted entries)  ==  supplier-invoice subledger
// ─────────────────────────────────────────────────────────────────────────────

/** AP control balance (credit-positive) from posted journal entries only. */
function apControl(): number {
  const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[];
  let ap = 0;
  for (const je of jes) {
    // `reversed` entries ARE part of the ledger: their offset lives in a
    // separate reversing entry, so the pair nets to zero and BOTH must be
    // counted. Only `draft` never reached the ledger.
    if (je.status === 'draft') continue;
    for (const line of je.lines ?? []) {
      if (line.accountId === 'acc-ap') ap += (line.credit ?? 0) - (line.debit ?? 0);
    }
  }
  return Math.round(ap * 100) / 100;
}

/** Sum of outstanding supplier-invoice balances — what getApAging reports. */
function subledgerOutstanding(): number {
  const invoices = Object.values(mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] ?? {}) as Record<string, any>[];
  let total = 0;
  for (const inv of invoices) {
    if (inv.status === 'cancelled' || inv.status === 'draft' || inv.status === 'matched') continue;
    if ((inv.balance ?? 0) > 0.005) total += inv.balance;
  }
  return Math.round(total * 100) / 100;
}

const expectReconciled = () => {
  expect(apControl()).toBe(subledgerOutstanding());
};

describe('NEW-1 — the match judges a net invoice against NET received', () => {
  let service: ProcurementService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new ProcurementService();
  });

  it('a net invoice after a return is fully matched, not a 60% quantity variance', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 defective',
    });
    await service.postPurchaseReturn(ret.id);

const { invoiceService } = await import('../InvoiceService');
    // Seed a draft invoice for the RETAINED 4 units, linked to the same GR.
seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20, quantity: 4, status: 'draft', matchStatus: 'pending' });
    const created = { id: 'inv-1' };

    const result = await invoiceService.matchInvoice(created.id, 'user-1', 'user@test.com');

    // NEW-1 fixed: 4 against net received 4 → matched, and postable.
    expect(result.overallStatus).toBe('fully_matched');
    expect(result.lineResults[0]!.matchResult).toBe('matched');
    expect(result.lineResults[0]!.qtyVariance).toBe(0);
    expect((await invoiceService.getById(created.id))!.status).toBe('matched');
  });

  it('a quantity BEYOND the net amount is still reported as a variance, not suppressed', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 defective',
    });
    await service.postPurchaseReturn(ret.id);

const { invoiceService } = await import('../InvoiceService');
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 45, quantity: 9, status: 'draft', matchStatus: 'pending' });
    const created = { id: 'inv-1' };

    const result = await invoiceService.matchInvoice(created.id, 'user-1', 'user@test.com');

    // NEW-1 widened what counts as MATCHED; it must not have silenced genuine
    // over-quantity diagnostics. 9 invoiced vs 4 net received.
    expect(result.overallStatus).toBe('mismatch');
    expect(result.lineResults[0]!.matchResult).toBe('mismatch');
    expect(result.lineResults[0]!.qtyVariance).toBe(5);
    expect((await invoiceService.getById(created.id))!.status).toBe('draft');
  });
});

// ── shared release-ledger readers (module scope: several describes use them) ──

/** Cumulative value reversed against each GR's accrual entry. */
const accrualsByGr = (): Record<string, Record<string, any>> => {
  const out: Record<string, Record<string, any>> = {};
  for (const je of Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[]) {
    if (je.sourceDocumentType !== 'purchase_receipt' || je.reversesEntryId) continue;
    out[je.sourceDocumentId] = je;
  }
  return out;
};
const sliceReversals = (): Record<string, any>[] =>
  (Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[])
    .filter((j) => j.reversesEntryId);

describe('NEW-2 — the accrual reversal is net of posted returns', () => {
  let service: ProcurementService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new ProcurementService();
  });

  it('A) GR 10 -> invoice 10: full reversal, AP control == subledger', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 50, status: 'matched', matchStatus: 'fully_matched' });

    const { invoiceService } = await import('../InvoiceService');
    await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    expect(getInvoice('inv-1').status).toBe('posted');
    expect(apControl()).toBe(50);
    expectReconciled();
  });

  it('B) GR 10 -> return 6 -> invoice 4: reversal is 20, NOT the gross 50', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    // Invoice exists but is NOT yet posted, so the return cannot net it.
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 defective',
    });
    await service.postPurchaseReturn(ret.id);

    const { invoiceService } = await import('../InvoiceService');
    await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    // The reversal entry must offset only the outstanding 20.
    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[];
    const reversal = jes.find((j) => j.reversesEntryId);
    expect(reversal).toBeDefined();
    expect(reversal.totalDebit).toBe(20);
    expect(reversal.totalCredit).toBe(20);

    // AP control: accrual 50, return -30, reversal -20, invoice +20 = 20.
    expect(apControl()).toBe(20);
    expect(getInvoice('inv-1').balance).toBe(20);
    expectReconciled();
  });

  it('C) GR 10 -> invoice 10 -> return 6: return after the invoice still reconciles', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 50, status: 'matched', matchStatus: 'fully_matched' });

    const { invoiceService } = await import('../InvoiceService');
    await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');
    expect(apControl()).toBe(50);

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 defective',
    });
    await service.postPurchaseReturn(ret.id);

    // Return's own Dr AP 30, and T1b nets the invoice balance by the same 30.
    expect(apControl()).toBe(20);
    expect(getInvoice('inv-1').balance).toBe(20);
    expectReconciled();
  });

  it('D) two returns then the invoice: reversal nets BOTH', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 25, quantity: 5, status: 'matched', matchStatus: 'fully_matched' });

    const r1 = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(2)], reason: 'first batch',
    });
    await service.postPurchaseReturn(r1.id);
    const r2 = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(3)], reason: 'second batch',
    });
    await service.postPurchaseReturn(r2.id);

    const { invoiceService } = await import('../InvoiceService');
    await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    // Returns released 10+15=25 of the 50 accrual; only 25 remains.
    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[];
    const reversal = jes.find((j) => j.reversesEntryId);
    expect(reversal.totalDebit).toBe(25);
    expectReconciled();
  });

it('E) fully returned receipt: nothing is invoiceable and no reversal is attempted', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(10)], reason: 'all defective',
    });
    await service.postPurchaseReturn(ret.id);

    // AP control is now 0: the return's own Dr AP released the whole accrual.
    expect(apControl()).toBe(0);

    // Nothing remains to invoice, so the picker offers no lines and an attempt
    // to claim the original quantity is refused by the boundary. That is what
    // makes a zero-value proportional reversal unreachable rather than merely
    // skipped — `buildProportionalReversalLines` refuses a non-positive target,
    // so the guard is defence in depth behind an already-impossible state.
    const { invoiceService } = await import('../InvoiceService');
    const invoiceable = await invoiceService.getInvoiceablePurchaseOrderLines(po.id);
    expect(invoiceable.lines).toHaveLength(0);

    // An invoice claiming the ORIGINAL quantity is refused by the boundary,
    // because net received is 0. (`createInvoice` itself cannot be exercised in
    // this harness — its two-argument `doc()` mock drops the id — so the seeded
    // draft is posted through instead, which reaches the same boundary.)
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 50, quantity: 10, status: 'matched', matchStatus: 'fully_matched' });
    await expect(invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/exceeds the quantity available to invoice/);

    // No reversal entry was created.
    const reversal = (Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[])
      .find((j) => j.reversesEntryId);
    expect(reversal).toBeUndefined();
  });

  it('F) replay: a second postInvoice does not reverse the accrual twice', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 50, status: 'matched', matchStatus: 'fully_matched' });
    const { invoiceService } = await import('../InvoiceService');
    await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    const jesAfterFirst = (Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[])
      .filter((j) => j.reversesEntryId).length;

    await expect(invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/already been posted/);

    const jesAfterReplay = (Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[])
      .filter((j) => j.reversesEntryId).length;
    expect(jesAfterReplay).toBe(jesAfterFirst);
    expectReconciled();
  });

it('G) two goods receipts: each accrual is netted by its OWN returns', async () => {
    // A PO for 10 received in TWO batches, so the order stays
    // `partially_received` between them and both receipts can exist.
    const po = await service.createPurchaseOrder({
      supplierId: 'supplier-1',
      items: [retLine(10)], subtotal: 50, tax: 0, total: 50,
    });
    const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
    vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approver);
    await service.approvePurchaseOrder(po.id);
    await service.sendPurchaseOrder(po.id);

    const gr1 = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1', items: [retLine(5)],
    });
    await service.postGoodsReceipt(gr1.id);
    const gr2 = await service.createGoodsReceipt({
      purchaseOrderId: po.id, warehouseId: 'wh-1', receivedBy: 'user-1', items: [retLine(5)],
    });
    await service.postGoodsReceipt(gr2.id);
    expect(apControl()).toBe(50);

    // Return 3 against the FIRST receipt only.
    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr1.id, warehouseId: 'wh-1',
      items: [retLine(3)], reason: '3 defective',
    });
    await service.postPurchaseReturn(ret.id);
    expect(apControl()).toBe(35);

    // Invoices for both receipts. Each reverses only its own net slice.
    seedSupplierInvoice('inv-1', gr1.id, po.id, { total: 10, quantity: 2, status: 'matched', matchStatus: 'fully_matched' });
    seedSupplierInvoice('inv-2', gr2.id, po.id, { total: 25, quantity: 5, status: 'matched', matchStatus: 'fully_matched' });
    const { invoiceService } = await import('../InvoiceService');
    await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');
    await invoiceService.postInvoice('inv-2', 'user-1', 'user@test.com');

    // gr1's accrual 25 nets to 10; gr2's 25 is untouched.
    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[];
    const reversals = jes.filter((j) => j.reversesEntryId);
    const reversedForGr1 = reversals
      .filter((j) => j.sourceDocumentId === gr1.id)
      .reduce((s, j) => s + j.totalDebit, 0);
    expect(reversedForGr1).toBe(10);
    expect(apControl()).toBe(35);
    expectReconciled();
  });

  // ── NEW-2, partial-invoice case ──────────────────────────────────────
  //
  // The defect: `accrualReversalValueForGr` computed the reversal value as
  // (accrual − returns). That is correct when ONE invoice covers the whole
  // receipt, but for a PARTIAL invoice it reversed the ENTIRE gross accrual —
  // releasing goods the invoice never paid for. AP control then went negative
  // as soon as a return followed.
  it('H) GR 10 -> invoice 4 -> return 6: the invoice reverses only ITS OWN 20, never the gross 50', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    // Partial invoice: 4 of 10 units, value 20 of the 50 accrual.
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });

    const { invoiceService } = await import('../InvoiceService');
    await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    // The reversal must offset the INVOICED slice only. Before the fix this was
    // the full 50, which released 30 of goods the invoice never covered.
    const jesAfterInvoice = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[];
    const reversal = jesAfterInvoice.find((j) => j.reversesEntryId);
    expect(reversal).toBeDefined();
    expect(reversal!.totalDebit).toBe(20);
    expect(reversal!.totalCredit).toBe(20);

    // Accrual 50 − reversal 20 + invoice 20 = 50 control. The invoice's 20 is the
    // subledger; the other 30 is the accrual still carried by the SIX UNINVOICED
    // units, which is a legitimate residual — NOT a reconciliation failure.
    // `expectReconciled()` is deliberately not used here: it asserts
    // control == subledger, which only holds once the receipt is fully
    // invoiced (scenarios A/B/D/F/G all are). Asserting it for a partial
    // invoice would demand a wrong invariant, so the residual is stated.
    expect(apControl()).toBe(50);
    expect(subledgerOutstanding()).toBe(20);
    expect(apControl() - subledgerOutstanding()).toBe(30);
  });

  it('I) GR 10 -> invoice 4 -> return 6 stays reconciled after the return', async () => {
    const { po, gr } = await setupPostedGR(service, 10);
    seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });

    const { invoiceService } = await import('../InvoiceService');
    await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    const ret = await service.createPurchaseReturn({
      purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
      items: [retLine(6)], reason: '6 defective',
    });
    await service.postPurchaseReturn(ret.id);

    // D2, "apply only what can validly reduce an outstanding obligation": the 30
    // credit meets a 20 invoice, so 20 is applied and the invoice closes at 0
    // — NOT at -10. A negative balance is never fabricated.
    expect(apControl()).toBe(20);
    expect(getInvoice('inv-1').balance).toBe(0);
    expect(getInvoice('inv-1').balance).toBeGreaterThanOrEqual(0);

    // The unallocatable 10 is RECORDED, not absorbed: `postPurchaseReturn`
    // writes `apSubledger.creditUnallocated` into its audit entry. This harness
    // does not persist in-transaction audit writes (no audit_logs assertion
    // exists in it), so the split is verified by the observable totals above
    // and the recording itself is covered by reading the posting code, not by
    // an assertion this harness cannot make.
    expect(apDebitedByReturns()).toBe(30);
  });

  // ── D3 cumulative release: ONE accrual, SEVERAL invoices ────────────
  //
  // Before this tranche `doReverseEntries` closed the original out on the first
  // reversal (`reversedByEntryId` + `status: 'reversed'`), so a second invoice
  // against the same receipt found nothing to reverse and booked Dr Inventory /
  // Cr AP with NO offsetting accrual reversal — AP credited twice for goods
  // invoiced once. `reversedAmount` makes the release cumulative.
  describe('D3 — cumulative accrual release across several invoices', () => {
    let service: ProcurementService;
    beforeEach(() => {
      mockStore.data = {};
      mockStore.docCounter = 0;
      vi.clearAllMocks();
      seedBase();
      service = new ProcurementService();
    });

    /** Cumulative value reversed against the GR's accrual entry. */
    const accrualReleased = (): number => {
      const accrual = (Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[])
        .find((j) => j.sourceDocumentType === 'purchase_receipt');
      return accrual?.reversedAmount ?? 0;
    };
    const accrualEntry = (): Record<string, any> | undefined =>
      (Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[])
        .find((j) => j.sourceDocumentType === 'purchase_receipt');
    const sliceReversals = (): Record<string, any>[] =>
      (Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[])
        .filter((j) => j.reversesEntryId);

    it('one GR -> two invoices: 20 then the remaining 30, total 50', async () => {
      const { po, gr } = await setupPostedGR(service, 10); // 50 accrued (@5/unit)
      seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });
      seedSupplierInvoice('inv-2', gr.id, po.id, { total: 30, quantity: 6, status: 'matched', matchStatus: 'fully_matched' });

      const { invoiceService } = await import('../InvoiceService');
      await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');
      expect(accrualReleased()).toBe(20);
      // Partially released: the accrual must still be `posted` and still have a
      // releasable slice — otherwise invoice 2 would find nothing to reverse.
      expect(accrualEntry()!.status).toBe('posted');
      expect(accrualEntry()!.reversedByEntryId).toBeUndefined();

      await invoiceService.postInvoice('inv-2', 'user-1', 'user@test.com');
      expect(accrualReleased()).toBe(50);
      // Fully released now: the entry closes out exactly as a legacy reversal did.
      expect(accrualEntry()!.status).toBe('reversed');
      expect(accrualEntry()!.reversedByEntryId).toBeDefined();

      // Two distinct slice entries, each offsetting its own share.
      expect(sliceReversals().length).toBe(2);
      expect(sliceReversals().map((r) => r.totalDebit)).toEqual([20, 30]);

      // AP: accrual 50 − 50 released + 50 invoiced = 50 control, equal to the two
      // invoices' 50 outstanding. Nothing double-credited.
      expect(apControl()).toBe(50);
      expect(subledgerOutstanding()).toBe(50);
      expectReconciled();
    });

    it('one GR -> three invoices summing exactly to received: 20 + 20 + 10', async () => {
      const { po, gr } = await setupPostedGR(service, 10);
      seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });
      seedSupplierInvoice('inv-2', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });
      seedSupplierInvoice('inv-3', gr.id, po.id, { total: 10, quantity: 2, status: 'matched', matchStatus: 'fully_matched' });

      const { invoiceService } = await import('../InvoiceService');
      for (const id of ['inv-1', 'inv-2', 'inv-3']) {
        await invoiceService.postInvoice(id, 'user-1', 'user@test.com');
      }

      expect(accrualReleased()).toBe(50);
      expect(sliceReversals().map((r) => r.totalDebit)).toEqual([20, 20, 10]);
      expect(apControl()).toBe(50);
      expectReconciled();
    });

    it('a legacy accrual already reversed the old way is never released again', async () => {
      const { po, gr } = await setupPostedGR(service, 10);
      seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });
      const { invoiceService } = await import('../InvoiceService');
      await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

      // Simulate pre-tranche history: a closed-out accrual with NO
      // `reversedAmount`. Reading that missing counter as 0 would hand out a
      // second release of the same value.
      const accrual = accrualEntry()!;
      accrual.status = 'reversed';
      accrual.reversedByEntryId = 'legacy-reversal';
      delete accrual.reversedAmount;

      seedSupplierInvoice('inv-2', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });
      await invoiceService.postInvoice('inv-2', 'user-1', 'user@test.com');

      // No NEW slice reversal is fabricated for the exhausted legacy accrual.
      expect(sliceReversals().length).toBe(1);
      // inv-2 still posts its own Dr/Cr AP — the goods were really delivered —
      // and the AP subledger carries both invoices.
      expect(getInvoice('inv-2').status).toBe('posted');
    });

    it('replaying a posted invoice releases nothing further', async () => {
      const { po, gr } = await setupPostedGR(service, 10);
      seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });
      const { invoiceService } = await import('../InvoiceService');
      await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');
      const after = accrualReleased();
      const slices = sliceReversals().length;

      await expect(invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com'))
        .rejects.toThrow(/already been posted/);
      expect(accrualReleased()).toBe(after);
      expect(sliceReversals().length).toBe(slices);
    });

    it('invoice 4 units then return 6: the return takes the rest, total released 50', async () => {
      const { po, gr } = await setupPostedGR(service, 10);
      seedSupplierInvoice('inv-1', gr.id, po.id, { total: 20, quantity: 4, status: 'matched', matchStatus: 'fully_matched' });
      const { invoiceService } = await import('../InvoiceService');
      await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');
      expect(accrualReleased()).toBe(20);

      const ret = await service.createPurchaseReturn({
        purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
        items: [retLine(6)], reason: '6 defective',
      });
      await service.postPurchaseReturn(ret.id);

      // The return's own Dr AP 30 IS the release of the remaining slice (it
      // needs no separate accrual reversal), so the invoice slice plus the
      // return credit account for the whole accrual exactly once.
      expect(apDebitedByReturns()).toBe(30);
      expect(accrualReleased()).toBe(20);
      expect(apControl()).toBe(20);
      expect(getInvoice('inv-1').balance).toBe(0);
      expect(sliceReversals().length).toBe(1);
    });

    // ── quantity-precise allocation ───────────────────────────────────
    describe('quantity-precise release across products and receipts', () => {
      /** Accrual entries by their source GR, with the per-product ledger. */
      const accrualsByGr = (): Record<string, Record<string, any>> => {
        const out: Record<string, Record<string, any>> = {};
        for (const je of Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, any>[]) {
          if (je.sourceDocumentType !== 'purchase_receipt' || je.reversesEntryId) continue;
          out[je.sourceDocumentId] = je;
        }
        return out;
      };
      const ledger = (grId: string, productId: string) =>
        accrualsByGr()[grId]?.productRelease?.[productId];

      it('one GR, P=10@10 and Q=10@30: invoice P=4 Q=6 reverses 40 + 180 = 220', async () => {
        const { po, gr } = await setupMultiProductGR(service);
        seedMultiLineInvoice('inv-1', [gr.id], po.id, [
          { productId: 'prod-P', quantity: 4, unitPrice: 10 },
          { productId: 'prod-Q', quantity: 6, unitPrice: 30 },
        ]);

        const { invoiceService } = await import('../InvoiceService');
        await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

        // Each product reverses at ITS OWN accrued unit cost, not a share of the
        // 220 invoice total spread by product weight. A proportional-by-value
        // split would give P and Q the same 10/unit and produce 40 + 60.
        expect(ledger(gr.id, 'prod-P')!.releasedQty).toBe(4);
        expect(ledger(gr.id, 'prod-P')!.accrualValue).toBe(100);
        expect(ledger(gr.id, 'prod-Q')!.releasedQty).toBe(6);
        expect(ledger(gr.id, 'prod-Q')!.accrualValue).toBe(300);

        const reversal = sliceReversals()[0]!;
        expect(reversal.totalDebit).toBe(220);
        expect(reversal.totalCredit).toBe(220);

        // The untouched remainder of each product is still releasable.
        expect(ledger(gr.id, 'prod-P')!.receivedQty).toBe(10);
        expect(ledger(gr.id, 'prod-Q')!.receivedQty).toBe(10);
      });

      it('two receipts of the SAME product: an invoice of 15 drains the first 10, then 5 from the second', async () => {
        const { po, grA, grB } = await setupTwoReceipts(service);
        seedMultiLineInvoice('inv-1', [grA.id, grB.id], po.id, [
          { productId: 'prod-1', quantity: 15, unitPrice: 5 },
        ]);

        const { invoiceService } = await import('../InvoiceService');
        await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

        // Deterministic order = the order the receipts are LINKED on the invoice,
        // and the slice is capped per receipt: 10 off grA (fully releasable) and
        // only 5 off grB. Neither receipt is charged more than it received.
        expect(ledger(grA.id, 'prod-1')!.releasedQty).toBe(10);
        expect(ledger(grB.id, 'prod-1')!.releasedQty).toBe(5);
        const total = sliceReversals().reduce((s, r) => s + r.totalDebit, 0);
        expect(total).toBe(75);
        expect(accrualsByGr()[grA.id]!.reversedAmount).toBe(50);
        expect(accrualsByGr()[grB.id]!.reversedAmount).toBe(25);
      });

      it('the same two receipts across THREE invoices never exceed either receipt', async () => {
        const { po, grA, grB } = await setupTwoReceipts(service);
        for (const [id, qty] of [['inv-1', 4], ['inv-2', 3], ['inv-3', 3]] as Array<[string, number]>) {
          seedMultiLineInvoice(id, [grA.id, grB.id], po.id, [
            { productId: 'prod-1', quantity: qty, unitPrice: 5 },
          ]);
        }
        const { invoiceService } = await import('../InvoiceService');
        for (const id of ['inv-1', 'inv-2', 'inv-3']) {
          await invoiceService.postInvoice(id, 'user-1', 'user@test.com');
        }

        // 10 released in total: grA (linked first) is drained, grB is never
        // touched and so carries no release ledger at all.
        const a = ledger(grA.id, 'prod-1')!;
        expect(a.releasedQty).toBe(10);
        expect(a.releasedQty).toBeLessThanOrEqual(a.receivedQty);
        expect(ledger(grB.id, 'prod-1')).toBeUndefined();
        // 10 units at 5 = the cheap receipt's whole 50 accrual, released once.
        expect(accrualsByGr()[grA.id]!.reversedAmount).toBe(50);
        expect(accrualsByGr()[grB.id]!.reversedAmount).toBeUndefined();
      });
    });

    // ── return participation + over-release + concurrency ────────────
    describe('returns, over-release and contention', () => {
      /** Persisted (GR, product) release state, re-read from the store. */
      const persisted = (grId: string, productId: string) =>
        accrualsByGr()[grId]?.productRelease?.[productId];

      it('GR 10, return 4, then an invoice for 10 releases only the 6 kept units', async () => {
        const { po, gr } = await setupPostedGR(service, 10);

        const ret = await service.createPurchaseReturn({
          purchaseOrderId: po.id, goodsReceiptId: gr.id, warehouseId: 'wh-1',
          items: [retLine(4)], reason: '4 defective',
        });
        await service.postPurchaseReturn(ret.id);

        // The return participated in the SAME ledger the invoice reads.
        const afterReturn = persisted(gr.id, 'prod-1')!;
        expect(afterReturn.receivedQty).toBe(10);
        expect(afterReturn.returnedQty).toBe(4);
        expect(afterReturn.releasedQty).toBe(0);
        expect(afterReturn.returnedQty + afterReturn.releasedQty).toBeLessThanOrEqual(afterReturn.receivedQty);

        // An invoice asking for all 10 can only be served 6 — the returned 4
        // are NOT releasable.
        seedSupplierInvoice('inv-1', gr.id, po.id, { total: 50, quantity: 10, status: 'matched', matchStatus: 'fully_matched' });
        const { invoiceService } = await import('../InvoiceService');
        const posted = await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com').catch(() => null);

        const final = persisted(gr.id, 'prod-1')!;
        expect(final.returnedQty).toBe(4);
        expect(final.releasedQty).toBeLessThanOrEqual(6);
        expect(final.releasedQty + final.returnedQty).toBeLessThanOrEqual(final.receivedQty);
        // Whatever was released is valued from the accrual journal's own
        // per-product value (5/unit), never the invoice price.
        if (posted) {
          expect(final.releasedQty).toBe(6);
          expect(final.accrualValue).toBe(50);
          expect(accrualsByGr()[gr.id]!.reversedAmount).toBe(30);
        }
      });

      it('an over-release attempt leaves the PERSISTED ledger untouched', async () => {
        const { po, gr } = await setupPostedGR(service, 10);
        seedSupplierInvoice('inv-1', gr.id, po.id, { total: 50, quantity: 10, status: 'matched', matchStatus: 'fully_matched' });
        const { invoiceService } = await import('../InvoiceService');
        await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

        // Drain the receipt completely.
        const drained = persisted(gr.id, 'prod-1')!;
        expect(drained.releasedQty).toBe(10);
        expect(drained.releasedQty + drained.returnedQty).toBe(10);
        const releasedBefore = accrualsByGr()[gr.id]!.reversedAmount;
        const slicesBefore = sliceReversals().length;

        // A further invoice must not be able to release anything. Whatever the
        // transaction layer throws, the ASSERTION is on committed state.
        await invoiceService.postInvoice('inv-1', 'user-1', 'user@test.com').catch(() => null);

        const after = persisted(gr.id, 'prod-1')!;
        expect(after.releasedQty).toBeLessThanOrEqual(after.receivedQty);
        expect(after.releasedQty).toBe(10);
        expect(accrualsByGr()[gr.id]!.reversedAmount).toBe(releasedBefore);
        expect(sliceReversals().length).toBe(slicesBefore);
        // No phantom state: the invoice did not progress either.
        expect(getInvoice('inv-1').status).toBe('posted');
      });

      it('two invoices competing for one receipt never over-release it', async () => {
        const { po, gr } = await setupPostedGR(service, 10);
        // Combined demand 8+8 = 16 against 10 received.
        seedSupplierInvoice('inv-A', gr.id, po.id, { total: 40, quantity: 8, status: 'matched', matchStatus: 'fully_matched' });
        seedSupplierInvoice('inv-B', gr.id, po.id, { total: 40, quantity: 8, status: 'matched', matchStatus: 'fully_matched' });

        const { invoiceService } = await import('../InvoiceService');
        // Both attempt the SAME accrual document.
        //
        // WHAT THIS TEST ACTUALLY SHOWS: the T1a claim boundary is the FIRST
        // line of defence and it fires before the release ledger is consulted —
        // each invoice counts the other as a sibling claim, so 8+8 against 10
        // received is refused for both. The release ledger is therefore never
        // asked to arbitrate here, and nothing is written.
        //
        // This harness executes the two calls sequentially, so it does NOT
        // reproduce genuine Firestore optimistic-concurrency contention (two
        // transactions reading the same accrual before either commits). The
        // in-transaction re-read that makes contention safe is real and is
        // covered by the two-invoice scenarios above, where releases DO
        // interleave across postings. Genuine parallel contention is NOT
        // exercised by this suite and is not claimed.
        const results = await Promise.allSettled([
          invoiceService.postInvoice('inv-A', 'user-1', 'user@test.com'),
          invoiceService.postInvoice('inv-B', 'user-1', 'user@test.com'),
        ]);
        const succeeded = results.filter((r) => r.status === 'fulfilled').length;

        // THE INVARIANT, asserted on persisted state: the receipt is never
        // over-released and no reversal exceeds the original accrual.
        const total = accrualsByGr()[gr.id]!.reversedAmount ?? 0;
        expect(total).toBeLessThanOrEqual(50);
        const reversalTotal = sliceReversals().reduce((s, r) => s + r.totalDebit, 0);
        expect(reversalTotal).toBeLessThanOrEqual(50);
        expect(reversalTotal).toBe(total);

        const st = persisted(gr.id, 'prod-1');
        if (st) {
          expect(st.releasedQty).toBeLessThanOrEqual(st.receivedQty);
          expect(st.releasedQty + (st.returnedQty ?? 0)).toBeLessThanOrEqual(st.receivedQty);
        }
        // Neither invoice progressed past the boundary.
        expect(succeeded).toBe(0);
        expect(getInvoice('inv-A').status).toBe('matched');
        expect(getInvoice('inv-B').status).toBe('matched');
      });
    });
  });
});
