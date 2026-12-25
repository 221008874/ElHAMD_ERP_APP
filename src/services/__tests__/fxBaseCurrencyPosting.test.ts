/**
 * FX: a foreign-currency document is posted to the ledger in BASE currency.
 *
 * The ledger is single-currency (accounting settings define one `currency`), and
 * before this change `AccountingEventHandler` posted whatever amount the source
 * document carried -- so a 100 USD supplier invoice at 50 SAR/USD was booked as
 * 100 into a SAR ledger. `AccountingReportService.getFxExposure` then treated
 * the balance as if it were base and posted a translation adjustment on top, so
 * the control account was overstated by the entire translation and the gain/loss
 * double-counted it.
 *
 * The contract asserted here:
 *   - conversion happens once, at `resolveEntry` (the single choke point all
 *     ~20 event types pass through), at the transaction-time rate;
 *   - `baseAmount = foreignAmount x exchangeRate`, rounded with the app's own
 *     2dp policy;
 *   - the foreign amount stays on the source document and the rate is recorded
 *     on the journal entry, which is what lets revaluation book only the
 *     SUBSEQUENT difference;
 *   - `exchangeRate` is MANDATORY for a foreign document -- the handler refuses
 *     rather than posting face value;
 *   - a base-currency document is untouched (rate 1, no FX annotation);
 *   - re-running revaluation for a date already revalued is refused, so the
 *     adjustment cannot be double-booked.
 */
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
  roleId: 'owner',
  permissions: ['accounting:write', 'accounting:post'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAnyPermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

/** Timestamp-ish value the mock can compare and the service can read. */
const D = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return { toDate: () => date, valueOf: () => date.getTime() };
};

const millis = (v: unknown): number => {
  if (v instanceof Date) return v.getTime();
  if (v && typeof v === 'object') {
    const maybe = v as { toDate?: () => Date; valueOf?: () => number };
    if (typeof maybe.toDate === 'function') return maybe.toDate().getTime();
    if (typeof maybe.valueOf === 'function') return maybe.valueOf();
  }
  if (typeof v === 'number') return v;
  return Number.NaN;
};

vi.mock('firebase/firestore', () => {
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
  function matches(v: Record<string, unknown>, cs: { field: string; op: string; value: unknown }[]) {
    for (const c of cs) {
      if (c.op === '==') { if (v[c.field] !== c.value) return false; }
      else if (c.op === 'in') { if (!(c.value as unknown[]).includes(v[c.field])) return false; }
      else if (c.op === '>=' || c.op === '>' || c.op === '<=' || c.op === '<') {
        const left = millis(v[c.field]);
        const right = millis(c.value);
        if (Number.isNaN(left) || Number.isNaN(right)) return false;
        if (c.op === '>=' && !(left >= right)) return false;
        if (c.op === '>' && !(left > right)) return false;
        if (c.op === '<=' && !(left <= right)) return false;
        if (c.op === '<' && !(left < right)) return false;
      }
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
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })),
    },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => { const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined }; return { id: ref.id, exists: () => true, data: () => ({ ...d }) }; },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      };
      return cb(txn);
    }),
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { accountingEventHandler } = await import('../AccountingEventHandler');
const { FxRevaluationService } = await import('../FxRevaluationService');

const BASE = 'SAR';
const FOREIGN = 'FCU';

function seedChart() {
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inventory', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'Accounts Payable', accountType: 'liability', isGroup: false, allowPosting: true, isActive: true },
    'acc-ar': { id: 'acc-ar', code: '1130', name: 'Accounts Receivable', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true },
    'acc-fx': { id: 'acc-fx', code: '5900', name: 'FX Gain/Loss', accountType: 'expense', isGroup: false, allowPosting: true, isActive: true },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default',
      currency: BASE,
      autoPostEnabled: true,
      defaultInventoryAccountId: 'acc-inv',
      defaultPayablesAccountId: 'acc-ap',
      defaultReceivablesAccountId: 'acc-ar',
      defaultExchangeGainLossAccountId: 'acc-fx',
    },
  };
  const s = D(2026, 1, 1); const e = D(2026, 12, 31);
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': { id: 'fp-1', status: 'open', startDate: s, endDate: e },
  };
}

/** The supplier-invoice event as InvoiceService builds it. */
function supplierInvoiceEvent(total: number, currency: string, exchangeRate?: number) {
  return {
    eventType: 'SUPPLIER_INVOICE' as const,
    sourceDocumentId: 'inv-1',
    sourceModule: 'procurement' as const,
    description: 'Supplier Invoice SI-1',
    entryDate: new Date(Date.UTC(2026, 2, 1)),
    data: {
      invoiceNumber: 'SI-1',
      invoiceId: 'inv-1',
      supplierId: 'sup-1',
      supplierName: 'Supplier',
      total,
      currency,
      exchangeRate,
      lines: [{
        productId: 'p-1', productName: 'Raw', quantity: 1, unitPrice: total, totalPrice: total, taxAmount: 0,
      }],
    },
  };
}

const lineFor = (lines: Array<{ accountId: string; debit: number; credit: number }>, accountId: string) =>
  lines.find((l) => l.accountId === accountId)!;

describe('FX — foreign documents are posted in base currency', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedChart();
  });

  // ── A) initial posting converts once ──────────────────────────────────
  it('A) posts 100 FCU at 50 as 5000 base, and records the foreign amount + rate', async () => {
    const resolved = await accountingEventHandler.resolveEntry(supplierInvoiceEvent(100, FOREIGN, 50));

    expect(resolved).not.toBeNull();
    // The ledger is single-currency: the entry is in the base currency.
    expect(resolved!.currency).toBe(BASE);
    // Provenance: what it was converted FROM and AT.
    expect(resolved!.foreignCurrency).toBe(FOREIGN);
    expect(resolved!.exchangeRate).toBe(50);

    // 100 FCU x 50 = 5000 base, not the 100 face value.
    expect(lineFor(resolved!.lines, 'acc-inv').debit).toBe(5000);
    expect(lineFor(resolved!.lines, 'acc-ap').credit).toBe(5000);
    // Every monetary amount on the entry is in base.
    for (const l of resolved!.lines) {
      expect(l.debit === 0 || l.debit === 5000).toBe(true);
      expect(l.credit === 0 || l.credit === 5000).toBe(true);
    }
    // Still balanced after rounding.
    const d = resolved!.lines.reduce((s, l) => s + l.debit, 0);
    const c = resolved!.lines.reduce((s, l) => s + l.credit, 0);
    expect(d).toBe(c);
  });

  it('A) applies the app 2dp rounding policy, not raw multiplication', async () => {
    // 33.33 x 3.3333 = 111.0978... -> 111.10 at 2dp.
    const resolved = await accountingEventHandler.resolveEntry(supplierInvoiceEvent(33.33, FOREIGN, 3.3333));
    expect(lineFor(resolved!.lines, 'acc-inv').debit).toBe(111.1);
    expect(resolved!.lines.reduce((s, l) => s + l.debit, 0))
      .toBe(resolved!.lines.reduce((s, l) => s + l.credit, 0));
  });

  it('A) keeps the entry balanced when per-line rounding leaves a residual', async () => {
    // A real penny residual: two legs of 10.005 convert to 10.06 each (20.12),
    // while the single AP credit leg of 20.01 converts to 20.11. The two sides
    // are rounded independently, so they differ by exactly one cent -- which
    // firestore.rules would reject, since it requires totalDebit == totalCredit.
    const event = supplierInvoiceEvent(20.01, FOREIGN, 1.005);
    event.data.lines = [
      { productId: 'p-1', productName: 'Raw1', quantity: 1, unitPrice: 10.005, totalPrice: 10.005, taxAmount: 0 },
      { productId: 'p-2', productName: 'Raw2', quantity: 1, unitPrice: 10.005, totalPrice: 10.005, taxAmount: 0 },
    ];
    const resolved = await accountingEventHandler.resolveEntry(event);
    const d = resolved!.lines.reduce((s, l) => s + l.debit, 0);
    const c = resolved!.lines.reduce((s, l) => s + l.credit, 0);
    // Exactly balanced, not merely to the penny.
    expect(d).toBe(c);
    // Every amount is a clean 2dp value and no leg was negated to achieve it.
    for (const l of resolved!.lines) {
      expect(Math.round(l.debit * 100) / 100).toBe(l.debit);
      expect(Math.round(l.credit * 100) / 100).toBe(l.credit);
      expect(l.debit).toBeGreaterThanOrEqual(0);
      expect(l.credit).toBeGreaterThanOrEqual(0);
    }
  });

  // ── C) conversion is not cumulative ──────────────────────────────────
  it('C) re-resolving the same document does not double-convert', async () => {
    const first = await accountingEventHandler.resolveEntry(supplierInvoiceEvent(100, FOREIGN, 50));
    // The event still carries the ORIGINAL foreign amount and rate -- as it
    // does in production, where `InvoiceService` reads them off the invoice.
    const second = await accountingEventHandler.resolveEntry(supplierInvoiceEvent(100, FOREIGN, 50));
    const third = await accountingEventHandler.resolveEntry(supplierInvoiceEvent(100, FOREIGN, 50));

    const amounts = [first, second, third].map((r) => lineFor(r!.lines, 'acc-inv').debit);
    expect(amounts).toEqual([5000, 5000, 5000]);
    // 50,000 would mean the 5000 base figure was fed back through the rate.
    expect(amounts).not.toContain(250000);
  });

  // ── D) base-currency documents are untouched ─────────────────────────
  it('D) leaves a base-currency document exactly as it was', async () => {
    const resolved = await accountingEventHandler.resolveEntry(supplierInvoiceEvent(100, BASE));

    expect(resolved!.currency).toBe(BASE);
    // No FX annotation at all, rather than a rate of 1 dressed up as a conversion.
    expect(resolved!.foreignCurrency).toBeUndefined();
    expect(resolved!.exchangeRate).toBeUndefined();
    expect(lineFor(resolved!.lines, 'acc-inv').debit).toBe(100);
    expect(lineFor(resolved!.lines, 'acc-ap').credit).toBe(100);
  });

  it('D) leaves a document that declares no currency untouched', async () => {
    const event = supplierInvoiceEvent(100, BASE);
    delete (event.data as Record<string, unknown>).currency;
    const resolved = await accountingEventHandler.resolveEntry(event);
    expect(resolved!.foreignCurrency).toBeUndefined();
    expect(lineFor(resolved!.lines, 'acc-inv').debit).toBe(100);
  });

  it('D) matches the declared currency case-insensitively instead of coercing it', async () => {
    // 'sar' IS the base currency; it must not be treated as foreign and
    // converted, and it must not be silently rewritten either.
    const resolved = await accountingEventHandler.resolveEntry(supplierInvoiceEvent(100, 'sar'));
    expect(resolved!.foreignCurrency).toBeUndefined();
    expect(lineFor(resolved!.lines, 'acc-inv').debit).toBe(100);
  });

  // ── exchangeRate is mandatory for a foreign document ─────────────────
  it('refuses to post a foreign document with no exchangeRate', async () => {
    await expect(
      accountingEventHandler.resolveEntry(supplierInvoiceEvent(100, FOREIGN)),
    ).rejects.toThrow(/without a valid exchangeRate/);
  });

  it('refuses a zero, negative or non-numeric exchangeRate', async () => {
    for (const bad of [0, -5, Number.NaN, 'fifty' as unknown as number]) {
      await expect(
        accountingEventHandler.resolveEntry(supplierInvoiceEvent(100, FOREIGN, bad)),
      ).rejects.toThrow(/without a valid exchangeRate/);
    }
  });

  // ── B) revaluation books only the SUBSEQUENT difference ──────────────
  it('B) revaluation at 52 books only the +200 movement, not a second translation', async () => {
    // 100 FCU booked at 50 -> the ledger carries 5000 base.
    const posted = await accountingEventHandler.resolveEntry(supplierInvoiceEvent(100, FOREIGN, 50));
    expect(lineFor(posted!.lines, 'acc-ap').credit).toBe(5000);

    // The AP side of that same exposure, as the revaluation service sees it.
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      s1: {
        id: 's1', invoiceNumber: 'SI-1', supplierId: 'sup-1', supplierName: 'Supplier',
        status: 'posted', balance: 100, total: 100, paidAmount: 0,
        currency: FOREIGN, exchangeRate: 50,
        invoiceDate: D(2026, 2, 1), dueDate: D(2026, 3, 1),
      },
    };
    // Rate has moved: 100 FCU is now worth 5200 base.
    // `FxRate` stores target-per-base, so 1/52 base per FCU.
    mockStore.data[COLLECTIONS.FX_RATES] = {
      fx1: { id: 'fx1', baseCurrency: BASE, targetCurrency: FOREIGN, rate: 1 / 52, effectiveDate: D(2026, 6, 1) },
    };

    const run = await new FxRevaluationService().run(new Date(Date.UTC(2026, 6, 1)));

    // Only the movement between the 5000 carrying value and 5200.
    // Sign convention: owing MORE base than booked is a loss, so the aggregate
    // is negative while the liability-side movement itself is 200.
    expect(run.apLoss).toBe(200);
    expect(run.apGain).toBe(0);
    expect(run.netUnrealized).toBe(-200);

    const je = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})[0] as Record<string, unknown>;
    const lines = je.lines as Array<{ accountId: string; debit: number; credit: number }>;
    expect(lineFor(lines, 'acc-ap').credit).toBe(200);
    expect(lineFor(lines, 'acc-fx').debit).toBe(200);
    // The adjustment is 200, not the 5000 translation that double-posting would
    // have produced, and not 5200.
    expect(je.totalDebit).toBe(200);
    expect(je.totalCredit).toBe(200);

    // The invoice keeps its foreign balance; only the base equivalent moved.
    expect((mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['s1'] as Record<string, unknown>).balance).toBe(100);
    expect((mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['s1'] as Record<string, unknown>).exchangeRate).toBe(50);
  });

  it('B) refuses to revalue the same date twice', async () => {
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      s1: {
        id: 's1', invoiceNumber: 'SI-1', supplierId: 'sup-1', supplierName: 'Supplier',
        status: 'posted', balance: 100, total: 100, paidAmount: 0,
        currency: FOREIGN, exchangeRate: 50,
        invoiceDate: D(2026, 2, 1), dueDate: D(2026, 3, 1),
      },
    };
    mockStore.data[COLLECTIONS.FX_RATES] = {
      fx1: { id: 'fx1', baseCurrency: BASE, targetCurrency: FOREIGN, rate: 1 / 52, effectiveDate: D(2026, 6, 1) },
    };
    const service = new FxRevaluationService();
    await service.run(new Date(Date.UTC(2026, 6, 1)));
    expect(Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(1);

    await expect(service.run(new Date(Date.UTC(2026, 6, 1)))).rejects.toThrow(/already been posted/);
    // No second adjustment was booked.
    expect(Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(1);
  });

  it('a later run books only the movement since the previous carrying value', async () => {
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      s1: {
        id: 's1', invoiceNumber: 'SI-1', supplierId: 'sup-1', supplierName: 'Supplier',
        status: 'posted', balance: 100, total: 100, paidAmount: 0,
        currency: FOREIGN, exchangeRate: 50,
        invoiceDate: D(2026, 2, 1), dueDate: D(2026, 3, 1),
      },
    };
    const service = new FxRevaluationService();
    const setRate = (r: number) => {
      mockStore.data[COLLECTIONS.FX_RATES] = {
        fx1: { id: 'fx1', baseCurrency: BASE, targetCurrency: FOREIGN, rate: 1 / r, effectiveDate: D(2026, 6, 1) },
      };
    };

    // 30 June: 100 FCU now worth 5200 base against a 5000 carrying value.
    setRate(52);
    await service.run(new Date(Date.UTC(2026, 6, 1)));
    const invoice = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['s1'] as Record<string, unknown>;
    // The uplift is persisted: 5200 carrying - 5000 booked.
    expect(invoice.revaluedBaseAmount).toBe(200);

    // 31 July: the rate recovers to 50, so the liability is carried back down by
    // 200. Because the first run's uplift is on the invoice, this run measures
    // from 5200 and books -200 -- it does NOT re-translate the original 5000.
    setRate(50);
    const second = await service.run(new Date(Date.UTC(2026, 7, 1)));
    expect(second.netUnrealized).toBe(200);
    expect(second.apGain).toBe(200);
    expect((mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['s1'] as Record<string, unknown>).revaluedBaseAmount).toBe(0);

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Array<Record<string, unknown>>;
    expect(jes).toHaveLength(2);
    // +200 then +200 back: the reversal leg, not a second translation.
    expect(jes[1]!.totalDebit).toBe(200);
    expect(jes[1]!.totalCredit).toBe(200);
    const secondLines = jes[1]!.lines as Array<{ accountId: string; debit: number; credit: number }>;
    // Liability carried DOWN: Dr AP / Cr FX.
    expect(lineFor(secondLines, 'acc-ap').debit).toBe(200);
    expect(lineFor(secondLines, 'acc-fx').credit).toBe(200);
  });

  it('does not re-translate the original transaction across repeated runs', async () => {
    // The invariant: every posted revaluation is measured against the CARRYING
    // value, and once the rate is back to the booked rate there is nothing left
    // to book. A 5000 "translation" in any run would mean the original posting
    // was converted a second time.
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      s1: {
        id: 's1', invoiceNumber: 'SI-1', supplierId: 'sup-1', supplierName: 'Supplier',
        status: 'posted', balance: 100, total: 100, paidAmount: 0,
        currency: FOREIGN, exchangeRate: 50,
        invoiceDate: D(2026, 2, 1), dueDate: D(2026, 3, 1),
      },
    };
    const service = new FxRevaluationService();
    const setRate = (r: number) => {
      mockStore.data[COLLECTIONS.FX_RATES] = {
        fx1: { id: 'fx1', baseCurrency: BASE, targetCurrency: FOREIGN, rate: 1 / r, effectiveDate: D(2026, 6, 1) },
      };
    };

    setRate(52);
    await service.run(new Date(Date.UTC(2026, 6, 1)));
    setRate(50);
    await service.run(new Date(Date.UTC(2026, 7, 1)));

    // Rate is now back at the booked rate and the uplift is zero, so a third run
    // has nothing to book.
    setRate(50);
    await expect(service.run(new Date(Date.UTC(2026, 8, 1)))).rejects.toThrow(/Nothing to revalue/);

    const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Array<Record<string, unknown>>;
    expect(jes).toHaveLength(2);
    for (const je of jes) {
      // No run ever books the 5000 original translation.
      expect(je.totalDebit as number).toBeLessThan(5000);
    }
  });
});
