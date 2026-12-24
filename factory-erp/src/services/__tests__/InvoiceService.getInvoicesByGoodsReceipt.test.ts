/**
 * InvoiceService.getInvoicesByGoodsReceipt — read-only reverse finder tests.
 *
 * The GR details drawer links each GR to its supplier invoices via the
 * invoice-side `goodsReceiptIds` array (array-contains). Covered: linked
 * invoices returned, unlinked invoices excluded, unknown GR → empty, and
 * the query uses `array-contains` on `goodsReceiptIds`.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

// ── Shared mock store ──────────────────────────────────────
const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

// ── Firebase mock (query with array-contains constraint matching) ──
vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(
    docVal: Record<string, unknown>,
    constraints: { field: string; op: string; value: unknown }[],
  ): boolean {
    for (const c of constraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'array-contains') {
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
      if (third === undefined) return { col: second, id: genId() };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const docData = mockStore.data[ref.col]?.[ref.id];
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const constraints =
        qObj.constraints && Array.isArray(qObj.constraints)
          ? (qObj.constraints as { field: string; op: string; value: unknown }[])
          : [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (constraints.length > 0) {
        entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>, constraints));
      }
      return {
        docs: entries.map(([id, d]) => ({
          id,
          data: () => {
            const { id: _id, ...rest } = d;
            return rest;
          },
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
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
    },
    writeBatch: vi.fn(() => ({
      set: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      commit: vi.fn(async () => {}),
    })),
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const transaction = { set: vi.fn(), update: vi.fn(), get: vi.fn() };
      return fn(transaction);
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue({}),
    requireAllPermissions: vi.fn().mockResolvedValue({}),
    resolveAuthContext: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../DocumentNumberService', () => ({
  documentNumberService: { next: vi.fn().mockResolvedValue('SI-001') },
}));

const { invoiceService } = await import('../InvoiceService');
const { where } = await import('firebase/firestore');

// ── Helpers ─────────────────────────────────────────────────
function seedInvoice(id: string, invoiceNumber: string, goodsReceiptIds: string[]) {
  if (!mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]) mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {};
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]![id] = {
    id,
    invoiceNumber,
    supplierId: 'sup-1',
    supplierName: 'Test Supplier',
    supplierInvoiceNumber: `SUP-${invoiceNumber}`,
    invoiceDate: { toDate: () => new Date('2026-06-21'), valueOf: () => new Date('2026-06-21').getTime() },
    dueDate: { toDate: () => new Date('2026-07-21'), valueOf: () => new Date('2026-07-21').getTime() },
    currency: 'SAR',
    goodsReceiptIds,
    lines: [],
    subtotal: 100,
    taxTotal: 0,
    total: 100,
    paidAmount: 0,
    balance: 100,
    status: 'posted',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

describe('InvoiceService.getInvoicesByGoodsReceipt — GR reverse finder', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedInvoice('inv-1', 'SI-001', ['gr-1']);
    seedInvoice('inv-2', 'SI-002', ['gr-2']);
    seedInvoice('inv-3', 'SI-003', ['gr-1', 'gr-2']);
  });

  it('returns only invoices linked to the GR', async () => {
    const result = await invoiceService.getInvoicesByGoodsReceipt('gr-1');

    expect(result.map((i) => i.invoiceNumber).sort()).toEqual(['SI-001', 'SI-003']);
  });

  it('finds invoices linked to a second GR (multi-GR invoice included)', async () => {
    const result = await invoiceService.getInvoicesByGoodsReceipt('gr-2');

    expect(result.map((i) => i.invoiceNumber).sort()).toEqual(['SI-002', 'SI-003']);
  });

  it('returns an empty list for a GR with no linked invoices', async () => {
    const result = await invoiceService.getInvoicesByGoodsReceipt('gr-unknown');

    expect(result).toEqual([]);
  });

  it('queries goodsReceiptIds with array-contains', async () => {
    await invoiceService.getInvoicesByGoodsReceipt('gr-1');

    expect(where).toHaveBeenCalledWith('goodsReceiptIds', 'array-contains', 'gr-1');
  });
});
