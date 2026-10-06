/**
 * REGRESSION for the audit's P0-03 â€” a DELIVERY-LESS customer invoice posted
 * with NO journal entry at all.
 *
 * Recognising AR used to be delegated entirely to `SALES_DELIVERY`. A delivery
 * posted `Dr AR / Cr Revenue`, and `CustomerInvoiceService.postInvoice` merely
 * LINKED the invoice to that entry. An invoice created without a delivery
 * therefore had no route into the ledger: it went `draft -> posted` with
 * `postedEntryId` undefined, so revenue, VAT and AR were never recognised â€”
 * while `getArAging`, `getCustomerExposure` and `PaymentService.assertInvoiceSettleable`
 * all treated the balance as a real receivable that cash could be banked
 * against. Trial Balance and AR Aging disagreed permanently and the only visible
 * symptom was a missing link in the details drawer.
 *
 * The fix adds a `CUSTOMER_INVOICE` event (Dr AR / Cr Revenue / Cr VAT Output)
 * used ONLY when there is no delivery entry to link to, so revenue is still
 * recognised exactly once.
 *
 * This suite runs the REAL `AccountingEventHandler` + `JournalService` +
 * `CustomerInvoiceService` against the seeded in-memory store, so the lines are
 * produced by the production builder rather than a canned mock.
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
  roleId: 'admin',
  permissions: ['accounting:write', 'accounting:post', 'sales:write', 'sales:approve'] as any,
}));

vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }
  /**
   * The real `Timestamp` exposes `toDate()`; `JournalService.postEntry` calls it
   * on every entry it posts. An identity `fromDate` (which returns the raw Date)
   * therefore fails on the first posting, so the mock is faithful here rather
   * than minimal.
   */
  const tsLike = (d: Date) => ({
    toDate: () => d,
    valueOf: () => d.valueOf(),
  });
  /** Normalise a stored or queried date-ish value to epoch millis. */
  const ms = (v: unknown): number | null => {
    if (v instanceof Date) return v.getTime();
    if (v && typeof v === 'object' && typeof (v as { toDate?: unknown }).toDate === 'function') {
      return (v as { toDate: () => Date }).toDate().getTime();
    }
    if (typeof v === 'number') return v;
    return null;
  };

  /**
   * Real constraint evaluation, including the date-range operators.
   * `FiscalPeriodService.getOpenPeriodForDate` queries
   * `status == 'open' AND startDate <= ts` and then filters `endDate`
   * client-side, so a mock that only handled `==` would silently find no period
   * at all â€” making every posting test here pass or fail for the wrong reason.
   */
  function matches(doc: Record<string, unknown>, c: { field: string; op: string; value: unknown }): boolean {
    const actual = doc[c.field];
    switch (c.op) {
      case '==':
        return actual === c.value;
      case '!=':
        return actual !== c.value;
      case 'in':
        return Array.isArray(c.value) && (c.value as unknown[]).includes(actual);
      case '>=':
      case '<=':
      case '>':
      case '<': {
        const a = ms(actual);
        const b = ms(c.value);
        if (a === null || b === null) return false;
        if (c.op === '>=') return a >= b;
        if (c.op === '<=') return a <= b;
        if (c.op === '>') return a > b;
        return a < b;
      }
      default:
        return true;
    }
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
    // `where()` returns a DESCRIPTOR that `query()` parses â€” it does not mutate
    // shared state, which is how the real SDK composes a query.
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as { col?: string; constraints?: { field: string; op: string; value: unknown }[] };
      const colData = mockStore.data[qObj.col ?? ''];
      if (!colData) return { docs: [], size: 0, empty: true };
      const constraints = qObj.constraints ?? [];
      const entries = Object.entries(colData).filter(([, d]) =>
        constraints.every((c) => matches(d as Record<string, unknown>, c)));
      return {
        docs: entries.map(([id, d]) => ({
          id,
          exists: () => true,
          // Firestore does not store the generated document id in the body.
          data: () => { const { id: _id, ...rest } = d as Record<string, unknown>; return rest; },
        })),
        size: entries.length,
        empty: entries.length === 0,
      };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const docData = mockStore.data[ref.col]?.[ref.id];
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    }),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => tsLike(mockTimestamp)),
    Timestamp: { now: vi.fn(() => tsLike(mockTimestamp)), fromDate: vi.fn((d: Date) => tsLike(d)) },
    deleteDoc: vi.fn(async () => undefined),
    updateDoc: vi.fn(async () => undefined),
    setDoc: vi.fn(async () => undefined),
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
            }
          });
        },
        delete: () => undefined,
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const txOps: (() => void)[] = [];
      const transaction = {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
            }
          });
        },
        get: vi.fn(async (ref: { col: string; id: string }) => {
          const docData = mockStore.data[ref.col]?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        }),
      };
      const result = await fn(transaction);
      txOps.forEach((op) => op());
      return result;
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

let jeCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(() => `JE-${String(++jeCounter).padStart(4, '0')}`),
  },
}));

const { customerInvoiceService } = await import('../CustomerInvoiceService');

// â”€â”€ Fixtures â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function seedAccount(id: string, code: string, name: string, accountType: string) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][id] = {
    id, code, name, accountType, level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedSettings(over: Record<string, unknown> = {}) {
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', currency: 'EGP', autoPostEnabled: true,
      defaultReceivablesAccountId: 'acc-ar',
      defaultRevenueAccountId: 'acc-rev',
      defaultVatPayableAccountId: 'acc-vat',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
      ...over,
    },
  };
}

function seedOpenPeriod() {
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': {
      id: 'fp-1', name: '2026-06', status: 'open',
      startDate: new Date('2026-06-01'), endDate: new Date('2026-06-30'),
      depreciationPeriods: [],
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

function seedCustomer() {
  mockStore.data[COLLECTIONS.CUSTOMERS] = {
    'cust-1': {
      id: 'cust-1', code: 'C1', name: 'Test Customer',
      // No credit limit => the credit gate is a no-op for these fixtures.
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

/** A DRAFT invoice with NO `deliveryId` â€” the case that used to post nothing. */
function seedDraftInvoice(over: Record<string, unknown> = {}) {
  mockStore.data[COLLECTIONS.CUSTOMER_INVOICES] = {
    'inv-1': {
      id: 'inv-1', invoiceNumber: 'CIN-0001',
      customerId: 'cust-1', customerName: 'Test Customer',
      status: 'draft',
      invoiceDate: new Date('2026-06-15'),
      dueDate: new Date('2026-07-15'),
      currency: 'EGP', exchangeRate: 1,
      subtotal: 100, discountTotal: 0, taxTotal: 0, total: 100,
      paidAmount: 0, balance: 100,
      lines: [{ productId: 'p1', productName: 'Widget', quantity: 1, unitPrice: 100, totalPrice: 100 }],
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
      ...over,
    },
  };
}

/** A draft invoice LINKED to a delivery that already has a posted JE. */
function seedDeliveryLinkedInvoice() {
  seedDraftInvoice({ deliveryId: 'del-1' });
  mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {
    'je-delivery': {
      id: 'je-delivery', entryNumber: 'JE-0001', status: 'posted',
      sourceModule: 'sales', sourceDocumentType: 'sales_delivery', sourceDocumentId: 'del-1',
      periodId: 'fp-1', totalDebit: 100, totalCredit: 100,
      lines: [
        { id: 'line-1', accountId: 'acc-ar', accountCode: '1130', accountName: 'AR', debit: 100, credit: 0 },
        { id: 'line-2', accountId: 'acc-rev', accountCode: '4100', accountName: 'Revenue', debit: 0, credit: 100 },
      ],
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

/** Entries as `[storeKey, doc]` â€” Firestore keeps the generated id OUT of the body. */
function journalEntryRows() {
  return Object.entries(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
}
function customerInvoiceRows() {
  return journalEntryRows().filter(([, e]) => e.sourceDocumentType === 'customer_invoice');
}

beforeEach(() => {
  mockStore.data = {};
  mockStore.docCounter = 0;
  jeCounter = 0;
  vi.clearAllMocks();
  seedAccount('acc-ar', '1130', 'Accounts Receivable', 'asset');
  seedAccount('acc-rev', '4100', 'Sales Revenue', 'revenue');
  seedAccount('acc-vat', '4105', 'VAT Output', 'liability');
  seedSettings();
  seedOpenPeriod();
  seedCustomer();
});

describe('P0-03 â€” a delivery-less customer invoice posts its OWN journal entry', () => {
  it('recognises revenue and receivables instead of posting nothing', async () => {
    seedDraftInvoice();
    const posted = await customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    const rows = customerInvoiceRows();
    expect(rows).toHaveLength(1);
    const entry = rows[0]![1];
    expect(entry.status).toBe('posted');
    expect(entry.sourceDocumentId).toBe('inv-1');
    expect(entry.sourceModule).toBe('sales');
    // The link the details drawer was missing.
    expect(posted.postedEntryId).toBe(rows[0]![0]);
    expect(posted.status).toBe('posted');
  });

  it('books Dr AR total / Cr Revenue net, and the entry balances', async () => {
    seedDraftInvoice();
    await customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    const lines = customerInvoiceRows()[0]![1].lines as Array<Record<string, number | string>>;
    const ar = lines.find((l) => l.accountId === 'acc-ar')!;
    const rev = lines.find((l) => l.accountId === 'acc-rev')!;
    expect(ar.debit).toBe(100);
    expect(ar.credit).toBe(0);
    expect(rev.credit).toBe(100);
    expect(rev.debit).toBe(0);

    const entry = customerInvoiceRows()[0]![1];
    expect(entry.totalDebit).toBe(entry.totalCredit);
  });

  it('treats a DISCOUNT as a reduction of revenue, not a negative expense', async () => {
    // subtotal 100, discount 20, tax 0 => Dr AR 80 / Cr Revenue 80
    seedDraftInvoice({ subtotal: 100, discountTotal: 20, taxTotal: 0, total: 80, balance: 80 });
    await customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    const lines = customerInvoiceRows()[0]![1].lines as Array<Record<string, number | string>>;
    expect(lines.find((l) => l.accountId === 'acc-ar')!.debit).toBe(80);
    expect(lines.find((l) => l.accountId === 'acc-rev')!.credit).toBe(80);
    const entry = customerInvoiceRows()[0]![1];
    expect(entry.totalDebit).toBe(80);
    expect(entry.totalCredit).toBe(80);
  });

  it('adds a VAT output line and still balances: Dr AR = net + tax', async () => {
    // subtotal 100, tax 15 => Dr AR 115 / Cr Revenue 100 / Cr VAT 15
    seedDraftInvoice({ subtotal: 100, discountTotal: 0, taxTotal: 15, total: 115, balance: 115 });
    await customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    const lines = customerInvoiceRows()[0]![1].lines as Array<Record<string, number | string>>;
    expect(lines.find((l) => l.accountId === 'acc-ar')!.debit).toBe(115);
    expect(lines.find((l) => l.accountId === 'acc-rev')!.credit).toBe(100);
    expect(lines.find((l) => l.accountId === 'acc-vat')!.credit).toBe(15);
    const entry = customerInvoiceRows()[0]![1];
    expect(entry.totalDebit).toBe(entry.totalCredit);
    expect(entry.totalDebit).toBe(115);
  });

  it('handles discount AND tax together without losing a cent', async () => {
    // subtotal 200, discount 50, tax 15 => net 150, total 165
    seedDraftInvoice({ subtotal: 200, discountTotal: 50, taxTotal: 15, total: 165, balance: 165 });
    await customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');
    const entry = customerInvoiceRows()[0]![1];
    expect(entry.totalDebit).toBe(165);
    expect(entry.totalCredit).toBe(165);
  });

  it('does NOT double-recognise revenue for a DELIVERY-linked invoice', async () => {
    // The delivery already posted Dr AR / Cr Revenue. A second entry would book
    // the same sale twice.
    seedDeliveryLinkedInvoice();
    const posted = await customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');

    expect(customerInvoiceRows()).toHaveLength(0);
    expect(posted.postedEntryId).toBe('je-delivery');
    // Still exactly one entry in total â€” the delivery's.
    expect(journalEntryRows()).toHaveLength(1);
  });
});

describe('P0-03 â€” fail loudly rather than post an invoice with no ledger entry', () => {
  it('refuses and stays draft when the AR/Revenue accounts are not configured', async () => {
    seedSettings({ defaultReceivablesAccountId: undefined, defaultRevenueAccountId: undefined });
    seedDraftInvoice();

    await expect(customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/not configured/i);

    // The critical assertion: NOT posted, and NO entry committed.
    expect(mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]!['inv-1']!.status).toBe('draft');
    expect(customerInvoiceRows()).toHaveLength(0);
  });

  it('refuses a VAT-bearing invoice when no VAT output account is configured', async () => {
    // Silently dropping the tax from the ledger would understate the liability,
    // so the whole posting is refused instead.
    seedSettings({ defaultVatPayableAccountId: undefined });
    seedDraftInvoice({ taxTotal: 15, total: 115, balance: 115 });
    await expect(customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/not configured/i);
    expect(mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]!['inv-1']!.status).toBe('draft');
    expect(customerInvoiceRows()).toHaveLength(0);
  });

  it('refuses when auto-posting is disabled, with its own actionable message', async () => {
    seedSettings({ autoPostEnabled: false });
    seedDraftInvoice();
    await expect(customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/Auto-posting is disabled/i);
    expect(mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]!['inv-1']!.status).toBe('draft');
    expect(customerInvoiceRows()).toHaveLength(0);
  });

  it('refuses to post into a CLOSED fiscal period and leaves NOTHING posted', async () => {
    seedOpenPeriod();
    mockStore.data[COLLECTIONS.FISCAL_PERIODS]!['fp-1']!.status = 'closed';
    seedDraftInvoice();

    await expect(customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow();

    // The invoice must not be marked posted.
    expect(mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]!['inv-1']!.status).toBe('draft');
    expect(mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]!['inv-1']!.postedEntryId).toBeUndefined();

    // No POSTED entry may exist. `emit` is `createDraft` + `postEntry` as two
    // writes, so a refused post leaves an unposted DRAFT behind — the same
    // behaviour every other event already has, and harmless because a draft is
    // not in the ledger and reports are posted-only. What must never exist is a
    // posted entry for an invoice that did not post.
    const posted = journalEntryRows().filter(([, e]) => e.status === 'posted');
    expect(posted).toHaveLength(0);
  });

  it('still refuses to post an invoice that is already posted', async () => {
    seedDraftInvoice({ status: 'posted' });
    await expect(customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/Only draft invoices/);
    expect(customerInvoiceRows()).toHaveLength(0);
  });
});

describe('P0-03 â€” the entry is stamped from the invoice snapshot, not a live read', () => {
  it('uses the invoiceDate as the entry date, so the period is not shifted to today', async () => {
    seedDraftInvoice();
    await customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');
    const entry = customerInvoiceRows()[0]![1];
    // fp-1 covers June 2026 and the invoice is dated 2026-06-15; if the handler
    // used `new Date()` the entry would land outside the open period and be
    // refused outright.
    expect(entry.entryDate).toBeDefined();
    expect(entry.periodId).toBe('fp-1');
  });

  it('carries the customer name snapshotted at creation', async () => {
    seedDraftInvoice({ customerName: 'Renamed After The Fact' });
    await customerInvoiceService.postInvoice('inv-1', 'user-1', 'user@test.com');
    const lines = customerInvoiceRows()[0]![1].lines as Array<Record<string, string>>;
    expect(String(lines[0]!.description)).toContain('Renamed After The Fact');
  });
});
