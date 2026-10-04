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
  mockStore.data[COLLECTIONS.SUPPLIERS] = {
    'supplier-1': { id: 'supplier-1', name: 'Test Supplier', code: 'SUP-001', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', code: 'PC-1', name: 'Widget', unit: 'pcs', baseUnit: 'pcs', unitPrice: 5, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', accountType: 'asset', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'AP', accountType: 'liability', createdAt: mockTimestamp, updatedAt: mockTimestamp },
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
    expect((retMov as any).quantity).toBe(4);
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
  opts: { total: number; balance?: number; paidAmount?: number; status?: string } = { total: 50 },
) {
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] ??= {};
  const balance = opts.balance ?? opts.total;
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES][id] = {
    id,
    invoiceNumber: id.toUpperCase(),
    supplierId: 'supplier-1',
    supplierName: 'Test Supplier',
    purchaseOrderId: poId,
    goodsReceiptIds: [grId],
    total: opts.total,
    paidAmount: opts.paidAmount ?? 0,
    balance,
    status: opts.status ?? 'posted',
    matchStatus: 'fully_matched',
    lines: [{ id: 'line-1', productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', unit: 'pcs', quantity: 10, unitPrice: 5, totalPrice: opts.total, taxAmount: 0 }],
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
