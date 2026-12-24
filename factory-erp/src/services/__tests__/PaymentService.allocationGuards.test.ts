import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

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

const { PaymentService } = await import('../PaymentService');
const { documentNumberService } = await import('../DocumentNumberService');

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
  if (!mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]) mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    defaultPayablesAccountId: 'acc-ap',
    defaultReceivablesAccountId: 'acc-ar',
    defaultCashAccountId: 'acc-cash',
    defaultBankAccountId: 'acc-bank',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedFiscalPeriod() {
  const start = new Date('2026-01-01');
  const end = new Date('2026-12-31');
  if (!mockStore.data[COLLECTIONS.FISCAL_PERIODS]) mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {};
  mockStore.data[COLLECTIONS.FISCAL_PERIODS]!['fp-1'] = {
    id: 'fp-1', periodNumber: 'FP-001', name: 'FY 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'yearly', status: 'open',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedPayment(overrides: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.PAYMENTS]) mockStore.data[COLLECTIONS.PAYMENTS] = {};
  mockStore.data[COLLECTIONS.PAYMENTS]!['py-1'] = {
    id: 'py-1', paymentNumber: 'PY-1', status: 'draft', direction: 'payable',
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

function seedInvoice(col: string, id: string, data: { total: number; paidAmount: number; status: string; number?: string; currency?: string }) {
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, invoiceNumber: data.number ?? id.toUpperCase(), total: data.total,
    paidAmount: data.paidAmount, balance: Math.max(0, data.total - data.paidAmount),
    status: data.status, deletedAt: null,
    ...(data.currency ? { currency: data.currency } : {}),
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function getPayment() {
  return mockStore.data[COLLECTIONS.PAYMENTS]!['py-1'];
}

function getInvoice(id: string, col = COLLECTIONS.SUPPLIER_INVOICES) {
  return mockStore.data[col]![id];
}

function journalEntries() {
  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  return col ? Object.values(col).filter((e) => e.sourceDocumentId === 'py-1') : [];
}

function postedPaymentAudits() {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  return col
    ? Object.values(col).filter((a) => a.action === 'PAYMENT_POSTED')
    : [];
}

describe('PaymentService.postPayment — allocation guards', () => {
  let service: InstanceType<typeof PaymentService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    vi.restoreAllMocks();
    seedChart();
    seedFiscalPeriod();
    service = PaymentService.getInstance();
  });

  describe('over-allocation', () => {
    it('rejects allocations totalling more than the payment amount before any commit', async () => {
      seedPayment({
        amount: 100, baseAmount: 100,
        allocations: [
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 70 },
          { invoiceId: 'inv-2', invoiceNumber: 'INV-2', amountAllocated: 60 },
        ],
        totalAllocated: 130,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-2', { total: 100, paidAmount: 0, status: 'posted' });

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
        'exceeds payment amount',
      );

      expect(getPayment().status).toBe('draft');
      expect(getPayment().postedEntryId).toBeUndefined();
      expect(journalEntries().length).toBe(0);
      expect(getInvoice('inv-1').paidAmount).toBe(0);
      expect(getInvoice('inv-2').paidAmount).toBe(0);
      expect(postedPaymentAudits().length).toBe(0);
    });

    it('rejects a single allocation larger than the payment amount', async () => {
      seedPayment({
        amount: 100, baseAmount: 100,
        allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 150 }],
        totalAllocated: 150,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 500, paidAmount: 0, status: 'posted' });

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
        'exceeds payment amount',
      );

      expect(getPayment().status).toBe('draft');
      expect(getInvoice('inv-1').paidAmount).toBe(0);
      expect(journalEntries().length).toBe(0);
    });

    it('accepts an allocation that matches the payment amount exactly', async () => {
      seedPayment();
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });

      await service.postPayment('py-1', 'user-1', 'user@test.com');

      expect(getPayment().status).toBe('posted');
      expect(getInvoice('inv-1').status).toBe('paid');
    });

    it('allows an under-allocated payment and keeps the remainder unallocated (advance)', async () => {
      seedPayment({
        amount: 100, baseAmount: 100,
        allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 40 }],
        totalAllocated: 40, unallocatedAmount: 60,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 400, paidAmount: 0, status: 'posted' });

      const result = await service.postPayment('py-1', 'user-1', 'user@test.com');

      expect(result.status).toBe('posted');
      expect(result.unallocatedAmount).toBe(60);
      expect(getInvoice('inv-1').paidAmount).toBe(40);
      expect(getInvoice('inv-1').status).toBe('partially_paid');
    });

    it('rejects a zero or negative allocation amount', async () => {
      seedPayment({
        amount: 100, baseAmount: 100,
        allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 0 }],
        totalAllocated: 0, unallocatedAmount: 100,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 400, paidAmount: 0, status: 'posted' });

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
        'must be greater than zero',
      );

      expect(getPayment().status).toBe('draft');
      expect(getInvoice('inv-1').paidAmount).toBe(0);
    });

    it('re-validates the FRESH payment document, not the pre-transaction snapshot', async () => {
      seedPayment({
        amount: 100, baseAmount: 100,
        allocations: [{ invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 50 }],
        totalAllocated: 50, unallocatedAmount: 50,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 400, paidAmount: 0, status: 'posted' });

      vi.spyOn(documentNumberService, 'next').mockImplementationOnce((async () => {
        const stored = mockStore.data[COLLECTIONS.PAYMENTS]!['py-1'];
        stored.allocations = [
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 80 },
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 80 },
        ];
        stored.totalAllocated = 160;
        return 'JE-000001';
      }) as never);

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
        'exceeds payment amount',
      );

      expect(getPayment().status).toBe('draft');
      expect(getInvoice('inv-1').paidAmount).toBe(0);
      expect(journalEntries().length).toBe(0);
    });
  });

  describe('per-invoice re-validation', () => {
    it('rejects an allocation the invoice can no longer cover at commit time', async () => {
      seedPayment();
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 100, status: 'paid' });

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
        'insufficient balance at posting',
      );

      expect(getPayment().status).toBe('draft');
      expect(journalEntries().length).toBe(0);
      expect(getInvoice('inv-1').paidAmount).toBe(100);
      expect(getInvoice('inv-1').status).toBe('paid');
    });

    it('rejects a duplicate-allocation pair whose sum exceeds the invoice balance', async () => {
      seedPayment({
        amount: 120, baseAmount: 120,
        allocations: [
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 60 },
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 60 },
        ],
        totalAllocated: 120,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
        'insufficient balance at posting',
      );

      expect(getPayment().status).toBe('draft');
      expect(journalEntries().length).toBe(0);
      expect(getInvoice('inv-1').paidAmount).toBe(0);
    });

    it('accepts an invoice whose stored currency differs only in case from the payment', async () => {
      seedPayment();
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted', currency: 'sar' });

      await service.postPayment('py-1', 'user-1', 'user@test.com');

      expect(getInvoice('inv-1').paidAmount).toBe(100);
    });

    it('refuses at posting a payment whose currency does not match the invoice', async () => {
      // The create-time guard refuses this too; this pins the in-transaction
      // re-check that protects a direct write or a legacy document.
      seedPayment();
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted', currency: 'EGP' });

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(/does not match invoice/);

      expect(getPayment().status).toBe('draft');
      expect(getInvoice('inv-1').paidAmount).toBe(0);
      expect(journalEntries().length).toBe(0);
    });

    it('applies duplicate allocation lines to the same invoice as one allocation', async () => {
      seedPayment({
        amount: 100, baseAmount: 100,
        allocations: [
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 40 },
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 60 },
        ],
        totalAllocated: 100,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });

      await service.postPayment('py-1', 'user-1', 'user@test.com');

      const inv = getInvoice('inv-1');
      expect(inv.paidAmount).toBe(100);
      expect(inv.balance).toBe(0);
      expect(inv.status).toBe('paid');
      const audits = postedPaymentAudits();
      expect(audits.length).toBeGreaterThan(0);
      for (const audit of audits) {
        expect(Object.keys(audit.details.invoices)).toEqual(['inv-1']);
        expect(audit.details.invoices['inv-1'].after).toEqual({
          paidAmount: 100, balance: 0, status: 'paid',
        });
      }
    });

    it('rejects when a duplicate allocation pair is cancelled', async () => {
      seedPayment({
        amount: 100, baseAmount: 100,
        allocations: [
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 50 },
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 50 },
        ],
        totalAllocated: 100,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'cancelled' });

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
        'Cannot apply payment to cancelled invoice',
      );

      expect(getPayment().status).toBe('draft');
      expect(journalEntries().length).toBe(0);
    });

    it('aborts the whole payment when one of several invoices fails re-validation', async () => {
      seedPayment({
        amount: 100, baseAmount: 100,
        allocations: [
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 50 },
          { invoiceId: 'inv-2', invoiceNumber: 'INV-2', amountAllocated: 50 },
        ],
        totalAllocated: 100,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 200, paidAmount: 0, status: 'posted' });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-2', { total: 200, paidAmount: 170, status: 'partially_paid' });

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow(
        'insufficient balance at posting',
      );

      expect(getPayment().status).toBe('draft');
      expect(getInvoice('inv-1').paidAmount).toBe(0);
      expect(getInvoice('inv-2').paidAmount).toBe(170);
      expect(journalEntries().length).toBe(0);
    });
  });

  describe('atomic writes preserved', () => {
    it('commits journal, balances, both invoices, payment and audit together', async () => {
      seedPayment({
        amount: 100, baseAmount: 100,
        allocations: [
          { invoiceId: 'inv-1', invoiceNumber: 'INV-1', amountAllocated: 40 },
          { invoiceId: 'inv-2', invoiceNumber: 'INV-2', amountAllocated: 60 },
        ],
        totalAllocated: 100,
      });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 200, paidAmount: 0, status: 'posted' });
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-2', { total: 200, paidAmount: 0, status: 'posted' });

      const result = await service.postPayment('py-1', 'user-1', 'user@test.com');

      expect(result.status).toBe('posted');
      const je = journalEntries().filter((e) => e.status === 'posted');
      expect(je.length).toBe(1);
      expect(je[0].sourceDocumentType).toBe('payment_payable');
      expect(je[0].periodId).toBe('fp-1');
      expect(je[0].totalDebit).toBe(100);
      expect(je[0].totalCredit).toBe(100);

      expect(getInvoice('inv-1').paidAmount).toBe(40);
      expect(getInvoice('inv-1').status).toBe('partially_paid');
      expect(getInvoice('inv-2').paidAmount).toBe(60);
      expect(getInvoice('inv-2').status).toBe('partially_paid');

      const balances = Object.values(mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] ?? {});
      expect(balances.find((b: any) => b.accountId === 'acc-ap' && b.periodId === 'fp-1').periodDebit).toBe(100);
      expect(balances.find((b: any) => b.accountId === 'acc-bank' && b.periodId === 'fp-1').periodCredit).toBe(100);

      expect(getPayment().status).toBe('posted');
      expect(getPayment().postedEntryId).toBe(je[0].id ?? getPayment().postedEntryId);
      expect(getPayment().unallocatedAmount).toBe(0);
      expect(postedPaymentAudits().length).toBeGreaterThan(0);
    });

    it('rolls back everything when a balance upsert fails mid-transaction', async () => {
      seedPayment();
      seedInvoice(COLLECTIONS.SUPPLIER_INVOICES, 'inv-1', { total: 100, paidAmount: 0, status: 'posted' });
      const { accountBalanceService } = await import('../AccountBalanceService');
      vi.spyOn(accountBalanceService, 'upsertBalances').mockRejectedValueOnce(
        new Error('balance write failed'),
      );

      await expect(service.postPayment('py-1', 'user-1', 'user@test.com')).rejects.toThrow('balance write failed');

      expect(getPayment().status).toBe('draft');
      expect(getPayment().postedEntryId).toBeUndefined();
      expect(journalEntries().length).toBe(0);
      expect(getInvoice('inv-1').paidAmount).toBe(0);
      expect(getInvoice('inv-1').status).toBe('posted');
      expect(postedPaymentAudits().length).toBe(0);
    });
  });
});
