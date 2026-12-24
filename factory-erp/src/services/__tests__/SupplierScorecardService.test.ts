import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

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
      if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData);
      if (constraints.length > 0) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, constraints));
      const docs = entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    }),
    addDoc: vi.fn(async () => ({ id: 'x', col: 'x' })),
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
    runTransaction: vi.fn(async () => { throw new Error('no txn expected'); }),
    writeBatch: vi.fn(() => ({ set: () => {}, update: () => {}, delete: () => {}, commit: async () => {} })),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { SupplierScorecardService } = await import('../SupplierScorecardService');

const DAY = 86_400_000;
const D = (day: number) => {
  const d = new Date(Date.UTC(2026, 5, day));
  return { toDate: () => d, valueOf: () => d.getTime() };
};

function seed() {
  mockStore.data[COLLECTIONS.PURCHASE_ORDERS] = {
    'po-1': { id: 'po-1', supplierId: 'sup-1', status: 'completed', total: 1000, expectedDelivery: D(10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'po-2': { id: 'po-2', supplierId: 'sup-1', status: 'completed', total: 500, expectedDelivery: D(10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'po-cancelled': { id: 'po-cancelled', supplierId: 'sup-1', status: 'cancelled', total: 9999, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'po-other': { id: 'po-other', supplierId: 'sup-2', status: 'completed', total: 100, expectedDelivery: D(10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {
    'gr-1': { id: 'gr-1', purchaseOrderId: 'po-1', status: 'posted', postedAt: D(9), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'gr-2': { id: 'gr-2', purchaseOrderId: 'po-2', status: 'posted', postedAt: D(13), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'gr-draft': { id: 'gr-draft', purchaseOrderId: 'po-2', status: 'draft', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.NCRS] = {
    'ncr-1': { id: 'ncr-1', goodsReceiptId: 'gr-2', source: 'supplier', status: 'open', createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'ncr-closed': { id: 'ncr-closed', source: 'production', status: 'closed', createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
    'si-1': {
      id: 'si-1', supplierId: 'sup-1', status: 'posted',
      lines: [
        { id: 'l1', productId: 'p', matchResult: 'matched' },
        { id: 'l2', productId: 'p', matchResult: 'price_variance' },
        { id: 'l3', productId: 'p', matchResult: 'pending' },
      ],
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

describe('SupplierScorecardService', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seed();
  });

  it('computes OTIF, quality and pricing from existing documents', async () => {
    const svc = new SupplierScorecardService();
    const card = await svc.getScorecard('sup-1');

    expect(card.purchaseOrders).toBe(2);
    expect(card.totalSpend).toBe(1500);
    expect(card.postedReceipts).toBe(2);
    expect(card.measuredDeliveries).toBe(2);
    expect(card.onTimeCount).toBe(1);
    expect(card.lateCount).toBe(1);
    expect(card.onTimeRate).toBe(0.5);
    expect(card.avgLateDays).toBeCloseTo(3, 5);
    expect(card.ncrCount).toBe(1);
    expect(card.openNcrCount).toBe(1);
    expect(card.ncrRate).toBe(0.5);
    expect(card.matchedInvoiceLines).toBe(2);
    expect(card.priceVarianceLines).toBe(1);
    expect(card.priceVarianceRate).toBe(0.5);
    expect(card.score).toBe(50);
  });

  it('honours a grace period for lateness', async () => {
    const svc = new SupplierScorecardService();
    const card = await svc.getScorecard('sup-1', 3);
    expect(card.onTimeCount).toBe(2);
    expect(card.lateCount).toBe(0);
    expect(card.avgLateDays).toBeNull();
  });

  it('returns nulls when nothing is measured', async () => {
    const svc = new SupplierScorecardService();
    const card = await svc.getScorecard('sup-unknown');
    expect(card.purchaseOrders).toBe(0);
    expect(card.onTimeRate).toBeNull();
    expect(card.ncrRate).toBeNull();
    expect(card.priceVarianceRate).toBeNull();
    expect(card.score).toBeNull();
  });
});
