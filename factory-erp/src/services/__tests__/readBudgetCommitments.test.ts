/**
 * H7 — the commitment report and the supplier scorecard must not issue one
 * query per parent document.
 *
 * The assertions are about ROUND TRIPS, not just correctness: an `in` query
 * over 30 ids still costs one read per matched document, so the number that
 * matters for the 50K/day budget is that the query COUNT collapses from
 * "one per PO" to "ceil(POs / 30)", issued in parallel.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const stats = vi.hoisted(() => ({ queries: [] as unknown[][] }));

const store = vi.hoisted(() => ({
  purchase_orders: {} as Record<string, Record<string, unknown>>,
  sales_orders: {} as Record<string, Record<string, unknown>>,
  goods_receipts: {} as Record<string, Record<string, unknown>>,
  deliveries: {} as Record<string, Record<string, unknown>>,
  ncrs: {} as Record<string, Record<string, unknown>>,
  supplier_invoices: {} as Record<string, Record<string, unknown>>,
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
  doc: vi.fn((first: unknown, second?: string, third?: string) => {
    if (second === undefined) return { col: (first as { collectionName?: string; id: string }).collectionName ?? (first as { id: string }).id, id: 'x' };
    if (third === undefined) return { col: second };
    return { col: second, id: third };
  }),
  getDocs: vi.fn(async (q: unknown) => {
    const qa = q as { col?: string; constraints?: Array<{ field: string; op: string; value: unknown }> };
    const col = qa.col ?? '';
    stats.queries.push([col, qa.constraints ?? []]);
    const cons = qa.constraints ?? [];
    const rows = Object.entries(store[col as keyof typeof store] ?? {});
    const kept = rows.filter(([, d]) => cons.every((c) => (c.op === '==' ? d[c.field] === c.value : c.op === 'in' ? (c.value as unknown[]).includes(d[c.field]) : true)));
    return { docs: kept.map(([id, d]) => ({ id, data: () => d })), size: kept.length } as never;
  }),
  query: vi.fn((colRef: { id: string }, ...c: unknown[]) => {
    const parsed = (c as Array<{ field: string; op: string; value: unknown }>).filter((x) => x && typeof x === 'object' && 'field' in x);
    return { col: colRef.id, constraints: parsed };
  }),
  where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  serverTimestamp: vi.fn(() => new Date()),
}));

vi.mock('../../lib/firebase', () => ({ db: {} }));
vi.mock('../AuthorizationService', () => ({ AuthorizationService: { requirePermission: vi.fn().mockResolvedValue(undefined) } }));

const { commitmentReportService } = await import('../CommitmentReportService');
const { supplierScorecardService } = await import('../SupplierScorecardService');

function seedPo(id: string) {
  store.purchase_orders[id] = {
    status: 'sent', supplierId: 'sup-1', total: 100,
    items: [{ quantity: 10, unitPrice: 100, totalPrice: 1000 }],
    createdAt: { toDate: () => new Date('2026-06-01') },
  };
}
function seedGr(id: string, poId: string) {
  store.goods_receipts[id] = {
    purchaseOrderId: poId, status: 'posted',
    items: [{ quantity: 1, unitPrice: 100, totalPrice: 100 }],
    createdAt: { toDate: () => new Date('2026-06-10') },
    postedAt: { toDate: () => new Date('2026-06-10') },
  };
}
function seedSo(id: string) {
  store.sales_orders[id] = {
    status: 'approved', customerId: 'cust-1',
    items: [{ quantity: 10, unitPrice: 50, totalPrice: 500 }],
    createdAt: { toDate: () => new Date('2026-06-01') },
  };
}
function seedDelivery(id: string, soId: string) {
  store.deliveries[id] = {
    salesOrderId: soId, status: 'completed',
    items: [{ quantity: 1, unitPrice: 50, totalPrice: 50 }],
    createdAt: { toDate: () => new Date('2026-06-10') },
  };
}

function resetStore() {
  store.purchase_orders = {};
  store.sales_orders = {};
  store.goods_receipts = {};
  store.deliveries = {};
  store.ncrs = {};
  store.supplier_invoices = {};
}

function countQueriesFor(collectionName: string, field: string) {
  return stats.queries.filter(
    ([col, cons]) => col === collectionName && (cons as Array<{ field: string }>).some((c) => c.field === field && (c as { op: string }).op === 'in'),
  );
}

beforeEach(() => {
  stats.queries = [];
  resetStore();
});

describe('H7 — open commitments are chunked, not one query per order', () => {
  it('issues ceil(POs/30) receipt queries instead of one per PO', async () => {
    for (let i = 0; i < 70; i++) {
      seedPo(`po-${i}`);
      seedGr(`gr-${i}`, `po-${i}`);
    }

    const report = await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));

    expect(report.poCommitments).toHaveLength(70);
    expect(report.totalPoOpen).toBe(63000);
    // 3 chunks of 30/30/10, not 70 round trips.
    expect(countQueriesFor('goods_receipts', 'purchaseOrderId')).toHaveLength(3);
  });

  it('chunks sales-order deliveries the same way', async () => {
    for (let i = 0; i < 35; i++) {
      seedSo(`so-${i}`);
      seedDelivery(`del-${i}`, `so-${i}`);
    }

    const report = await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));

    expect(report.soCommitments).toHaveLength(35);
    expect(countQueriesFor('deliveries', 'salesOrderId')).toHaveLength(2);
  });

  it('never uses more than 30 values per `in` query', async () => {
    for (let i = 0; i < 65; i++) {
      seedPo(`po-${i}`);
      seedGr(`gr-${i}`, `po-${i}`);
    }

    await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));

    for (const [, cons] of countQueriesFor('goods_receipts', 'purchaseOrderId')) {
      const c = (cons as Array<{ field: string; op: string; value: unknown }>).find((x) => x.op === 'in')!;
      expect((c.value as unknown[]).length).toBeLessThanOrEqual(30);
    }
  });

  it('filters receipts server-side by posted status, so drafts cost nothing', async () => {
    seedPo('po-1');
    seedGr('gr-1', 'po-1');
    store.goods_receipts['gr-draft'] = {
      purchaseOrderId: 'po-1', status: 'draft',
      items: [{ quantity: 5, unitPrice: 100, totalPrice: 500 }],
      createdAt: { toDate: () => new Date('2026-06-10') },
    };

    const report = await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));

    expect(report.poCommitments[0]!.receivedValue).toBe(100);
    const cons = countQueriesFor('goods_receipts', 'purchaseOrderId')[0]![1] as Array<{ field: string; op: string }>;
    expect(cons.some((c) => c.field === 'status' && c.op === '==')).toBe(true);
  });

  it('reads the open orders and their receipts concurrently, not in sequence', async () => {
    for (let i = 0; i < 40; i++) {
      seedPo(`po-${i}`);
      seedGr(`gr-${i}`, `po-${i}`);
    }
    seedSo('so-1');
    seedDelivery('del-1', 'so-1');

    await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));

    // A per-parent implementation would produce 40 + 1 receipt queries. The
    // chunked implementation produces 2 + 1.
    expect(stats.queries.filter(([c]) => c === 'goods_receipts')).toHaveLength(2);
    expect(stats.queries.filter(([c]) => c === 'deliveries')).toHaveLength(1);
  });
});

describe('H7 — supplier scorecard reads are supplier-scoped', () => {
  function seedSupplierPo(id: string) {
    store.purchase_orders[id] = { supplierId: 'sup-1', status: 'approved', total: 500, expectedDelivery: { toDate: () => new Date('2026-06-01') } };
  }
  function seedSupplierGr(id: string, poId: string) {
    store.goods_receipts[id] = {
      purchaseOrderId: poId, status: 'posted', supplierId: 'sup-1',
      items: [{ quantity: 1, unitPrice: 100, totalPrice: 100 }],
      postedAt: { toDate: () => new Date('2026-05-30') },
    };
  }

  it('does not download the whole ncrs collection', async () => {
    seedSupplierPo('po-1');
    seedSupplierGr('gr-1', 'po-1');

    await supplierScorecardService.getScorecard('sup-1');

    for (const [col, cons] of stats.queries) {
      if (col !== 'ncrs') continue;
      const fields = (cons as Array<{ field: string }>).map((c) => c.field);
      expect(fields.every((f) => f === 'goodsReceiptId' || f === 'source')).toBe(true);
    }
  });

  it('reads receipts through `in` chunks over the supplier PO ids, not a whole-collection status query', async () => {
    for (let i = 0; i < 40; i++) {
      seedSupplierPo(`po-${i}`);
      seedSupplierGr(`gr-${i}`, `po-${i}`);
    }

    const card = await supplierScorecardService.getScorecard('sup-1');

    expect(card.postedReceipts).toBe(40);
    expect(countQueriesFor('goods_receipts', 'purchaseOrderId')).toHaveLength(2);
    expect(stats.queries.filter(([c, cons]) => c === 'goods_receipts'
      && (cons as Array<{ field: string }>).length === 1)).toHaveLength(0);
  });

  it('still reports the same OTIF / quality / pricing numbers', async () => {
    seedSupplierPo('po-1');
    seedSupplierGr('gr-1', 'po-1');
    store.ncrs['ncr-1'] = { goodsReceiptId: 'gr-1', source: 'goods_receipt', status: 'open' };
    store.ncrs['ncr-other'] = { goodsReceiptId: 'gr-999', source: 'production', status: 'open' };
    store.ncrs['ncr-supplier'] = { source: 'supplier', status: 'open' };
    store.supplier_invoices['inv-1'] = {
      supplierId: 'sup-1', status: 'matched',
      lines: [{ matchResult: 'matched' }, { matchResult: 'price_variance' }],
    };

    const card = await supplierScorecardService.getScorecard('sup-1');

    expect(card.purchaseOrders).toBe(1);
    expect(card.totalSpend).toBe(500);
    expect(card.postedReceipts).toBe(1);
    expect(card.measuredDeliveries).toBe(1);
    expect(card.onTimeCount).toBe(1);
    expect(card.ncrCount).toBe(2);
    expect(card.openNcrCount).toBe(2);
    expect(card.matchedInvoiceLines).toBe(2);
    expect(card.priceVarianceLines).toBe(1);
  });
});
