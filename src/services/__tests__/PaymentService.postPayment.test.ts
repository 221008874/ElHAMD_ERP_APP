/**
 * PaymentService.postPayment atomicity tests (Option A).
 *
 * Verifies that posting a draft payment — journal creation, account-balance
 * upsert, allocation application (invoice paidAmount/balance/status) and the
 * payment's posted status — all commit inside ONE Firestore transaction:
 *
 *   - no read-after-write within the transaction (real SDK constraint),
 *   - journal + balances + invoice allocation + payment status commit or
 *     roll back together,
 *   - accounting config failure aborts before any commit,
 *   - already-posted/cancelled payments and missing/cancelled invoices abort.
 *
 * The journal lines come from AccountingEventHandler.resolveEntry (real path —
 * settings + accounts are seeded). All transaction writes use the shared
 * runTransaction mock that applies staged operations only after the operation
 * callback resolves, mirroring Firestore's atomic commit semantics.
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
  permissions: ['accounting:write', 'accounting:post', 'procurement:write', 'sales:write'] as any,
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
        docs: entries.map(([id, d]) => {
          const { id: _id, ...rest } = d;
          return { id, data: () => rest };
        }),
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

// ── Imports (after mocks) ──────────────────────────────────
const { accountingEventHandler } = await import('../AccountingEventHandler');
const { PaymentService } = await import('../PaymentService');

// ── Seed helpers ───────────────────────────────────────────
function seedAccount(id: string, code: string, name: string) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][id] = {
    id, code, name, accountType: id.startsWith('acc-ap') || id.startsWith('acc-ar') ? 'liability' : 'asset',
    level: 3, isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedChart() {
  seedAccount('acc-ap', '2110', 'Accounts Payable');
  seedAccount('acc-ar', '1210', 'Accounts Receivable');
  seedAccount('acc-cash', '1130', 'Cash on Hand');
  seedAccount('acc-bank', '1131', 'Bank Account');
}
function seedSettings(overrides: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]) mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    defaultInventoryAccountId: 'acc-inv',
    defaultPayablesAccountId: 'acc-ap',
    defaultReceivablesAccountId: 'acc-ar',
    defaultCashAccountId: 'acc-cash',
    defaultBankAccountId: 'acc-bank',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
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

function seedPayment(overrides: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.PAYMENTS]) mockStore.data[COLLECTIONS.PAYMENTS] = {};
  mockStore.data[COLLECTIONS.PAYMENTS]['py-1'] = {
    id: 'py-1', status: 'draft', direction: 'payable',
    counterpartyId: 'sup-1', counterpartyName: 'Supplier',
    counterpartyType: 'supplier', paymentDate: { toDate: () => mockTimestamp, valueOf: () => mockTimestamp.getTime() },
    method: 'bank_transfer', accountId: 'acc-bank', accountCode: 'BANK', accountName: 'Bank',
    currency: 'SAR', exchangeRate: 1, amount: 100, baseAmount: 100,
    allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 100 }],
    totalAllocated: 100, unallocatedAmount: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}
function seedInvoice(col: string, id: string, data: { total: number; paidAmount: number; status: string }) {
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, invoiceNumber: 'INV-1', total: data.total,
    paidAmount: data.paidAmount, balance: Math.max(0, data.total - data.paidAmount),
    status: data.status,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function getJournalEntries(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  return col ? Object.values(col) : [];
}
function postedPaymentEntries() {
  return getJournalEntries().filter(
    (e) => e.status === 'posted' && e.sourceDocumentId === 'py-1',
  );
}
function getPayment() {
  return mockStore.data[COLLECTIONS.PAYMENTS]!['py-1'];
}
function getInvoice(col: string, id: string) {
  return mockStore.data[col]![id];
}

describe('PaymentService.postPayment — atomic posting', () => {
  let service: PaymentService;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    vi.restoreAllMocks();
    seedChart();
    seedSettings();
    seedFiscalPeriod();
    service = PaymentService.getInstance();
  });

  it('posts a fully-allocated payable: JE + balances + invoice + payment + audit commit atomically', async () => {
    seedPayment();
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });

    const result = await service.postPayment('py-1', 'user-1', 'user@test.com');

    // Payment posted with its journal entry id.
    expect(result.status).toBe('posted');
    expect(result.postedEntryId).toMatch(/^mock-\d+$/);
    expect(result.postedBy).toBe('user-1');
    expect(result.postedAt).toBeDefined();
    expect(getPayment().status).toBe('posted');
    expect(getPayment().postedBy).toBe('user-1');
    expect(getPayment().postedAt).toBeDefined();
    expect(getPayment().unallocatedAmount).toBe(0);

    // Exactly one posted payment journal entry.
    const je = postedPaymentEntries()[0];
    expect(postedPaymentEntries().length).toBe(1);
    expect(je.sourceModule).toBe('procurement');
    expect(je.sourceDocumentType).toBe('payment_payable');
    expect(je.currency).toBe('SAR');
    expect(je.entryNumber).toMatch(/^JE-\d+$/);
    expect(je.periodId).toBe('fp-1');
    expect(je.postedBy).toBe('user-1');
    expect(je.postedAt).toBeDefined();
    const lines = je.lines as Array<{ id: string; accountId: string; debit: number; credit: number }>;
    expect(lines.map((l) => l.id)).toEqual(['line-1', 'line-2']);
    const apLine = lines.find((l) => l.accountId === 'acc-ap')!;
    const bankLine = lines.find((l) => l.accountId === 'acc-bank')!;
    expect(apLine.debit).toBe(100);
    expect(bankLine.credit).toBe(100);
    expect(je.totalDebit).toBe(100);
    expect(je.totalCredit).toBe(100);

    // Allocation applied to the invoice within the same transaction.
    const inv = getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1');
    expect(inv.paidAmount).toBe(100);
    expect(inv.balance).toBe(0);
    expect(inv.status).toBe('paid');

    // Balances upserted in the same transaction.
    const balances = Object.values(mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] ?? {});
    const apBal = balances.find((b: any) => b.accountId === 'acc-ap' && b.periodId === 'fp-1');
    const bankBal = balances.find((b: any) => b.accountId === 'acc-bank' && b.periodId === 'fp-1');
    expect(apBal!.periodDebit).toBe(100);
    expect(bankBal!.periodCredit).toBe(100);

    // Audit recorded inside the transaction.
    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
    expect(audits.some((a) => a.action === 'PAYMENT_POSTED')).toBe(true);
  });

  it('cancels a draft payment with reason and audit metadata', async () => {
    seedPayment();

    await service.cancelPayment('py-1', 'user-1', 'user@test.com', 'Duplicate payment');

    const payment = getPayment();
    expect(payment.status).toBe('cancelled');
    expect(payment.cancelledBy).toBe('user-1');
    expect(payment.cancelledAt).toBeDefined();
    expect(payment.cancelReason).toBe('Duplicate payment');
  });

  it('posts a partially allocated payment: invoice stays partially_paid', async () => {
    seedPayment({
      amount: 50, baseAmount: 50,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 50 }],
      totalAllocated: 50,
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 200, paidAmount: 0, status: 'posted' });

    await service.postPayment('py-1', 'user-1', 'user@test.com');

    const inv = getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1');
    expect(inv.paidAmount).toBe(50);
    expect(inv.balance).toBe(150);
    expect(inv.status).toBe('partially_paid');
    expect(getPayment().status).toBe('posted');
  });

  it('posts a receivable (cash): Dr cash / Cr receivable lines and customer invoice updated', async () => {
    seedPayment({
      direction: 'receivable', counterpartyType: 'customer', counterpartyName: 'Customer',
      method: 'cash', accountId: 'acc-cash', accountCode: 'CASH', accountName: 'Cash',
      allocations: [{ invoiceId: 'cinv-1', invoiceNumber: 'CINV-1', amountAllocated: 50 }],
      amount: 50, baseAmount: 50, totalAllocated: 50,
    });
    seedInvoice(COLLECTIONS.CUSTOMER_INVOICES, 'cinv-1', { total: 50, paidAmount: 0, status: 'posted' });

    await service.postPayment('py-1', 'user-1', 'user@test.com');

    const je = postedPaymentEntries()[0];
    expect(je.sourceModule).toBe('sales');
    expect(je.sourceDocumentType).toBe('payment_receivable');
    const lines = je.lines as Array<{ accountId: string; debit: number; credit: number }>;
    const cashLine = lines.find((l) => l.accountId === 'acc-cash')!;
    const arLine = lines.find((l) => l.accountId === 'acc-ar')!;
    expect(cashLine.debit).toBe(50);
    expect(arLine.credit).toBe(50);

    const inv = getInvoice(COLLECTIONS.CUSTOMER_INVOICES, 'cinv-1');
    expect(inv.paidAmount).toBe(50);
    expect(inv.balance).toBe(0);
    expect(inv.status).toBe('paid');
  });

  it('posts the cash/bank leg to the account chosen ON THE PAYMENT, not the settings default', async () => {
    // `PaymentCreate.accountId` is the operator's choice, is required, is stored
    // on the document, and is what the pre-submit posting gate validates. It used
    // to be ignored when building the journal entry, so the payment record and
    // the ledger disagreed about which account moved. The settings default is now
    // only a fallback for a payment that has no account.
    seedAccount('acc-payroll-bank', '1132', 'Payroll Bank Account');
    seedPayment({
      method: 'bank_transfer', accountId: 'acc-payroll-bank',
      accountCode: 'PAYROLL', accountName: 'Payroll Bank Account',
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });

    await service.postPayment('py-1', 'user-1', 'user@test.com');

    const je = postedPaymentEntries()[0];
    const lines = je.lines as Array<{ accountId: string; debit: number; credit: number }>;
    const chosen = lines.find((l) => l.accountId === 'acc-payroll-bank');
    expect(chosen, 'the chosen account must be the credited leg').toBeDefined();
    expect(chosen!.credit).toBe(100);
    // The settings default must NOT appear when a different account was chosen.
    expect(lines.some((l) => l.accountId === 'acc-bank')).toBe(false);
  });

  it('fails before any commit when accounting resolution yields nothing', async () => {
    seedPayment();
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });
    vi.spyOn(accountingEventHandler, 'resolveEntry').mockResolvedValue(null);

    await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'Failed to create accounting journal entry',
    );

    // Nothing committed.
    expect(getPayment().status).toBe('draft');
    expect(postedPaymentEntries().length).toBe(0);
    const inv = getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1');
    expect(inv.paidAmount).toBe(0);
    expect(inv.status).toBe('posted');
  });

  it('fails before any commit when auto-posting is disabled', async () => {
    seedSettings({ autoPostEnabled: false });
    seedPayment();
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });

    await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'Auto-posting is disabled.',
    );

    expect(getPayment().status).toBe('draft');
    expect(postedPaymentEntries().length).toBe(0);
  });

  it('aborts when an allocated invoice is missing', async () => {
    seedPayment({
      allocations: [{ invoiceId: 'missing-1', invoiceNumber: 'INV-9', amountAllocated: 50 }],
      amount: 50, baseAmount: 50, totalAllocated: 50,
    });

    await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'Invoice not found: ',
    );

    expect(getPayment().status).toBe('draft');
    expect(postedPaymentEntries().length).toBe(0);
  });

  it('aborts when an allocated invoice is cancelled', async () => {
    seedPayment();
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'cancelled' });

    await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'Cannot apply payment to cancelled invoice',
    );

    expect(getPayment().status).toBe('draft');
    expect(postedPaymentEntries().length).toBe(0);
    const inv = getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1');
    expect(inv.paidAmount).toBe(0);
    expect(inv.status).toBe('cancelled');
  });

  it('aborts when an allocated invoice is still a draft', async () => {
    // A draft invoice has no journal entry: nothing recognised it as a
    // payable, and postInvoice's gates (credit limit, permission, posting
    // period) can never run once the status leaves 'draft'. Settling it would
    // book cash against a document the ledger never carried, and its balance
    // would then count towards AP/AR aging as a real liability.
    seedPayment();
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'draft' });

    await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
      /while it is still a draft/,
    );

    expect(getPayment().status).toBe('draft');
    expect(postedPaymentEntries().length).toBe(0);
    const inv = getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1');
    expect(inv.paidAmount).toBe(0);
    expect(inv.status).toBe('draft');
  });

  it('aborts when an allocated supplier invoice is only matched, not posted', async () => {
    // 'matched' is the AP-specific pre-posting state: three-way matched but
    // not yet recognised on the ledger, same reasoning as the draft case.
    seedPayment();
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'matched' });

    await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
      /while it is only matched/,
    );

    expect(getPayment().status).toBe('draft');
    expect(postedPaymentEntries().length).toBe(0);
    expect(getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1').status).toBe('matched');
  });

  it('rejects creating a payment against a draft invoice, before any write', async () => {
    seedInvoice(COLLECTIONS.CUSTOMER_INVOICES, 'cinv-1', { total: 80, paidAmount: 0, status: 'draft' });

    await expect(
      service.createPayment({
        direction: 'receivable',
        counterpartyId: 'cust-1',
        counterpartyType: 'customer',
        accountId: 'acc-cash',
        amount: 80,
        paymentDate: new Date('2026-06-01'),
        allocations: [{ invoiceId: 'cinv-1', amountAllocated: 80 }],
      } as never, 'user-1', 'user@test.com'),
    ).rejects.toThrow(/while it is still a draft/);

    expect(Object.keys(mockStore.data[COLLECTIONS.PAYMENTS] ?? {})).toHaveLength(0);
  });

  it('rejects posting a payment that is not a draft', async () => {
    seedPayment({ status: 'posted' });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 100, status: 'paid' });

    await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
      'Only draft payments can be posted',
    );

    expect(postedPaymentEntries().length).toBe(0);
    const inv = getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1');
    expect(inv.paidAmount).toBe(100);
    expect(inv.status).toBe('paid');
    expect(getPayment().status).toBe('posted');
  });

  it('books the realized FX gain when a foreign invoice is settled at a lower rate than it was posted at', async () => {
    // Invoice carried at 2.0 base/unit (AP 200); the payment is at 1.5
    // (cash 150). The 50 difference is a realized gain, not a silent AP drift.
    seedAccount('acc-fx', '7100', 'Exchange Gain/Loss');
    seedSettings({ defaultExchangeGainLossAccountId: 'acc-fx' });
    seedPayment({
      currency: 'USD', exchangeRate: 1.5, amount: 100, baseAmount: 150,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 100 }],
      totalAllocated: 100,
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1']!.exchangeRate = 2.0;

    await service.postPayment('py-1', 'user-1', 'user@test.com');

    const lines = postedPaymentEntries()[0]!.lines as Array<{ accountId: string; debit: number; credit: number }>;
    expect(lines.find((l) => l.accountId === 'acc-ap')!.debit).toBe(200);
    expect(lines.find((l) => l.accountId === 'acc-bank')!.credit).toBe(150);
    const fx = lines.find((l) => l.accountId === 'acc-fx')!;
    expect(fx.credit).toBe(50);
    expect(fx.debit).toBe(0);
    const je = postedPaymentEntries()[0]!;
    expect(je.totalDebit).toBe(je.totalCredit);
  });

  it('books a realized FX LOSS on the receivable side when the invoice rate is above the receipt rate', async () => {
    seedAccount('acc-fx', '7100', 'Exchange Gain/Loss');
    seedSettings({ defaultExchangeGainLossAccountId: 'acc-fx' });
    seedPayment({
      direction: 'receivable', counterpartyType: 'customer', counterpartyName: 'Customer',
      method: 'cash', accountId: 'acc-cash', accountCode: 'CASH', accountName: 'Cash',
      currency: 'USD', exchangeRate: 1.5, amount: 100, baseAmount: 150,
      allocations: [{ invoiceId: 'cinv-1', invoiceNumber: 'CINV-1', amountAllocated: 100 }],
      totalAllocated: 100,
    });
    seedInvoice(COLLECTIONS.CUSTOMER_INVOICES, 'cinv-1', { total: 100, paidAmount: 0, status: 'posted' });
    mockStore.data[COLLECTIONS.CUSTOMER_INVOICES]!['cinv-1']!.exchangeRate = 2.0;

    await service.postPayment('py-1', 'user-1', 'user@test.com');

    const lines = postedPaymentEntries()[0]!.lines as Array<{ accountId: string; debit: number; credit: number }>;
    expect(lines.find((l) => l.accountId === 'acc-ar')!.credit).toBe(200);
    expect(lines.find((l) => l.accountId === 'acc-cash')!.debit).toBe(150);
    // Receivable carried 200 but only 150 cash arrived -> 50 loss (debit FX).
    const fx = lines.find((l) => l.accountId === 'acc-fx')!;
    expect(fx.debit).toBe(50);
    expect(fx.credit).toBe(0);
  });

  it('refuses to settle at a different rate when no exchange gain/loss account is configured', async () => {
    seedPayment({
      currency: 'USD', exchangeRate: 1.5, amount: 100, baseAmount: 150,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 100 }],
      totalAllocated: 100,
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES]!['inv-1']!.exchangeRate = 2.0;

    await expect(service.postPayment('py-1', 'user-1', 'user@test.com'))
      .rejects.toThrow(/Exchange gain\/loss account is not configured/);

    // Nothing committed.
    expect(getPayment().status).toBe('draft');
    expect(postedPaymentEntries().length).toBe(0);
    expect(getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1').paidAmount).toBe(0);
  });

  it('G10: PAYMENT_POSTED audits carry before/after snapshots incl. per-invoice changes', async () => {
    seedPayment();
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });

    const result = await service.postPayment('py-1', 'user-1', 'user@test.com');

    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, any>[];
    const posted = audits.filter((a) => a.action === 'PAYMENT_POSTED');
    // Two docs for the same action (pre-existing ctx + options-audit pair).
    expect(posted).toHaveLength(2);
    for (const entry of posted) {
      // Existing keys intact (seed has no paymentNumber; amount is the stable one).
      expect(entry.details.amount).toBe(100);
      expect(entry.details.before).toEqual({ status: 'draft' });
      expect(entry.details.after).toEqual({
        status: 'posted',
        postedEntryId: result.postedEntryId,
        unallocatedAmount: 0,
      });
      // Per-invoice unwind: 0/100/posted → 100/0/paid.
      expect(entry.details.invoices['inv-1']).toEqual({
        before: { paidAmount: 0, balance: 100, status: 'posted' },
        after: { paidAmount: 100, balance: 0, status: 'paid' },
      });
    }
  });
});