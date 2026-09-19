import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { Timestamp } from 'firebase/firestore';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

vi.mock('firebase/firestore', () => {
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
  return {
    collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: genId() }; }
      if (third === undefined) return { col: second, id: genId() };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async () => ({ docs: [], size: 0 })),
    query: vi.fn((colRef: { id: string }) => ({ col: colRef.id })),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    writeBatch: vi.fn(() => ({ set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}) })),
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: unknown) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col][ref.id] = { ...data }; },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (mockStore.data[ref.col]?.[ref.id]) mockStore.data[ref.col][ref.id] = { ...mockStore.data[ref.col][ref.id], ...data }; },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      };
      return cb(txn);
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requirePermission: vi.fn().mockResolvedValue({}), requireAllPermissions: vi.fn().mockResolvedValue({}) },
}));
vi.mock('../DocumentNumberService', () => ({ documentNumberService: { next: vi.fn(async () => 'JE-0001') } }));
vi.mock('../FiscalPeriodService', () => ({ fiscalPeriodService: { requireOpenPeriod: vi.fn(async () => ({ id: 'fp-1' })), requireOpenPeriodInTxn: vi.fn(async () => ({ id: 'fp-1', status: 'open' })) } }));
vi.mock('../AccountingService', () => ({
  accountingService: { getById: vi.fn(async (id: string) => ({ id, code: id, name: id, accountType: 'asset', isGroup: false, allowPosting: true, isActive: true } as never)) },
  accountingSettingsService: { getSettings: vi.fn(async () => ({ currency: 'SAR', autoPostEnabled: true, defaultPayablesAccountId: 'acc-ap', defaultReceivablesAccountId: 'acc-ar', defaultCashAccountId: 'acc-cash', defaultBankAccountId: 'acc-bank' } as never)) },
}));
vi.mock('../JournalService', () => ({
  journalService: { getEntriesBySource: vi.fn(async () => []) },
}));
vi.mock('../TransactionContext', async () => {
  const actual = await vi.importActual<typeof import('../TransactionContext')>('../TransactionContext');
  return {
    ...actual,
    runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => {
      const ctx = {
        collectionRef: (name: string) => ({ id: name }),
        docRef: (name: string, id: string) => ({ col: name, id }),
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          return { exists: () => !!d, data: () => d } as never;
        },
        set: () => {},
        update: () => {},
        addAuditEntry: () => {},
      };
      return operation(ctx);
    }),
    runBusinessBatch: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => operation({} as unknown)),
  };
});

describe('Mixed-cost-center payments', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    // Seed invoices with different cost centers
    mockStore.data[COLLECTIONS.SUPPLIER_INVOICES] = {
      'inv-1': { id: 'inv-1', invoiceNumber: 'SI-1', supplierId: 'sup-1', total: 100, balance: 100, status: 'posted', costCenterId: 'cc-1', purchaseOrderId: 'po-1' },
      'inv-2': { id: 'inv-2', invoiceNumber: 'SI-2', supplierId: 'sup-1', total: 100, balance: 100, status: 'posted', costCenterId: 'cc-2', purchaseOrderId: 'po-2' },
      'inv-3': { id: 'inv-3', invoiceNumber: 'SI-3', supplierId: 'sup-1', total: 100, balance: 100, status: 'posted', costCenterId: 'cc-1', purchaseOrderId: 'po-1' },
    } as unknown as Record<string, Record<string, unknown>>;
    mockStore.data[COLLECTIONS.PURCHASE_ORDERS] = {
      'po-1': { id: 'po-1', costCenterId: 'cc-1' },
      'po-2': { id: 'po-2', costCenterId: 'cc-2' },
    } as unknown as Record<string, Record<string, unknown>>;
    // Seed payment with two allocations to different cost centers
    mockStore.data[COLLECTIONS.PAYMENTS] = {
      'pay-mixed': {
        id: 'pay-mixed', paymentNumber: 'PY-1', direction: 'payable', counterpartyId: 'sup-1', counterpartyName: 'Supp', status: 'draft',
        paymentDate: Timestamp.fromDate(new Date('2026-06-15')), method: 'bank_transfer', accountId: 'acc-bank', currency: 'SAR', amount: 200, baseAmount: 200,
        allocations: [
          { invoiceId: 'inv-1', invoiceNumber: 'SI-1', supplierId: 'sup-1', supplierName: 'Supp', amountAllocated: 100, invoiceCurrency: 'SAR' },
          { invoiceId: 'inv-2', invoiceNumber: 'SI-2', supplierId: 'sup-1', supplierName: 'Supp', amountAllocated: 100, invoiceCurrency: 'SAR' },
        ],
        totalAllocated: 200, unallocatedAmount: 0,
      },
      'pay-same': {
        id: 'pay-same', paymentNumber: 'PY-2', direction: 'payable', counterpartyId: 'sup-1', counterpartyName: 'Supp', status: 'draft',
        paymentDate: Timestamp.fromDate(new Date('2026-06-15')), method: 'bank_transfer', accountId: 'acc-bank', currency: 'SAR', amount: 200, baseAmount: 200,
        allocations: [
          { invoiceId: 'inv-1', invoiceNumber: 'SI-1', supplierId: 'sup-1', supplierName: 'Supp', amountAllocated: 100, invoiceCurrency: 'SAR' },
          { invoiceId: 'inv-3', invoiceNumber: 'SI-3', supplierId: 'sup-1', supplierName: 'Supp', amountAllocated: 100, invoiceCurrency: 'SAR' },
        ],
        totalAllocated: 200, unallocatedAmount: 0,
      },
      'pay-single': {
        id: 'pay-single', paymentNumber: 'PY-3', direction: 'payable', counterpartyId: 'sup-1', counterpartyName: 'Supp', status: 'draft',
        paymentDate: Timestamp.fromDate(new Date('2026-06-15')), method: 'bank_transfer', accountId: 'acc-bank', currency: 'SAR', amount: 100, baseAmount: 100,
        allocations: [
          { invoiceId: 'inv-1', invoiceNumber: 'SI-1', supplierId: 'sup-1', supplierName: 'Supp', amountAllocated: 100, invoiceCurrency: 'SAR' },
        ],
        totalAllocated: 100, unallocatedAmount: 0,
      },
    } as unknown as Record<string, Record<string, unknown>>;
    mockStore.data[COLLECTIONS.ACCOUNTS] = {
      'acc-ap': { id: 'acc-ap', code: 'AP', name: 'AP', accountType: 'liability', isGroup: false, allowPosting: true, isActive: true },
      'acc-bank': { id: 'acc-bank', code: 'BANK', name: 'Bank', accountType: 'asset', isGroup: false, allowPosting: true, isActive: true },
    } as unknown as Record<string, Record<string, unknown>>;
    mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
      'fp-1': { id: 'fp-1', status: 'open', startDate: Timestamp.fromDate(new Date('2026-01-01')), endDate: Timestamp.fromDate(new Date('2026-12-31')) },
    } as unknown as Record<string, Record<string, unknown>>;
  });

  it('rejects mixed cost center allocations explicitly', async () => {
    const { paymentService } = await import('../PaymentService');
    await expect(paymentService.postPayment('pay-mixed')).rejects.toThrow(/Mixed cost centers/);
  });

  it('allows same cost center allocations', async () => {
    const { paymentService } = await import('../PaymentService');
    // Mock accountingEventHandler to return a valid JE so post succeeds for same cc
    const { accountingEventHandler } = await import('../AccountingEventHandler');
    vi.spyOn(accountingEventHandler, 'resolveEntry').mockResolvedValue({
      lines: [
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'AP', debit: 200, credit: 0 },
        { accountId: 'acc-bank', accountCode: 'BANK', accountName: 'Bank', debit: 0, credit: 200 },
      ],
      currency: 'SAR',
    } as never);
    const { accountBalanceService } = await import('../AccountBalanceService');
    vi.spyOn(accountBalanceService, 'upsertBalances').mockResolvedValue(undefined as never);
    // Should not throw mixed error
    await expect(paymentService.postPayment('pay-same')).resolves.toBeDefined();
  });

  it('single allocation never considered mixed', async () => {
    const { paymentService } = await import('../PaymentService');
    const { accountingEventHandler } = await import('../AccountingEventHandler');
    vi.spyOn(accountingEventHandler, 'resolveEntry').mockResolvedValue({
      lines: [
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'AP', debit: 100, credit: 0 },
        { accountId: 'acc-bank', accountCode: 'BANK', accountName: 'Bank', debit: 0, credit: 100 },
      ],
      currency: 'SAR',
    } as never);
    const { accountBalanceService } = await import('../AccountBalanceService');
    vi.spyOn(accountBalanceService, 'upsertBalances').mockResolvedValue(undefined as never);
    await expect(paymentService.postPayment('pay-single')).resolves.toBeDefined();
  });

  it('never silently assigns first allocation cost center when mixed', async () => {
    const { paymentService } = await import('../PaymentService');
    let resolveCostCenter: string | undefined;
    const { accountingEventHandler } = await import('../AccountingEventHandler');
    const spy = vi.spyOn(accountingEventHandler, 'resolveEntry');
    spy.mockClear();
    spy.mockImplementation(async (evt) => {
      resolveCostCenter = (evt.data as Record<string, unknown>).costCenterId as string | undefined;
      return {
        lines: [
          { accountId: 'acc-ap', accountCode: 'AP', accountName: 'AP', debit: 200, credit: 0 },
          { accountId: 'acc-bank', accountCode: 'BANK', accountName: 'Bank', debit: 0, credit: 200 },
        ],
        currency: 'SAR',
      } as never;
    });
    try {
      await paymentService.postPayment('pay-mixed');
    } catch (e) {
      expect((e as Error).message).toMatch(/Mixed cost centers/);
      // Should reject before resolveEntry is called for this specific payment
      expect(resolveCostCenter).toBeUndefined();
      // The spy may have been called by previous tests, but not for this mixed payment — verify no new call with pay-mixed
      const mixedCalls = spy.mock.calls.filter((c) => (c[0] as { sourceDocumentId?: string }).sourceDocumentId === 'pay-mixed');
      expect(mixedCalls.length).toBe(0);
      return;
    }
    throw new Error('Expected mixed cost center to be rejected');
  });
});
