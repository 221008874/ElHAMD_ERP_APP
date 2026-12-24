/**
 * PaymentService.reversePayment type-safety + atomicity tests.
 *
 * Verifies that reversing a posted payment:
 *   - recalculates each invoice's paidAmount / balance / status with the
 *     correct INVOICE status type (no PaymentStatus mis-typing),
 *   - marks the payment as 'reversed' (a valid PaymentStatus),
 *   - reverses the payment's journal entry exactly once,
 *   - rejects a repeated reversal,
 *   - performs all writes atomically inside a single transaction.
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
  permissions: ['procurement:write', 'sales:write'] as any,
}));

// ── Firebase mock (supports runTransaction + writeBatch) ──
vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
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
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      const entries = Object.entries(colData);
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
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    }),
    query: vi.fn((colRef: { id: string }, ..._constraints: unknown[]) => {
      return { col: colRef.id, collectionName: colRef.id, constraints: [] };
    }),
    where: vi.fn(() => ({})),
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
const { journalService } = await import('../JournalService');
const { PaymentService } = await import('../PaymentService');

function paymentRef(): { col: string; id: string } {
  return { col: COLLECTIONS.PAYMENTS, id: 'py-1' };
}

function seedPayment(overrides: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.PAYMENTS]) mockStore.data[COLLECTIONS.PAYMENTS] = {};
  mockStore.data[COLLECTIONS.PAYMENTS]['py-1'] = {
    id: 'py-1', paymentNumber: 'PY-0001', status: 'posted',
    direction: 'payable', counterpartyId: 'sup-1', counterpartyName: 'Supplier',
    counterpartyType: 'supplier', paymentDate: mockTimestamp,
    method: 'bank_transfer', accountId: 'acc-cash', accountCode: 'CASH', accountName: 'Cash',
    currency: 'EGP', exchangeRate: 1, amount: 0, baseAmount: 0,
    allocations: [], totalAllocated: 0, unallocatedAmount: 0,
    postedEntryId: 'JE-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedInvoice(
  col: string,
  id: string,
  data: { total: number; paidAmount: number; status: string },
) {
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, invoiceNumber: 'INV-1', total: data.total,
    paidAmount: data.paidAmount, balance: Math.max(0, data.total - data.paidAmount),
    status: data.status,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function getInvoice(col: string, id: string): Record<string, unknown> {
  return mockStore.data[col]![id]!;
}

function getPayment(): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.PAYMENTS]!['py-1']!;
}

const reversalDate = new Date('2026-06-22T00:00:00Z');

describe('PaymentService.reversePayment — status types + atomic reversal', () => {
  let service: PaymentService;
  // reversePayment reverses the payment's journal entry inside its own
  // transaction, so it uses the in-transaction entry point (reverseEntries)
  // with a reversal number pre-fetched outside it. reverseEntry is the
  // standalone variant that allocates the number itself and therefore cannot
  // be nested inside a caller's transaction.
  let reverseEntriesSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    reverseEntriesSpy = vi
      .spyOn(journalService, 'reverseEntries')
      .mockResolvedValue([{ id: 'REV-1' }] as never);
    service = PaymentService.getInstance();
  });

  it('reverse fully allocated payment: invoice reverts to posted, payment reversed, journal reversed once', async () => {
    // Payment fully covered invoice #1 (total 100, all paid by this payment).
    seedPayment({
      amount: 100, baseAmount: 100, totalAllocated: 100,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 100 }],
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 100, status: 'paid' });

    const result = await service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com', 'Payment recalled');

    // Payment is reversed.
    expect(result.status).toBe('reversed');
    expect(getPayment().status).toBe('reversed');
    expect(getPayment().reversedBy).toBe('user-1');
    expect(getPayment().reversedAt).toBeDefined();
    expect(getPayment().reversalReason).toBe('Payment recalled');

    // Invoice paid amount / balance / status recalculated.
    const inv = getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1');
    expect(inv.paidAmount).toBe(0);
    expect(inv.balance).toBe(100);
    expect(inv.status).toBe('posted');

    // Journal reversed exactly once, inside the payment's transaction (ctx passed).
    expect(reverseEntriesSpy).toHaveBeenCalledTimes(1);
    expect(reverseEntriesSpy).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'JE-1', reversalDate, reason: 'Payment recalled' })],
      expect.objectContaining({ userId: 'user-1' }),
    );
  });

  it('reverse partially allocated payment: invoice remains partially_paid', async () => {
    // Invoice had two payments: 80 total paid, this payment covers 30 of it.
    seedPayment({
      amount: 30, baseAmount: 30, totalAllocated: 30,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 30 }],
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 80, status: 'partially_paid' });

    await service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com');

    expect(getPayment().status).toBe('reversed');

    const inv = getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1');
    expect(inv.paidAmount).toBe(50);
    expect(inv.balance).toBe(50);
    expect(inv.status).toBe('partially_paid');

    expect(reverseEntriesSpy).toHaveBeenCalledTimes(1);
  });

  it('recalculates a fully-paid receivable back to paid when a prior payment remains', async () => {
    // Customer invoice total 100, fully paid via multiple payments; reversing
    // the smaller payment (30) leaves paidAmount 70 -> still fully covered? no,
    // 70 < 100 so partially_paid. Use a case that lands on 'paid'.
    seedPayment({
      direction: 'receivable',
      amount: 5, baseAmount: 5, totalAllocated: 5,
      counterpartyType: 'customer',
      allocations: [{ invoiceId: 'cinv-1', invoiceNumber: 'CINV-1', amountAllocated: 5 }],
    });
    // total 100, overpaid to 105 so balance is 0 (status 'paid'). Reversing 5
    // leaves paidAmount 100 -> newBalance 0 -> status 'paid'.
    seedInvoice(COLLECTIONS.CUSTOMER_INVOICES, 'cinv-1', { total: 100, paidAmount: 105, status: 'paid' });

    await service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com');

    const inv = getInvoice(COLLECTIONS.CUSTOMER_INVOICES, 'cinv-1');
    expect(inv.paidAmount).toBe(100);
    expect(inv.status).toBe('paid');
    expect(getPayment().status).toBe('reversed');
  });

  it('rejects a repeated reversal (journal reversed only once)', async () => {
    seedPayment({
      amount: 100, baseAmount: 100, totalAllocated: 100,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 100 }],
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 100, status: 'paid' });

    await service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com');
    expect(getPayment().status).toBe('reversed');

    await expect(
      service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com'),
    ).rejects.toThrow('Only posted payments can be reversed');

    // The journal was reversed exactly once across both calls.
    expect(reverseEntriesSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects reversing a non-posted payment without touching anything', async () => {
    seedPayment({ status: 'draft' });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 100, status: 'paid' });

    await expect(
      service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com'),
    ).rejects.toThrow('Only posted payments can be reversed');

    expect(reverseEntriesSpy).not.toHaveBeenCalled();
    expect(getPayment().status).toBe('draft');
  });

  it('uses fresh direction, allocations, and postedEntryId for the reversal', async () => {
    seedPayment({
      amount: 30,
      allocations: [{ invoiceId: 'inv-supplier', invoiceNumber: 'SUP-1', amountAllocated: 30 }],
      postedEntryId: 'JE-stale',
    });
    const stalePayment = { ...getPayment() };
    seedPayment({
      direction: 'receivable',
      counterpartyType: 'customer',
      amount: 30,
      allocations: [{ invoiceId: 'cinv-1', invoiceNumber: 'CINV-1', amountAllocated: 30 }],
      postedEntryId: 'JE-fresh',
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-supplier', { total: 100, paidAmount: 30, status: 'partially_paid' });
    seedInvoice(COLLECTIONS.CUSTOMER_INVOICES, 'cinv-1', { total: 100, paidAmount: 30, status: 'partially_paid' });
    vi.spyOn(service, 'getById').mockResolvedValueOnce(stalePayment as never);

    await service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com');

    expect(reverseEntriesSpy).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'JE-fresh', reversalDate, reason: undefined })],
      expect.objectContaining({ userId: 'user-1' }),
    );
    expect(getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-supplier').paidAmount).toBe(30);
    expect(getInvoice(COLLECTIONS.CUSTOMER_INVOICES, 'cinv-1').paidAmount).toBe(0);
  });

  it('fails closed when the fresh posted payment has no journal entry', async () => {
    seedPayment({ postedEntryId: undefined });

    await expect(
      service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com'),
    ).rejects.toThrow('Posted payment has no journal entry to reverse');

    expect(reverseEntriesSpy).not.toHaveBeenCalled();
    expect(getPayment().status).toBe('posted');
  });

  it('fails closed when a fresh allocation invoice is missing', async () => {
    seedPayment({
      allocations: [{ invoiceId: 'missing-invoice', invoiceNumber: 'INV-9', amountAllocated: 30 }],
    });

    await expect(
      service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com'),
    ).rejects.toThrow('Invoice not found: missing-invoice');

    expect(reverseEntriesSpy).not.toHaveBeenCalled();
    expect(getPayment().status).toBe('posted');
  });

  it('rejects an allocation greater than the fresh invoice paid amount', async () => {
    seedPayment({
      amount: 30,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 30 }],
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 20, status: 'partially_paid' });

    await expect(
      service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com'),
    ).rejects.toThrow('Payment allocation exceeds invoice paid amount for inv-1');

    expect(reverseEntriesSpy).not.toHaveBeenCalled();
    expect(getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1').paidAmount).toBe(20);
    expect(getPayment().status).toBe('posted');
  });

  it('G10: PAYMENT_REVERSED audits carry before/after snapshots incl. per-invoice changes', async () => {
    seedPayment({
      amount: 100, baseAmount: 100, totalAllocated: 100,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 100 }],
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 100, status: 'paid' });

    await service.reversePayment('py-1', reversalDate, 'user-1', 'user@test.com');

    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, any>[];
    const reversed = audits.filter((a) => a.action === 'PAYMENT_REVERSED');
    // Two docs for the same action (pre-existing ctx + options-audit pair).
    expect(reversed).toHaveLength(2);
    for (const entry of reversed) {
      // Existing keys intact.
      expect(entry.details.paymentNumber).toBe('PY-0001');
      expect(entry.details.amount).toBe(100);
      expect(entry.details.reason).toBeUndefined();
      expect(entry.details.before).toEqual({ status: 'posted' });
      expect(entry.details.after).toEqual({ status: 'reversed' });
      // Per-invoice unwind: 100/0/paid → 0/100/posted.
      expect(entry.details.invoices['inv-1']).toEqual({
        before: { paidAmount: 100, balance: 0, status: 'paid' },
        after: { paidAmount: 0, balance: 100, status: 'posted' },
      });
    }
  });
});

describe('PaymentService.markPaymentBounced', () => {
  let service: PaymentService;
  let reverseEntriesSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    reverseEntriesSpy = vi
      .spyOn(journalService, 'reverseEntries')
      .mockResolvedValue([{ id: 'REV-1' }] as never);
    service = PaymentService.getInstance();
  });

  it('reverses the payment journal entry AND restores the invoice in one flow', async () => {
    // A bounced payment never moved money: the ledger entry that recognised it
    // must be reversed, not merely left "for audit".
    seedPayment({
      amount: 100, baseAmount: 100, totalAllocated: 100,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 100 }],
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 100, status: 'paid' });

    await service.markPaymentBounced('py-1', 'NSF');

    expect(getPayment().status).toBe('bounced');
    expect(getPayment().bounceReason).toBe('NSF');
    const inv = getInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1');
    expect(inv.paidAmount).toBe(0);
    expect(inv.balance).toBe(100);
    expect(inv.status).toBe('posted');

    expect(reverseEntriesSpy).toHaveBeenCalledTimes(1);
    expect(reverseEntriesSpy).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'JE-1', reason: 'Bounced payment: NSF' })],
      expect.objectContaining({ userId: 'user-1' }),
    );
    const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, any>[];
    for (const entry of audits.filter((a) => a.action === 'PAYMENT_BOUNCED')) {
      expect(entry.details.reversalEntryId).toBe('REV-1');
      expect(entry.details.invoices['inv-1']).toEqual({
        before: { paidAmount: 100, balance: 0, status: 'paid' },
        after: { paidAmount: 0, balance: 100, status: 'posted' },
      });
    }
  });

  it('fails closed when the posted payment has no journal entry', async () => {
    seedPayment({ postedEntryId: undefined });
    await expect(service.markPaymentBounced('py-1')).rejects.toThrow('Posted payment has no journal entry to reverse');
    expect(reverseEntriesSpy).not.toHaveBeenCalled();
    expect(getPayment().status).toBe('posted');
  });

  it('refuses a second bounce (nothing left to unwind)', async () => {
    seedPayment({
      amount: 100, baseAmount: 100, totalAllocated: 100,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 100 }],
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 100, status: 'paid' });

    await service.markPaymentBounced('py-1');
    await expect(service.markPaymentBounced('py-1')).rejects.toThrow('Only posted or cleared payments can be marked bounced');
    expect(reverseEntriesSpy).toHaveBeenCalledTimes(1);
  });

  it('refuses an allocation larger than the invoice paid amount (no silent skip)', async () => {
    seedPayment({
      amount: 30,
      allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 30 }],
    });
    seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 10, status: 'partially_paid' });

    await expect(service.markPaymentBounced('py-1')).rejects.toThrow('Payment allocation exceeds invoice paid amount for inv-1');
    expect(reverseEntriesSpy).not.toHaveBeenCalled();
    expect(getPayment().status).toBe('posted');
  });
});
