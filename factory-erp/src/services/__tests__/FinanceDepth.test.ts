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
  permissions: ['sales:write', 'accounting:write', 'accounting:post'] as any,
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
    addDoc: vi.fn(async () => ({ id: 'x', col: 'x' })), updateDoc: vi.fn(async () => {}), deleteDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    runTransaction: vi.fn(async () => { throw new Error('no txn expected'); }),
    writeBatch: vi.fn(() => ({ set: () => {}, update: () => {}, delete: () => {}, commit: async () => {} })),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { customerInvoiceService } = await import('../CustomerInvoiceService');
const { accountingReportService } = await import('../AccountingReportService');

const D = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return { toDate: () => date, valueOf: () => date.getTime() };
};

function seedBase() {
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: { id: 'default', currency: 'SAR', autoPostEnabled: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

describe('finance depth: dunning, VAT summary, FX exposure', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
  });

  it('ranks overdue invoices into dunning levels', async () => {
    const asOf = new Date(Date.UTC(2026, 7, 1)); // Aug 1
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      'i1': { id: 'i1', invoiceNumber: 'CIN-1', customerId: 'c1', customerName: 'C1', status: 'posted', balance: 100, total: 100, paidAmount: 0, currency: 'SAR', dueDate: D(2026, 7, 20), invoiceDate: D(2026, 6, 20), createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'i2': { id: 'i2', invoiceNumber: 'CIN-2', customerId: 'c1', customerName: 'C1', status: 'partially_paid', balance: 200, total: 500, paidAmount: 300, currency: 'SAR', dueDate: D(2026, 6, 15), invoiceDate: D(2026, 5, 15), createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'i3': { id: 'i3', invoiceNumber: 'CIN-3', customerId: 'c2', customerName: 'C2', status: 'posted', balance: 300, total: 300, paidAmount: 0, currency: 'SAR', dueDate: D(2026, 4, 1), invoiceDate: D(2026, 3, 1), createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'i4-paid': { id: 'i4-paid', invoiceNumber: 'CIN-4', customerId: 'c2', customerName: 'C2', status: 'paid', balance: 0, total: 100, paidAmount: 100, currency: 'SAR', dueDate: D(2026, 1, 1), invoiceDate: D(2025, 12, 1), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const rows = await customerInvoiceService.getDunningCandidates(asOf);
    const got = rows.map((r) => [r.invoiceNumber, r.level, r.daysOverdue] as const).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(got).toEqual([
      ['CIN-1', 1, 12],
      ['CIN-2', 2, 47],
      ['CIN-3', 3, 122],
    ]);
  });

  it('validates dunning notices and surfaces notice history in candidates', async () => {
    const asOf = new Date(Date.UTC(2026, 7, 1));
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      'i1': { id: 'i1', invoiceNumber: 'CIN-1', customerId: 'c1', customerName: 'C1', status: 'posted', balance: 100, total: 100, paidAmount: 0, currency: 'SAR', dueDate: D(2026, 7, 20), invoiceDate: D(2026, 6, 20), createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'i2-ok': { id: 'i2-ok', invoiceNumber: 'CIN-2', customerId: 'c1', customerName: 'C1', status: 'posted', balance: 50, total: 50, paidAmount: 0, currency: 'SAR', dueDate: D(2027, 9, 1), invoiceDate: D(2026, 6, 20), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    // Validation first (no writes involved)
    await expect(customerInvoiceService.recordDunningNotice({ invoiceId: 'missing', channel: 'email' })).rejects.toThrow(/not found/);
    await expect(customerInvoiceService.recordDunningNotice({ invoiceId: 'i1', channel: 'pigeon' as 'email' })).rejects.toThrow(/Invalid dunning channel/);
    await expect(customerInvoiceService.recordDunningNotice({ invoiceId: 'i2-ok', channel: 'email' })).rejects.toThrow(/not overdue/);

    // Seeded history surfaces on the candidate rows
    mockStore.data[COLLECTIONS.DUNNING_NOTICES] = {
      'dn1': {
        id: 'dn1', noticeNumber: 'DUN-1', invoiceId: 'i1', invoiceNumber: 'CIN-1', customerId: 'c1', customerName: 'C1',
        level: 1, daysOverdue: 5, balance: 100, currency: 'SAR', channel: 'email',
        sentAt: D(2026, 7, 26), sentBy: 'u1', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      },
    };
    const rows = await customerInvoiceService.getDunningCandidates(asOf);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ invoiceNumber: 'CIN-1', noticesSent: 1 });
    expect(rows[0]!.lastNoticeAt).toBeInstanceOf(Date);

    const history = await customerInvoiceService.getDunningNotices('i1');
    expect(history.map((h) => h.noticeNumber)).toEqual(['DUN-1']);
    expect(await customerInvoiceService.getDunningNotices('i2-ok')).toHaveLength(0);
  });

  it('summarizes output/input VAT over posted invoices in range', async () => {
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      'c1': { id: 'c1', invoiceNumber: 'CIN-1', customerId: 'c', customerName: 'C', status: 'posted', taxTotal: 150, total: 1150, balance: 1150, currency: 'SAR', invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'c2-draft': { id: 'c2-draft', invoiceNumber: 'CIN-2', customerId: 'c', customerName: 'C', status: 'draft', taxTotal: 999, total: 1999, balance: 1999, currency: 'SAR', invoiceDate: D(2026, 3, 11), dueDate: D(2026, 4, 11), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      's1': { id: 's1', invoiceNumber: 'SI-1', supplierId: 's', supplierName: 'S', status: 'posted', taxTotal: 50, total: 550, balance: 550, currency: 'SAR', invoiceDate: D(2026, 5, 1), dueDate: D(2026, 6, 1), createdAt: mockTimestamp, updatedAt: mockTimestamp },
      's2-old': { id: 's2-old', invoiceNumber: 'SI-0', supplierId: 's', supplierName: 'S', status: 'posted', taxTotal: 70, total: 770, balance: 770, currency: 'SAR', invoiceDate: D(2025, 5, 1), dueDate: D(2025, 6, 1), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const vat = await accountingReportService.getVatSummary(new Date(Date.UTC(2026, 0, 1)), new Date(Date.UTC(2026, 11, 31)));
    expect(vat).toMatchObject({ outputVat: 150, inputVat: 50, netVat: 100, outputInvoices: 1, inputInvoices: 1 });
  });

  it('measures FX exposure with booked vs current rates', async () => {
    mockStore.data[COLLECTIONS.FX_RATES] = {
      'fx1': { id: 'fx1', baseCurrency: 'SAR', targetCurrency: 'USD', rate: 0.27, effectiveDate: D(2026, 1, 1), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      // booked at 3.75 SAR/USD, now 1/0.27 ≈ 3.7037 → unrealized loss on AR
      'c1': { id: 'c1', invoiceNumber: 'CIN-1', customerId: 'c', customerName: 'C', status: 'posted', balance: 1000, total: 1000, paidAmount: 0, currency: 'USD', exchangeRate: 3.75, invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'c2-sar': { id: 'c2-sar', invoiceNumber: 'CIN-2', customerId: 'c', customerName: 'C', status: 'posted', balance: 500, total: 500, paidAmount: 0, currency: 'SAR', invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      's1-eur': { id: 's1-eur', invoiceNumber: 'SI-9', supplierId: 's', supplierName: 'S', status: 'posted', balance: 200, total: 200, paidAmount: 0, currency: 'EUR', exchangeRate: 4.0, invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const rows = await accountingReportService.getFxExposure(new Date(Date.UTC(2026, 6, 1)));
    expect(rows).toHaveLength(2);
    const usd = rows.find((r) => r.invoiceNumber === 'CIN-1')!;
    expect(usd.kind).toBe('AR');
    expect(usd.bookedRate).toBe(3.75);
    expect(usd.currentRate).toBeCloseTo(1 / 0.27, 6);
    expect(usd.bookedBase).toBe(3750);
    expect(usd.unrealized).toBeCloseTo(1000 / 0.27 - 3750, 0);
    const eur = rows.find((r) => r.invoiceNumber === 'SI-9')!;
    expect(eur.currentRate).toBeNull();
    expect(eur.unrealized).toBeNull();
  });
});
