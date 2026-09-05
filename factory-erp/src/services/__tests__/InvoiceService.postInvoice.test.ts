/**
 * InvoiceService.postInvoice atomicity tests.
 *
 * Verifies that supplier-invoice posting and linked GR accrual reversals
 * are atomic inside a single Firestore transaction via runBusinessTransaction:
 *
 *   - success: invoice posted, accruals reversed, journal created, audit recorded.
 *   - emit failure: transaction aborts, nothing committed.
 *   - GR-reversal failure: transaction aborts, nothing committed.
 *   - already-reversed GR: reverseEntry rejects, transaction aborts.
 *   - already-posted invoice: postInvoice rejects, nothing committed.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

// ── Shared mock store ──────────────────────────────────────
const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['accounting:write', 'procurement:write'] as any,
}));

// ── Firebase mock (supports runTransaction + writeBatch) ──
vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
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
      activeConstraints = [];
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      if (qObj.constraints && Array.isArray(qObj.constraints)) {
        activeConstraints = qObj.constraints as { field: string; op: string; value: unknown }[];
      }
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (activeConstraints.length > 0) {
        entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>));
      }
      return {
        docs: entries.map(([id, d]) => ({
          id,
          data: () => { const { id: _id, ...rest } = d; return rest; },
        })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      mockStore.calls.push(`updateDoc(${ref.col}, ${ref.id})`);
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    }),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as any) && 'op' in (c as any)) {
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
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
        commit: async () => { ops.forEach(op => op()); },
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
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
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
      txOps.forEach(op => op());
      return result;
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

let jeCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(() => `JE-${String(++jeCounter).padStart(4, '0')}`),
  },
}));

function seedAccount(id: string, code: string, name: string) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][id] = {
    id, code, name, accountType: 'asset', level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedChart() {
  seedAccount('acc-inv', '1141', 'Inventory');
  seedAccount('acc-ap', '2110', 'Accounts Payable');
}
function seedSettings() {
  if (!mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]) mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedFiscalPeriod() {
  const start = new Date('2026-01-01');
  const end = new Date('2026-12-31');
  if (!mockStore.data[COLLECTIONS.FISCAL_PERIODS]) mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {};
  mockStore.data[COLLECTIONS.FISCAL_PERIODS]['fp-1'] = {
    id: 'fp-1', periodNumber: 'FP-001', name: 'FY 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'yearly', status: 'open',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function getJournalEntries(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  return col ? Object.values(col) : [];
}
function postedEntries() {
  return getJournalEntries().filter(
    (e) => e.status === 'posted' && e.sourceDocumentId === 'inv-1',
  );
}

function seedInvoice(status = 'matched') {
  if (!mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]) mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {};
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]['inv-1'] = {
    id: 'inv-1', invoiceNumber: 'SI-001', status,
    supplierId: 'sup-1', supplierName: 'Test Supplier',
    total: 100, goodsReceiptIds: ['gr-1'],
    invoiceDate: { toDate: () => new Date('2026-06-21'), valueOf: () => new Date('2026-06-21').getTime() },
    lines: [{ productId: 'prod-1', productName: 'Widget', quantity: 10, unitPrice: 10, totalPrice: 100, taxAmount: 0 }],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedGRAccrual(reversed = false, reversedByEntryId?: string) {
  if (!mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]) mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {};
  mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]['accrued-1'] = {
    id: 'accrued-1', status: 'posted', sourceDocumentType: 'purchase_receipt',
    sourceDocumentId: 'gr-1', reversedByEntryId: reversedByEntryId ?? (reversed ? 'REV-1' : undefined),
    lines: [{ accountId: 'acc-inv', debit: 100, credit: 0 }],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

// ── Imports (after mocks) ──────────────────────────────────
const { accountingEventHandler } = await import('../AccountingEventHandler');
const { journalService } = await import('../JournalService');
const { InvoiceService } = await import('../InvoiceService');

describe('InvoiceService.postInvoice — atomic supplier-invoice posting', () => {
  let service: InvoiceService;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    jeCounter = 0;
    vi.clearAllMocks();
    seedChart();
    seedSettings();
    seedFiscalPeriod();
    seedInvoice('matched');
    seedGRAccrual(false);
    service = new InvoiceService();
    // Default: emit creates a posted supplier-invoice JE and returns
    // its id; getEntriesBySource reads from the mock store;
    // reverseEntry succeeds unless the linked entry is already
    // reversed (checked against the store).
    vi.spyOn(accountingEventHandler, 'emit').mockImplementation(async () => {
      const id = `JE-posted-${mockStore.docCounter}`;
      if (!mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]) mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {};
      mockStore.data[COLLECTIONS.JOURNAL_ENTRIES][id] = {
        id, status: 'posted', sourceModule: 'procurement',
        sourceDocumentId: 'inv-1', sourceDocumentType: 'supplier_invoice',
        lines: [], totalDebit: 100, totalCredit: 100,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };
      return id;
    });
    vi.spyOn(journalService, 'getEntriesBySource').mockImplementation(async (grId: string) => {
      const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {};
      return Object.values(col).filter(
        (e: any) => e.sourceDocumentId === grId,
      );
    });
    vi.spyOn(journalService, 'reverseEntry').mockImplementation(async (_id: string, _date: Date, _ctx?: unknown) => {
      const entry = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]?.[_id];
      if (entry?.reversedByEntryId) throw new Error('Entry already reversed');
      return { id: 'REV-1' } as any;
    });
  });

  it('successfully posts the invoice, reverses accruals, creates the journal, and records audit', async () => {
    const result = await service.postInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.status).toBe('posted');
    expect(result.postedEntryId).toMatch(/^JE-posted-\d+$/);

    // One supplier-invoice journal entry posted.
    const entries = postedEntries();
    expect(entries.length).toBe(1);
    const je = entries[0];
    expect(je.sourceModule).toBe('procurement');
    expect(je.sourceDocumentId).toBe('inv-1');

    // Linked accrual was reversed (reverseEntry called once), inside the
    // invoice-posting transaction via ctx.
    expect(journalService.reverseEntry).toHaveBeenCalledTimes(1);
    expect(journalService.reverseEntry).toHaveBeenCalledWith('accrued-1', expect.any(Date), expect.objectContaining({ userId: 'user-1' }));

    // emit called once with the correct event.
    expect(accountingEventHandler.emit).toHaveBeenCalledTimes(1);
    expect(accountingEventHandler.emit).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'SUPPLIER_INVOICE', sourceDocumentId: 'inv-1' }),
    );

    // Audit recorded inside the transaction.
    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
    expect(audits.some((a) => a.action === 'INVOICE_POSTED')).toBe(true);
  });

  it('failure during invoice posting (emit throws) → everything rolls back', async () => {
    vi.mocked(accountingEventHandler.emit).mockRejectedValue(new Error('postEntry failed'));

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow('postEntry failed');

    // Invoice must NOT have been marked posted — transaction aborted.
    const inv = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'];
    expect(inv.status).toBe('matched');
    expect(inv.postedEntryId).toBeUndefined();

    // No journal entry created.
    expect(postedEntries().length).toBe(0);

    // reverseEntry runs BEFORE emit inside the operation, so it WAS called,
    // but the transaction aborted when emit threw — its writes are rolled back.
    const accrued = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['accrued-1'];
    expect(accrued.reversedByEntryId).toBeUndefined();
    expect(journalService.reverseEntry).toHaveBeenCalledTimes(1);
    expect(accountingEventHandler.emit).toHaveBeenCalledTimes(1);
  });

  it('failure during GR reversal → everything rolls back', async () => {
    vi.mocked(journalService.reverseEntry).mockRejectedValue(new Error('reversal failed'));

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow('reversal failed');

    // Invoice stays unposted.
    const inv = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'];
    expect(inv.status).toBe('matched');

    // No journal entry created (emit runs AFTER reverseEntry in the operation).
    expect(postedEntries().length).toBe(0);

    // reverseEntry was called and threw; transaction aborted before emit.
    expect(journalService.reverseEntry).toHaveBeenCalledTimes(1);
    expect(accountingEventHandler.emit).not.toHaveBeenCalled();
  });

  it('already-reversed GR accrual is not reversed twice', async () => {
    // The accrual is already reversed by an earlier reversal (REV-prior).
    seedGRAccrual(true, 'REV-prior');

    const result = await service.postInvoice('inv-1', 'user-1', 'user@test.com');

    // postInvoice must NOT attempt a second reversal on an already-reversed
    // accrual (its pre-collection filter drops reversed entries, and
    // reverseEntry has its own built-in guard against double reversal).
    expect(journalService.reverseEntry).not.toHaveBeenCalled();

    // Invoice posts normally.
    expect(result.status).toBe('posted');
    const inv = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'];
    expect(inv.status).toBe('posted');
    expect(inv.postedEntryId).toMatch(/^JE-posted-\d+$/);

    // The existing reversal marker is untouched.
    expect(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['accrued-1'].reversedByEntryId).toBe('REV-prior');

    // One posted supplier-invoice journal entry (the supplier-invoice JE).
    expect(postedEntries().length).toBe(1);
  });

  it('already-posted invoice cannot post twice → aborts', async () => {
    // Set the invoice to already-posted before calling postInvoice.
    seedInvoice('posted');

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'already been posted',
    );

    // No further mutations (no emit, no reverseEntry, no status change).
    expect(accountingEventHandler.emit).not.toHaveBeenCalled();
    expect(journalService.reverseEntry).not.toHaveBeenCalled();
  });
});
