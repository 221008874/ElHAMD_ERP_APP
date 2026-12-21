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
  permissions: ['accounting:write', 'accounting:post'] as any,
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
// Read-before-write enforced. The real Firestore SDK REJECTS a
    // `Transaction.get()` issued after a write has been staged, so this mock now
    // does the same. It previously applied reads and writes straight through
    // with no ordering check, which is why a read-after-write ordering in
    // `FxRevaluationService.run` (it read each invoice after `upsertBalances`
    // and `ctx.set` had already written) passed this suite green while failing
    // against a real database.
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      let wroteSomething = false;
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          if (wroteSomething) {
            throw new Error(
              'Firestore read-after-write: Transaction.get() was called after a write was staged.',
            );
          }
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          wroteSomething = true;
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          wroteSomething = true;
          if (mockStore.data[ref.col]?.[ref.id]) {
            mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
          }
        },
        delete: (ref: { col: string; id: string }) => {
          wroteSomething = true;
          delete mockStore.data[ref.col]?.[ref.id];
        },
      };
      return cb(txn);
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

const { FxRevaluationService } = await import('../FxRevaluationService');

const D = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return { toDate: () => date, valueOf: () => date.getTime() };
};

function seedBase(withFxAccount = true) {
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-ar': { id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'AP', accountType: 'liability', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'acc-fx': { id: 'acc-fx', code: '5900', name: 'FX Gain/Loss', accountType: 'expense', isGroup: false, allowPosting: true, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', currency: 'SAR', autoPostEnabled: true,
      defaultReceivablesAccountId: 'acc-ar', defaultPayablesAccountId: 'acc-ap',
      ...(withFxAccount ? { defaultExchangeGainLossAccountId: 'acc-fx' } : {}),
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  const s = new Date('2026-01-01'); const e = new Date('2026-12-31');
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': { id: 'fp-1', status: 'open', startDate: { toDate: () => s, valueOf: () => s.getTime() }, endDate: { toDate: () => e, valueOf: () => e.getTime() }, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.FX_RATES] = {
    'fx1': { id: 'fx1', baseCurrency: 'SAR', targetCurrency: 'USD', rate: 0.27, effectiveDate: D(2026, 1, 1), createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

describe('FxRevaluationService', () => {
  let service: FxRevaluationService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new FxRevaluationService();
  });

  it('posts one balanced aggregate JE and a run record', async () => {
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      'c1': { id: 'c1', invoiceNumber: 'CIN-1', customerId: 'c', customerName: 'C', status: 'posted', balance: 1000, total: 1000, paidAmount: 0, currency: 'USD', exchangeRate: 3.75, invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      's1': { id: 's1', invoiceNumber: 'SI-1', supplierId: 's', supplierName: 'S', status: 'posted', balance: 500, total: 500, paidAmount: 0, currency: 'USD', exchangeRate: 3.75, invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    const run = await service.run(new Date(Date.UTC(2026, 6, 1)));
    expect(run.runNumber).toMatch(/^FV-/);
    expect(run.revaluedInvoices).toBe(2);
    expect(run.postedEntryId).toBeDefined();
    expect(run.arLoss).toBeCloseTo(46.3, 1);
    expect(run.apGain).toBeCloseTo(23.15, 1);
    expect(run.netUnrealized).toBeCloseTo(-23.15, 1);

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
    expect(jes).toHaveLength(1);
    const je = jes[0] as Record<string, unknown>;
    expect(je.sourceDocumentType).toBe('fx_revaluation');
    expect(je.status).toBe('posted');
    expect(je.periodId).toBe('fp-1');
    expect(je.postedBy).toBe('user-1');
    expect(je.postedAt).toEqual(mockTimestamp);
    expect(je.totalDebit).toBeCloseTo(je.totalCredit as number, 2);
    const lines = je.lines as Array<{ accountId: string; debit: number; credit: number }>;
    expect(lines.find((l) => l.accountId === 'acc-ar')!.credit).toBeCloseTo(46.3, 1);
    expect(lines.find((l) => l.accountId === 'acc-ap')!.debit).toBeCloseTo(23.15, 1);
    // FX nets the two sides
    const fx = lines.filter((l) => l.accountId === 'acc-fx');
    expect(fx.reduce((s, l) => s + l.debit, 0)).toBeCloseTo(46.3, 1);
    expect(fx.reduce((s, l) => s + l.credit, 0)).toBeCloseTo(23.15, 1);

    // Invoices themselves are untouched (unrealized)
    expect((mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]!['c1'] as Record<string, unknown>).balance).toBe(1000);
  });

  // The regression this whole change exists for.
  //
  // `run()` used to read each invoice AFTER `upsertBalances` and `ctx.set` had
  // already staged writes, which the real Firestore SDK rejects outright. The
  // suite could not see it because the mocked `runTransaction` applied reads and
  // writes straight through with no ordering check.
  //
  // Now that the mock enforces the rule, the success of the normal path IS the
  // regression proof: reaching the assertions below means `run()` completed
  // under real transaction semantics, because any read-after-write would have
  // thrown from `ctx.get` and aborted the run. This deliberately does not
  // reconstruct the old ordering to watch it fail — a test that asserts a
  // deliberately broken implementation throws would only prove the mock can
  // throw, not that the fixed code is safe.
  it('completes under read-before-write semantics and persists the per-invoice uplift', async () => {
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      'c1': { id: 'c1', invoiceNumber: 'CIN-1', customerId: 'c', customerName: 'C', status: 'posted', balance: 1000, total: 1000, paidAmount: 0, currency: 'USD', exchangeRate: 3.75, invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      's1': { id: 's1', invoiceNumber: 'SI-1', supplierId: 's', supplierName: 'S', status: 'posted', balance: 500, total: 500, paidAmount: 0, currency: 'USD', exchangeRate: 3.75, invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };

    // Reaching this line at all is the read-before-write proof: the hardened
    // mock throws from `ctx.get` on any read issued after a staged write.
    const run = await service.run(new Date(Date.UTC(2026, 6, 1)));
    expect(run.revaluedInvoices).toBe(2);

    // The per-invoice uplift the hoisted reads now feed is actually persisted,
    // so the reordering did not silently drop the write that used to follow it.
    // Signs derived from `getFxExposure`: booked at 3.75, current rate 0.27 USD
    // -> 3.7037 SAR, so BOTH sides lose value against their booked amount. The
    // AR/AP "loss vs gain" split in the run summary is a different axis (which
    // side owes the money); the persisted uplift is negative for both.
    const ar = mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]!['c1'] as Record<string, unknown>;
    const ap = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['s1'] as Record<string, unknown>;
    expect(ar.revaluedBaseAmount as number).toBeCloseTo(-46.3, 1);
    expect(ap.revaluedBaseAmount as number).toBeCloseTo(-23.15, 1);

    // And the run record is written in the same transaction as the entry.
    expect(run.postedEntryId).toBeDefined();
    expect(Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(1);
  });

  it('fails loudly without an FX account or without rates', async () => {
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      'c1': { id: 'c1', invoiceNumber: 'CIN-1', customerId: 'c', customerName: 'C', status: 'posted', balance: 100, total: 100, paidAmount: 0, currency: 'USD', exchangeRate: 3.75, invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!['default'] = {
      ...(mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!['default'] as object),
      defaultExchangeGainLossAccountId: undefined,
    };
    await expect(service.run(new Date(Date.UTC(2026, 6, 1)))).rejects.toThrow(/gain\/loss account/);

    seedBase(true);
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      'c1': { id: 'c1', invoiceNumber: 'CIN-1', customerId: 'c', customerName: 'C', status: 'posted', balance: 100, total: 100, paidAmount: 0, currency: 'USD', exchangeRate: 3.75, invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.FX_RATES] = {};
    await expect(service.run(new Date(Date.UTC(2026, 6, 1)))).rejects.toThrow(/no FX rates for USD/);
    expect(Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
  });

  it('throws when there is nothing foreign to revalue', async () => {
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
      'c1': { id: 'c1', invoiceNumber: 'CIN-1', customerId: 'c', customerName: 'C', status: 'posted', balance: 100, total: 100, paidAmount: 0, currency: 'SAR', invoiceDate: D(2026, 3, 10), dueDate: D(2026, 4, 10), createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    await expect(service.run(new Date(Date.UTC(2026, 6, 1)))).rejects.toThrow(/no open foreign-currency balances/);
  });
});
