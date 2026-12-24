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
const { ProcurementService } = await import('../ProcurementService');
const { SupplierPriceService } = await import('../SupplierPriceService');

const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };

function seedSuppliers() {
  mockStore.data[COLLECTIONS.SUPPLIERS] = {
    'sup-a': { id: 'sup-a', name: 'Supplier A', code: 'A', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'sup-b': { id: 'sup-b', name: 'Supplier B', code: 'B', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

const line = (productId: string, qty: number) => ({
  productId, productCode: productId, productName: productId, quantity: qty, unit: 'pcs',
});

async function setupSentRfq(service: ProcurementService) {
  const rfq = await service.createRfq({
    lines: [line('prod-1', 10), line('prod-2', 5)],
    supplierIds: ['sup-a', 'sup-b'],
  });
  await service.sendRfq(rfq.id);
  return rfq;
}

describe('supplier RFQ + pricing', () => {
  let service: ProcurementService;
  let prices: SupplierPriceService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedSuppliers();
    service = new ProcurementService();
    prices = new SupplierPriceService();
  });

  it('runs RFQ → quotes → compare → award with frozen PO prices', async () => {
    const rfq = await setupSentRfq(service);
    expect(rfq.rfqNumber).toMatch(/^RFQ-/);

    await service.submitQuote(rfq.id, {
      supplierId: 'sup-a',
      lines: [{ productId: 'prod-1', unitPrice: 100 }, { productId: 'prod-2', unitPrice: 50 }],
    });
    await service.submitQuote(rfq.id, {
      supplierId: 'sup-b',
      lines: [{ productId: 'prod-1', unitPrice: 90 }, { productId: 'prod-2', unitPrice: 60 }],
    });

    const comparison = await service.compareQuotes(rfq.id);
    expect(comparison.find((c) => c.productId === 'prod-1')).toMatchObject({ bestSupplierId: 'sup-b', bestPrice: 90 });
    expect(comparison.find((c) => c.productId === 'prod-2')).toMatchObject({ bestSupplierId: 'sup-a', bestPrice: 50 });

    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
    const po = await service.awardRfq(rfq.id, 'sup-b');
    expect(po.status).toBe('draft');
    expect(po.rfqId).toBe(rfq.id);
    expect(po.items).toMatchObject([
      { productId: 'prod-1', unitPrice: 90, totalPrice: 900 },
      { productId: 'prod-2', unitPrice: 60, totalPrice: 300 },
    ]);
    expect(po.total).toBe(1200);

    const awarded = await service.rfqs.getById(rfq.id);
    expect(awarded!.status).toBe('awarded');
    expect(awarded!.awardedPurchaseOrderId).toBe(po.id);

    // Standing price history recorded
    const history = await prices.getPriceHistory('sup-b', 'prod-1');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ unitPrice: 90, sourceRfqId: rfq.id });
  });

  it('rejects self-award, unknown suppliers, and incomplete quotes', async () => {
    const rfq = await setupSentRfq(service);
    await expect(service.awardRfq(rfq.id, 'sup-a')).rejects.toThrow(/own RFQ/);
    await service.submitQuote(rfq.id, {
      supplierId: 'sup-a',
      lines: [{ productId: 'prod-1', unitPrice: 100 }],
    });
    await expect(service.submitQuote(rfq.id, {
      supplierId: 'sup-x', lines: [{ productId: 'prod-1', unitPrice: 1 }],
    })).rejects.toThrow(/not invited/);
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
    await expect(service.awardRfq(rfq.id, 'sup-a')).rejects.toThrow(/missing a price/);
  });

  it('refuses to award a non-positive price into the supplier price history', async () => {
    // `submitQuote` rejects a non-positive price, but a quote is not only ever
    // written that way: `firestore.rules` lets a `procurement:write` holder
    // update a `sent` RFQ in place, and that branch validates only the status
    // pair. So plant a hostile quote the way that path would leave it and prove
    // the award refuses it rather than persisting it to `supplier_prices` and on
    // to the awarded PO. Regression test for the missing check in `awardRfq`.
    const rfq = await setupSentRfq(service);
    await service.submitQuote(rfq.id, {
      supplierId: 'sup-a',
      lines: [{ productId: 'prod-1', unitPrice: 100 }, { productId: 'prod-2', unitPrice: 50 }],
    });

    // Simulate the rules-permitted in-place quote rewrite.
    const stored = await service.rfqs.getById(rfq.id);
    const quotes = (stored!.quotes ?? []).map((q) =>
      q.supplierId === 'sup-a'
        ? { ...q, lines: q.lines.map((l) => (l.productId === 'prod-1' ? { ...l, unitPrice: 0 } : l)) }
        : q,
    );
    mockStore.data[COLLECTIONS.RFQS]![rfq.id] = { ...stored, quotes };

    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
    await expect(service.awardRfq(rfq.id, 'sup-a')).rejects.toThrow(/must be positive/);

    // Nothing was persisted: no price history, and the RFQ is not awarded.
    const history = await prices.getPriceHistory('sup-a', 'prod-1');
    expect(history).toHaveLength(0);
    const after = await service.rfqs.getById(rfq.id);
    expect(after!.status).toBe('sent');
    expect(after!.awardedPurchaseOrderId).toBeUndefined();
  });

  it('preserves history: new prices do not rewrite awarded POs', async () => {
    const rfq = await setupSentRfq(service);
    await service.submitQuote(rfq.id, {
      supplierId: 'sup-a',
      lines: [{ productId: 'prod-1', unitPrice: 100 }, { productId: 'prod-2', unitPrice: 50 }],
    });
    vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approver);
    const po = await service.awardRfq(rfq.id, 'sup-a');

    // Later price change creates a NEW history record
    await prices.createPrice({ supplierId: 'sup-a', productId: 'prod-1', unitPrice: 70, effectiveFrom: new Date('2026-07-01') });
    const history = await prices.getPriceHistory('sup-a', 'prod-1');
    expect(history).toHaveLength(2);
    expect(await prices.getLatestPrice('sup-a', 'prod-1')).toMatchObject({ unitPrice: 70 });

    // Awarded PO keeps its frozen prices
    const frozen = await service.purchaseOrders.getById(po.id);
    expect(frozen!.items.find((i) => i.productId === 'prod-1')!.unitPrice).toBe(100);

    // Best-price lookup across suppliers
    await prices.createPrice({ supplierId: 'sup-b', productId: 'prod-1', unitPrice: 65 });
    expect(await prices.getBestPrice('prod-1')).toMatchObject({ supplierId: 'sup-b', unitPrice: 65 });
    expect(await prices.getBestPrice('prod-unknown')).toBeNull();
  });

  it('cancel guards and quote resubmission', async () => {
    const rfq = await service.createRfq({ lines: [line('prod-1', 1)], supplierIds: ['sup-a'] });
    await service.cancelRfq(rfq.id);
    expect((await service.rfqs.getById(rfq.id))!.status).toBe('cancelled');
    await expect(service.sendRfq(rfq.id)).rejects.toThrow(/draft/);

    const rfq2 = await setupSentRfq(service);
    await service.submitQuote(rfq2.id, { supplierId: 'sup-a', lines: [{ productId: 'prod-1', unitPrice: 100 }, { productId: 'prod-2', unitPrice: 50 }] });
    // Resubmission replaces the supplier's quote
    await service.submitQuote(rfq2.id, { supplierId: 'sup-a', lines: [{ productId: 'prod-1', unitPrice: 80 }, { productId: 'prod-2', unitPrice: 40 }] });
    const comparison = await service.compareQuotes(rfq2.id);
    expect(comparison.find((c) => c.productId === 'prod-1')).toMatchObject({ bestSupplierId: 'sup-a', bestPrice: 80 });
  });
});
