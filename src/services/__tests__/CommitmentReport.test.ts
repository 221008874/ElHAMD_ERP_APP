import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { Timestamp } from 'firebase/firestore';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

vi.mock('firebase/firestore', () => {
  return {
    collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: `mock-${++mockStore.docCounter}` }; }
      if (third === undefined) return { col: second };
      return { col: second, id: third };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qa = q as { col?: string; id?: string; constraints?: Array<{ field: string; op: string; value: unknown }> };
      const col = qa.col || qa.id || '';
      const cons = qa.constraints || [];
      const colData = mockStore.data[col] || {};
      let entries = Object.entries(colData);
      if (cons.length) entries = entries.filter(([, d]) => cons.every((cc) => cc.op === '==' ? (d as Record<string, unknown>)[cc.field] === cc.value : cc.op === 'in' ? (cc.value as unknown[]).includes((d as Record<string, unknown>)[cc.field] as never) : true));
      return { docs: entries.map(([id, d]) => ({ id, data: () => d })), size: entries.length } as never;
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
    Timestamp: { now: vi.fn(() => new Date() as unknown as Timestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() } as unknown as Timestamp)) },
  };
});

vi.mock('../../lib/firebase', () => ({ db: {} }));
vi.mock('../AuthorizationService', () => ({ AuthorizationService: { requirePermission: vi.fn().mockResolvedValue(undefined) } }));

const { commitmentReportService } = await import('../CommitmentReportService');

function seedPO(id: string, status: string, items: Array<{ productId: string; quantity: number; unitPrice: number }>, opts: { shortClosed?: boolean } = {}) {
  if (!mockStore.data[COLLECTIONS.PURCHASE_ORDERS]) mockStore.data[COLLECTIONS.PURCHASE_ORDERS] = {};
  mockStore.data[COLLECTIONS.PURCHASE_ORDERS][id] = { id, poNumber: `PO-${id}`, supplierId: 'sup-1', status, shortClosed: opts.shortClosed, items: items.map((it) => ({ productCode: 'P', productName: 'Prod', unit: 'pcs', ...it, totalPrice: it.quantity * it.unitPrice })), createdAt: Timestamp.fromDate(new Date('2026-06-01')) } as unknown as Record<string, unknown>;
}
function seedSO(id: string, status: string, items: Array<{ productId: string; quantity: number; unitPrice: number }>, opts: { shortClosed?: boolean } = {}) {
  if (!mockStore.data[COLLECTIONS.SALES_ORDERS]) mockStore.data[COLLECTIONS.SALES_ORDERS] = {};
  mockStore.data[COLLECTIONS.SALES_ORDERS][id] = { id, soNumber: `SO-${id}`, customerId: 'cust-1', status, shortClosed: opts.shortClosed, items: items.map((it) => ({ productCode: 'P', productName: 'Prod', unit: 'pcs', ...it, totalPrice: it.quantity * it.unitPrice })), createdAt: Timestamp.fromDate(new Date('2026-06-01')) } as unknown as Record<string, unknown>;
}
function seedGR(id: string, poId: string, status: string, items: Array<{ productId: string; quantity: number; unitPrice: number }>) {
  if (!mockStore.data[COLLECTIONS.GOODS_RECEIPTS]) mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {};
  mockStore.data[COLLECTIONS.GOODS_RECEIPTS][id] = { id, purchaseOrderId: poId, status, items: items.map((it) => ({ productCode: 'P', productName: 'Prod', ...it, totalPrice: it.quantity * it.unitPrice })), createdAt: Timestamp.fromDate(new Date('2026-06-10')), postedAt: Timestamp.fromDate(new Date('2026-06-10')) } as unknown as Record<string, unknown>;
}
function seedDelivery(id: string, soId: string, status: string, items: Array<{ productId: string; quantity: number; unitPrice: number }>) {
  if (!mockStore.data[COLLECTIONS.DELIVERIES]) mockStore.data[COLLECTIONS.DELIVERIES] = {};
  mockStore.data[COLLECTIONS.DELIVERIES][id] = { id, salesOrderId: soId, status, items: items.map((it) => ({ productCode: 'P', ...it, totalPrice: it.quantity * it.unitPrice })), createdAt: Timestamp.fromDate(new Date('2026-06-10')) } as unknown as Record<string, unknown>;
}

describe('R1 — Open commitments', () => {
  beforeEach(() => { mockStore.data = {}; mockStore.docCounter = 0; });
  it('open PO value = ordered − received', async () => {
    seedPO('po-1', 'sent', [{ productId: 'p-1', quantity: 10, unitPrice: 100 }]);
    seedGR('gr-1', 'po-1', 'posted', [{ productId: 'p-1', quantity: 4, unitPrice: 100 }]);
    const r = await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));
    expect(r.poCommitments.length).toBe(1);
    expect(r.poCommitments[0].orderedValue).toBe(1000);
    expect(r.poCommitments[0].receivedValue).toBe(400);
    expect(r.poCommitments[0].openValue).toBe(600);
    expect(r.totalPoOpen).toBe(600);
  });
  it('open SO value = ordered − delivered', async () => {
    seedSO('so-1', 'approved', [{ productId: 'p-1', quantity: 10, unitPrice: 50 }]);
    seedDelivery('del-1', 'so-1', 'completed', [{ productId: 'p-1', quantity: 6, unitPrice: 50 }]);
    const r = await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));
    expect(r.soCommitments.length).toBe(1);
    expect(r.soCommitments[0].orderedValue).toBe(500);
    expect(r.soCommitments[0].deliveredValue).toBe(300);
    expect(r.soCommitments[0].openValue).toBe(200);
    expect(r.totalSoOpen).toBe(200);
  });
  it('correctly handles partial/cancelled/closed documents', async () => {
    seedPO('po-1', 'partially_received', [{ productId: 'p-1', quantity: 10, unitPrice: 100 }]);
    seedGR('gr-1', 'po-1', 'posted', [{ productId: 'p-1', quantity: 3, unitPrice: 100 }]);
    seedGR('gr-2', 'po-1', 'draft', [{ productId: 'p-1', quantity: 5, unitPrice: 100 }]);
    seedPO('po-cancel', 'cancelled', [{ productId: 'p-1', quantity: 10, unitPrice: 100 }]);
    seedGR('gr-cancel', 'po-cancel', 'posted', [{ productId: 'p-1', quantity: 2, unitPrice: 100 }]);
    seedPO('po-done', 'completed', [{ productId: 'p-1', quantity: 10, unitPrice: 100 }]);
    seedPO('po-short', 'sent', [{ productId: 'p-1', quantity: 10, unitPrice: 100 }], { shortClosed: true });
    seedSO('so-1', 'partially_delivered', [{ productId: 'p-1', quantity: 10, unitPrice: 50 }]);
    seedDelivery('del-1', 'so-1', 'completed', [{ productId: 'p-1', quantity: 4, unitPrice: 50 }]);
    seedDelivery('del-2', 'so-1', 'pending', [{ productId: 'p-1', quantity: 5, unitPrice: 50 }]);
    seedSO('so-cancel', 'cancelled', [{ productId: 'p-1', quantity: 10, unitPrice: 50 }]);
    seedSO('so-done', 'completed', [{ productId: 'p-1', quantity: 10, unitPrice: 50 }]);
    const r = await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));
    expect(r.poCommitments.map((p) => p.poId)).toEqual(['po-1']);
    expect(r.poCommitments[0].openValue).toBe(700);
    expect(r.soCommitments.map((s) => s.soId)).toEqual(['so-1']);
    expect(r.soCommitments[0].openValue).toBe(300);
    expect(r.grandTotalOpen).toBe(1000);
  });
  it('fully received/delivered are excluded (openValue 0)', async () => {
    seedPO('po-full', 'sent', [{ productId: 'p-1', quantity: 5, unitPrice: 100 }]);
    seedGR('gr-full', 'po-full', 'posted', [{ productId: 'p-1', quantity: 5, unitPrice: 100 }]);
    seedSO('so-full', 'approved', [{ productId: 'p-1', quantity: 5, unitPrice: 50 }]);
    seedDelivery('del-full', 'so-full', 'completed', [{ productId: 'p-1', quantity: 5, unitPrice: 50 }]);
    const r = await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));
    expect(r.poCommitments.length).toBe(0);
    expect(r.soCommitments.length).toBe(0);
    expect(r.grandTotalOpen).toBe(0);
  });
  it('multiple POs and SOs aggregate correctly', async () => {
    seedPO('po-1', 'sent', [{ productId: 'p-1', quantity: 10, unitPrice: 100 }]);
    seedPO('po-2', 'sent', [{ productId: 'p-1', quantity: 5, unitPrice: 100 }]);
    seedGR('gr-2', 'po-2', 'posted', [{ productId: 'p-1', quantity: 2, unitPrice: 100 }]);
    seedSO('so-1', 'approved', [{ productId: 'p-1', quantity: 10, unitPrice: 50 }]);
    seedSO('so-2', 'approved', [{ productId: 'p-1', quantity: 4, unitPrice: 50 }]);
    const r = await commitmentReportService.getOpenCommitments(new Date('2026-06-30'));
    expect(r.totalPoOpen).toBe(1300);
    expect(r.totalSoOpen).toBe(700);
    expect(r.grandTotalOpen).toBe(2000);
  });
});
