/**
 * InvoiceService.postInvoice atomicity tests.
 *
 * Verifies that supplier-invoice posting and linked GR accrual reversals
 * are atomic inside a single Firestore transaction via runBusinessTransaction:
 *
 *   - success: accrual reversed (real reverseEntries) + supplier JE + balances
 *              + invoice status + audit all commit in ONE unit.
 *   - resolve failure (no accounting): throws AccountingPostingError, nothing
 *              committed.
 *   - GR-reversal failure: transaction aborts, nothing committed.
 *   - already-reversed GR accrual: skipped (no second reversal), invoice posts.
 *   - already-posted invoice: postInvoice rejects, nothing touched.
 *
 * The supplier JE lines come from AccountingEventHandler.resolveEntry (the
 * asynchronous, non-transactional configuration/account reads); the inline
 * JE, the reversal, and the balance upserts all happen inside the caller's
 * transaction, so there is no committed "accruals reversed, invoice not
 * posted" state.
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
  permissions: ['accounting:write', 'accounting:post', 'procurement:write'] as any,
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
  if (!col) return [];
  return Object.entries(col).map(([id, doc]) => ({ id, ...doc }));
}
function postedEntries() {
  return getJournalEntries().filter(
    (e) => e.status === 'posted' && e.sourceDocumentId === 'inv-1',
  );
}

function seedPO() {
  if (!mockStore.data[COLLECTIONS.PURCHASE_ORDERS]) mockStore.data[COLLECTIONS.PURCHASE_ORDERS] = {};
  mockStore.data[COLLECTIONS.PURCHASE_ORDERS]['po-1'] = {
    id: 'po-1', poNumber: 'PO-001', supplierId: 'sup-1', status: 'completed',
    items: [
      { productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 10, unit: 'pc', unitPrice: 10, totalPrice: 100 },
    ],
    subtotal: 100, tax: 0, total: 100,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
/**
 * The posted goods receipt `inv-1` bills against. Previously this suite seeded
 * only the accrual JOURNAL ENTRY keyed `gr-1` and never the receipt document
 * itself, which was invisible while posting read documents only. The
 * supplier-invoice integrity boundary requires the receipt to exist and to be
 * `posted`, so the fixture now carries the document the entry was describing.
 */
function seedGR() {
  if (!mockStore.data[COLLECTIONS.GOODS_RECEIPTS]) mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {};
  mockStore.data[COLLECTIONS.GOODS_RECEIPTS]['gr-1'] = {
    id: 'gr-1', grNumber: 'GR-001', purchaseOrderId: 'po-1', warehouseId: 'wh-1',
    receivedBy: 'user-1', status: 'posted',
    items: [
      { productId: 'prod-1', productCode: 'P1', productName: 'Widget', quantity: 10, unit: 'pc', unitPrice: 10, totalPrice: 100 },
    ],
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedInvoice(status = 'matched', matchStatus?: 'fully_matched' | 'partial_match' | 'mismatch' | 'pending') {
  if (!mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]) mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {};
  mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]['inv-1'] = {
    id: 'inv-1', invoiceNumber: 'SI-001', status, matchStatus,
    supplierId: 'sup-1', supplierName: 'Test Supplier',
    purchaseOrderId: 'po-1', purchaseOrderNumber: 'PO-001',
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
    entryNumber: 'JE-9000',
    // A REAL purchase_receipt accrual: balanced `Dr Inventory / Cr AP`, with the
    // denormalised account code/name the deployed journal rules require. The
    // previous fixture was `Dr 100 / Cr 0` with no codes, which no accrual has
    // ever looked like; a proportional reversal now validates the lines it is
    // handed, and that correctly refused the malformed shape.
    totalDebit: 100,
    totalCredit: 100,
    lines: [
      { id: 'line-1', accountId: 'acc-inv', accountCode: '1141', accountName: 'Inventory', debit: 100, credit: 0 },
      { id: 'line-2', accountId: 'acc-ap', accountCode: '2110', accountName: 'Accounts Payable', debit: 0, credit: 100 },
    ],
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
    vi.restoreAllMocks();
    seedChart();
    seedSettings();
    seedFiscalPeriod();
    seedPO();
    seedGR();
    seedInvoice('matched');
    seedGRAccrual(false);
    service = new InvoiceService();
  });

  it('successfully posts the invoice, reverses accruals, creates the journal, and records audit atomically', async () => {
    const reverseSpy = vi.spyOn(journalService, 'reverseEntries');

    const result = await service.postInvoice('inv-1', 'user-1', 'user@test.com');

    expect(result.status).toBe('posted');
    expect(result.postedEntryId).toMatch(/^mock-\d+$/);
    expect(result.postedBy).toBe('user-1');
    expect(result.postedAt).toBeDefined();

    // Exactly one posted supplier-invoice journal entry (sourceDocumentId
    // 'inv-1'); the reversal was for the GR accrual (sourceDocumentId 'gr-1').
    const entries = postedEntries();
    expect(entries.length).toBe(1);
    const je = entries[0];
    expect(je.sourceModule).toBe('procurement');
    expect(je.sourceDocumentType).toBe('supplier_invoice');
    expect(je.currency).toBe('SAR');
    expect(je.entryNumber).toBe('JE-0001');
    expect(je.periodId).toBe('fp-1');
    expect(je.postedBy).toBe('user-1');
    expect(je.postedAt).toBeDefined();
    expect((je.lines as Array<{ id: string; accountId: string; debit: number; credit: number }>).map(l => l.id)).toEqual(['line-1', 'line-2']);
    expect(je.totalDebit).toBe(100);
    expect(je.totalCredit).toBe(100);

    // The linked GR accrual was reversed inside the SAME transaction via the
    // real reverseEntries path.
    expect(reverseSpy).toHaveBeenCalledTimes(1);
    expect(reverseSpy).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'accrued-1', reversalNumber: 'JE-0002' })],
      expect.objectContaining({ userId: 'user-1' }),
      [{ periodId: 'fp-1', lines: expect.any(Array) }],
    );
    const accrued = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['accrued-1'];
    expect(accrued.status).toBe('reversed');
    expect(accrued.reversedByEntryId).toMatch(/^mock-\d+$/);

    // The reversal journal entry carries swapped lines + the original link.
    const revEntry = getJournalEntries().find((e) => e.id === accrued.reversedByEntryId);
    expect(revEntry).toBeDefined();
    expect(revEntry!.sourceDocumentId).toBe('gr-1');
    expect(revEntry!.sourceDocumentType).toBe('purchase_receipt');
    expect(revEntry!.reversesEntryId).toBe('accrued-1');
    expect(revEntry!.periodId).toBe('fp-1');
    const revLine = (revEntry!.lines as Array<{ id: string; debit: number; credit: number }>)[0];
    expect(revLine.id).toBe('rev-line-1');
    expect(revLine.debit).toBe(0);
    expect(revLine.credit).toBe(100);

    // Account balances were upserted for the supplier JE AND the reversal.
    const balances = Object.values(mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] ?? {});
    const invBal = balances.find((b: any) => b.accountId === 'acc-inv' && b.periodId === 'fp-1');
    expect(invBal).toBeDefined();
    // supplier JE debits inventory 100, the reversal credits it 100 → net zero.
    expect(invBal!.periodDebit).toBe(100);
    expect(invBal!.periodCredit).toBe(100);
    const apBal = balances.find((b: any) => b.accountId === 'acc-ap' && b.periodId === 'fp-1');
    expect(apBal).toBeDefined();
    expect(apBal!.periodCredit).toBe(100);

    // Audit recorded inside the transaction.
    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
    expect(audits.some((a) => a.action === 'INVOICE_POSTED')).toBe(true);
    expect(audits.some((a) => a.action === 'JOURNAL_ENTRY_REVERSED')).toBe(true);
  });

  it('refuses to post when the persisted totals do not match the lines', async () => {
    // A direct client write can still alter a `matched` invoice (the rules freeze
    // lines/total only once the invoice is RECOGNISED). Here the line claims a
    // unit price of 20 (so 10 x 20 = 200) while the stored total is still 100:
    // posting it would book 100 of inventory against a line that says 200.
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1']!.lines = [
      { productId: 'prod-1', productName: 'Widget', quantity: 10, unitPrice: 20, totalPrice: 100, taxAmount: 0 },
    ];

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/do not match its lines/);

    expect(postedEntries().length).toBe(0);
    expect(mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1']!.status).toBe('matched');
  });

  it('cancels a draft invoice with reason and audit metadata', async () => {
    seedInvoice('draft');

    await service.cancelInvoice('inv-1', 'user-1', 'user@test.com', 'Supplier duplicate');

    const invoice = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'];
    expect(invoice.status).toBe('cancelled');
    expect(invoice.cancelledBy).toBe('user-1');
    expect(invoice.cancelledAt).toBeDefined();
    expect(invoice.cancelReason).toBe('Supplier duplicate');
  });

  it('failure when resolveEntry yields no posting → AccountingPostingError, nothing committed', async () => {
    vi.spyOn(accountingEventHandler, 'resolveEntry').mockResolvedValue(null);

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'Failed to post the accounting journal entry for this invoice.',
    );

    // Invoice must NOT have been marked posted — transaction never opened.
    const inv = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'];
    expect(inv.status).toBe('matched');
    expect(inv.postedEntryId).toBeUndefined();

    // No journal entry created, no reversal attempted.
    expect(postedEntries().length).toBe(0);
    const accrued = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['accrued-1'];
    expect(accrued.reversedByEntryId).toBeUndefined();
  });

  it('failure during GR reversal → everything rolls back', async () => {
    vi.spyOn(journalService, 'reverseEntries').mockRejectedValue(new Error('reversal failed'));

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow('reversal failed');

    // Invoice stays unposted.
    const inv = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'];
    expect(inv.status).toBe('matched');

    // No journal entry created (supplier JE is written inside the same txn).
    expect(postedEntries().length).toBe(0);

    // reverseEntries was called inside the transaction and threw → the whole
    // operation (accrual reversal + supplier JE + invoice status) aborted.
    const accrued = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['accrued-1'];
    expect(accrued.reversedByEntryId).toBeUndefined();
    expect(accrued.status).toBe('posted');
  });

  it('already-reversed GR accrual is skipped, not reversed twice', async () => {
    // The accrual is already reversed by an earlier reversal (REV-prior).
    seedGRAccrual(true, 'REV-prior');
    const reverseSpy = vi.spyOn(journalService, 'reverseEntries');

    const result = await service.postInvoice('inv-1', 'user-1', 'user@test.com');

    // postInvoice's pre-collection filter drops already-reversed entries, so
    // reverseEntries is called with an empty item list (no second reversal).
    expect(reverseSpy).toHaveBeenCalledTimes(1);
    expect(reverseSpy).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ userId: 'user-1' }),
      [{ periodId: 'fp-1', lines: expect.any(Array) }],
    );

    // Invoice posts normally.
    expect(result.status).toBe('posted');
    const inv = mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'];
    expect(inv.status).toBe('posted');
    expect(inv.postedEntryId).toMatch(/^mock-\d+$/);

    // The existing reversal marker is untouched.
    expect(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['accrued-1'].reversedByEntryId).toBe('REV-prior');

    // One posted supplier-invoice journal entry.
    expect(postedEntries().length).toBe(1);
  });

  it('already-posted invoice cannot post twice → aborts', async () => {
    // Set the invoice to already-posted before calling postInvoice.
    seedInvoice('posted');
    const reverseSpy = vi.spyOn(journalService, 'reverseEntries');
    const resolveSpy = vi.spyOn(accountingEventHandler, 'resolveEntry');

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'already been posted',
    );

    // No further mutations (no resolveEntry, no reverseEntries, no status change).
    expect(resolveSpy).not.toHaveBeenCalled();
    expect(reverseSpy).not.toHaveBeenCalled();
  });

  it('rejects a draft discovered by the fresh transactional read', async () => {
    seedInvoice('draft', 'pending');
    const staleMatchedInvoice = {
      ...mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'],
      status: 'matched',
      matchStatus: 'fully_matched',
    };
    vi.spyOn(service, 'getById').mockResolvedValue(staleMatchedInvoice as never);
    const reverseSpy = vi.spyOn(journalService, 'reverseEntries');

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'Only matched invoices can be posted',
    );

    expect(reverseSpy).not.toHaveBeenCalled();
    expect(getJournalEntries()).toHaveLength(1);
    expect(mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'].status).toBe('draft');
    expect(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['accrued-1'].status).toBe('posted');
  });

  it.each([
    ['cancelled', undefined],
    ['matched', 'pending'],
    ['matched', 'mismatch'],
  ] as const)('rejects invoice state %s/%s without posting', async (status, matchStatus) => {
    seedInvoice(status, matchStatus);
    const resolveSpy = vi.spyOn(accountingEventHandler, 'resolveEntry');
    const reverseSpy = vi.spyOn(journalService, 'reverseEntries');

    await expect(service.postInvoice('inv-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'Only matched invoices can be posted',
    );

    expect(resolveSpy).not.toHaveBeenCalled();
    expect(reverseSpy).not.toHaveBeenCalled();
    expect(postedEntries()).toHaveLength(0);
    expect(mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1'].status).toBe(status);
  });

  it('G10: invoice + reversal audits carry before/after field snapshots (action names unchanged)', async () => {
    const result = await service.postInvoice('inv-1', 'user-1', 'user@test.com');

    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, any>[];
    const posted = audits.filter((a) => a.action === 'INVOICE_POSTED');
    // Two docs for the same action (pre-existing ctx + options-audit pair).
    expect(posted).toHaveLength(2);

    // In-transaction entry: existing keys intact + changed-field snapshots.
    const ctxEntry = posted.find((a) => 'reversedAccruals' in (a.details as Record<string, unknown>));
    expect(ctxEntry).toBeDefined();
    expect(ctxEntry!.details.invoiceNumber).toBe('SI-001');
    expect(ctxEntry!.details.reversedAccruals).toBe(1);
    expect(ctxEntry!.details.before).toEqual({ status: 'matched' });
    expect(ctxEntry!.details.after).toEqual({ status: 'posted', postedEntryId: result.postedEntryId });

    // Options-audit entry: existing keys intact + same snapshots.
    const optEntry = posted.find((a) => 'supplierId' in (a.details as Record<string, unknown>));
    expect(optEntry).toBeDefined();
    expect(optEntry!.details.supplierId).toBe('sup-1');
    expect(optEntry!.details.before).toEqual({ status: 'matched' });
    expect(optEntry!.details.after).toEqual({ status: 'posted', postedEntryId: result.postedEntryId });

    // The linked accrual reversal audit snapshots the original's transition.
    const reversals = audits.filter((a) => a.action === 'JOURNAL_ENTRY_REVERSED');
    expect(reversals).toHaveLength(1);
    expect(reversals[0]!.details.originalEntryNumber).toBe('JE-9000');
    expect(reversals[0]!.details.before).toEqual({ status: 'posted' });
    expect(reversals[0]!.details.after).toEqual({
      status: 'reversed',
      reversedByEntryId: mockStore.data[COLLECTIONS.JOURNAL_ENTRIES]!['accrued-1']!.reversedByEntryId,
      // The slice-release ledger is part of the write, so it is part of the
      // recorded "after" state too.
      reversedAmount: 100,
    });
  });
});