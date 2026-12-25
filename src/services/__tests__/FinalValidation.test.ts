import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { Timestamp } from 'firebase/firestore';
import type { Account } from '../../types/firebase/accounts';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

vi.mock('firebase/firestore', () => {
  return {
    collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: `mock-${++mockStore.docCounter}` }; }
      if (third === undefined) return { col: second };
      return { col: second, id: third };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qa = q as { col?: string; id?: string; constraints?: Array<{ field: string; op: string; value: unknown }> };
      const col = qa.col || qa.id || '';
      const cons = qa.constraints || [];
      const colData = mockStore.data[col] || {};
      let entries = Object.entries(colData);
      if (cons.length) {
        entries = entries.filter(([, d]) => cons.every((cc) => (d as Record<string, unknown>)[cc.field] === cc.value));
      }
      return { docs: entries.map(([id, d]) => ({ id, data: () => d })), size: entries.length } as never;
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const doc = mockStore.data[ref.col]?.[ref.id];
      return { exists: () => !!doc, data: () => doc, id: ref.id } as never;
    }),
    query: vi.fn((colRef: { id: string }, ...c: unknown[]) => {
      const parsed = (c as Array<{ field: string; op: string; value: unknown }>).filter((x) => x && typeof x === 'object' && 'field' in x);
      return { col: colRef.id, constraints: parsed };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => new Date()),
    Timestamp: { now: vi.fn(() => new Date() as unknown as Timestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() } as unknown as Timestamp)) },
    addDoc: vi.fn(async () => ({ id: `mock-${++mockStore.docCounter}` })),
    updateDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
  };
});
vi.mock('../../lib/firebase', () => ({ db: {} }));
vi.mock('../AuthorizationService', () => ({ AuthorizationService: { requirePermission: vi.fn().mockResolvedValue(undefined), requireAllPermissions: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../DocumentNumberService', () => ({ documentNumberService: { next: vi.fn(async (p: string) => p + '-0001') } }));
vi.mock('../FiscalPeriodService', () => ({ fiscalPeriodService: { requireOpenPeriod: vi.fn(async () => ({ id: 'fp-1' })), requireOpenPeriodInTxn: vi.fn(async () => ({ id: 'fp-1', status: 'open' })), getOpenPeriodForDate: vi.fn(async () => ({ id: 'fp-1' })) } }));

vi.mock('../TransactionContext', async () => {
  const actual = await vi.importActual<typeof import('../TransactionContext')>('../TransactionContext');
  return {
    ...actual,
    runBusinessBatch: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => {
      const ctx = {
        collectionRef: (name: string) => ({ id: name }),
        docRef: (name: string, id: string) => ({ col: name, id }),
        get: async (ref: { col: string; id: string }) => {
          const doc = mockStore.data[ref.col]?.[ref.id];
          return { exists: () => !!doc, data: () => doc } as never;
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col][ref.id] = { ...data, id: ref.id };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          const existing = mockStore.data[ref.col]?.[ref.id] || {};
          mockStore.data[ref.col][ref.id] = { ...existing, ...data, id: ref.id };
        },
        addAuditEntry: () => {},
      };
      return operation(ctx);
    }),
    runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => {
      const ctx = {
        collectionRef: (name: string) => ({ id: name, col: name, collectionName: name }),
        docRef: (name: string, id: string) => ({ col: name, id }),
        get: async (ref: { col: string; id: string }) => {
          const doc = mockStore.data[ref.col]?.[ref.id];
          return { exists: () => !!doc, data: () => doc } as never;
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col][ref.id] = { ...data, id: ref.id };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          const existing = mockStore.data[ref.col]?.[ref.id] || {};
          mockStore.data[ref.col][ref.id] = { ...existing, ...data, id: ref.id };
        },
        addAuditEntry: () => {},
      };
      return await operation(ctx);
    }),
  };
});

function seedAccount(acc: Account) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][acc.id] = { ...acc } as unknown as Record<string, unknown>;
}
function seedFiscalPeriod() {
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': { id: 'fp-1', status: 'open', startDate: Timestamp.fromDate(new Date('2026-01-01')), endDate: Timestamp.fromDate(new Date('2026-12-31')) },
  };
}
function seedSettings() {
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: { id: 'default', currency: 'SAR', autoPostEnabled: true, defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap', defaultReceivablesAccountId: 'acc-ar', defaultRevenueAccountId: 'acc-rev', defaultCostOfGoodsSoldAccountId: 'acc-cogs' },
  };
}

const { journalService } = await import('../JournalService');
const { accountingService } = await import('../AccountingService');

describe('Final validation — invariants and major flows', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    seedAccount({ id: 'acc-inv', code: 'INV', name: 'Inventory', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true } as Account);
    seedAccount({ id: 'acc-ap', code: 'AP', name: 'Payables', accountType: 'liability', level: 3, isGroup: false, isActive: true, allowPosting: true } as Account);
    seedAccount({ id: 'acc-ar', code: 'AR', name: 'Receivables', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true } as Account);
    seedAccount({ id: 'acc-rev', code: 'REV', name: 'Revenue', accountType: 'revenue', level: 3, isGroup: false, isActive: true, allowPosting: true } as Account);
    seedAccount({ id: 'acc-cogs', code: 'COGS', name: 'COGS', accountType: 'expense', level: 3, isGroup: false, isActive: true, allowPosting: true } as Account);
    seedAccount({ id: 'acc-cash', code: 'CASH', name: 'Cash', accountType: 'asset', level: 3, isGroup: false, isActive: true, allowPosting: true } as Account);
    seedSettings();
    seedFiscalPeriod();
    vi.spyOn(accountingService, 'getById').mockImplementation(async (id: string) => mockStore.data[COLLECTIONS.ACCOUNTS]?.[id] as unknown as Account);
    vi.spyOn(accountingService, 'getChart').mockImplementation(async () => Object.values(mockStore.data[COLLECTIONS.ACCOUNTS] || {}).map((d) => ({ ...(d as Record<string, unknown>), id: (d as Record<string, unknown>).id } as unknown as Account)));
  });

  it('every posted JE balances (debit == credit)', async () => {
    const draft = await journalService.createDraft({
      entryDate: new Date('2026-06-15'),
      sourceModule: 'manual',
      sourceDocumentId: 'test-1',
      sourceDocumentType: 'manual',
      description: 'balanced',
      lines: [
        { accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 100, credit: 0 },
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 100 },
      ],
    });
    await expect(journalService.createDraft({
      entryDate: new Date('2026-06-15'),
      sourceModule: 'manual',
      sourceDocumentId: 'test-2',
      sourceDocumentType: 'manual',
      description: 'unbalanced',
      lines: [
        { accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 100, credit: 0 },
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 90 },
      ],
    })).rejects.toThrow(/must balance/);
    await journalService.postEntry(draft.id);
    const after = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES][draft.id] as Record<string, unknown>;
    expect(after.status).toBe('posted');
  });

  it('every reversal links to the original (reversesEntryId / reversedByEntryId)', async () => {
    const draft = await journalService.createDraft({
      entryDate: new Date('2026-06-15'),
      sourceModule: 'manual',
      sourceDocumentId: 'orig-1',
      sourceDocumentType: 'manual',
      description: 'orig',
      lines: [
        { accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 50, credit: 0 },
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 50 },
      ],
    });
    await journalService.postEntry(draft.id);
    const reversal = await journalService.reverseEntry(draft.id, new Date('2026-06-16'));
    expect(reversal.reversesEntryId).toBe(draft.id);
    const origAfter = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES][draft.id] as Record<string, unknown>;
    expect(origAfter.reversedByEntryId).toBe(reversal.id);
    expect(origAfter.status).toBe('reversed');
    const revLines = reversal.lines as Array<{ debit: number; credit: number }>;
    expect(revLines[0].debit).toBe(0);
    expect(revLines[0].credit).toBe(50);
  });

  it('no duplicate stock/accounting mutation — double post is rejected', async () => {
    const draft = await journalService.createDraft({
      entryDate: new Date('2026-06-15'),
      sourceModule: 'procurement',
      sourceDocumentId: 'gr-1',
      sourceDocumentType: 'purchase_receipt',
      description: 'GR',
      lines: [
        { accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 100, credit: 0 },
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 100 },
      ],
    });
    await journalService.postEntry(draft.id);
    await expect(journalService.postEntry(draft.id)).rejects.toThrow(/Only draft entries can be posted/);
    await expect(journalService.reverseEntry(draft.id, new Date('2026-06-16'))).resolves.toBeDefined();
    await expect(journalService.reverseEntry(draft.id, new Date('2026-06-17'))).rejects.toThrow(/already reversed|Only posted/);
  });

  it('critical business rules cannot be bypassed — posting with inactive/group account fails', async () => {
    const origGroup = (mockStore.data[COLLECTIONS.ACCOUNTS]['acc-inv'] as Record<string, unknown>).isGroup;
    (mockStore.data[COLLECTIONS.ACCOUNTS]['acc-inv'] as Record<string, unknown>).isGroup = true;
    const draft = await journalService.createDraft({
      entryDate: new Date('2026-06-15'),
      sourceModule: 'manual',
      sourceDocumentId: 'test-group',
      sourceDocumentType: 'manual',
      description: 'group test',
      lines: [
        { accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 100, credit: 0 },
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 100 },
      ],
    });
    await expect(journalService.postEntry(draft.id)).rejects.toThrow(/not a posting account/);
    (mockStore.data[COLLECTIONS.ACCOUNTS]['acc-inv'] as Record<string, unknown>).isGroup = origGroup;
    (mockStore.data[COLLECTIONS.ACCOUNTS]['acc-ap'] as Record<string, unknown>).isActive = false;
    const draft2 = await journalService.createDraft({
      entryDate: new Date('2026-06-15'),
      sourceModule: 'manual',
      sourceDocumentId: 'test-inactive',
      sourceDocumentType: 'manual',
      description: 'inactive test',
      lines: [
        { accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 100, credit: 0 },
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 100 },
      ],
    });
    await expect(journalService.postEntry(draft2.id)).rejects.toThrow(/not active/);
  });

  it('major flows still pass — accounting happy paths', async () => {
    const grDraft = await journalService.createDraft({
      entryDate: new Date('2026-06-15'),
      sourceModule: 'procurement',
      sourceDocumentId: 'gr-chain',
      sourceDocumentType: 'purchase_receipt',
      description: 'GR chain',
      lines: [
        { accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 1000, credit: 0, dimensions: { costCenterId: 'cc-1' } },
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 1000, dimensions: { costCenterId: 'cc-1' } },
      ],
    });
    await journalService.postEntry(grDraft.id);
    const invDraft = await journalService.createDraft({
      entryDate: new Date('2026-06-16'),
      sourceModule: 'procurement',
      sourceDocumentId: 'inv-chain',
      sourceDocumentType: 'supplier_invoice',
      description: 'Invoice chain',
      lines: [
        { accountId: 'acc-inv', accountCode: 'INV', accountName: 'Inventory', debit: 1000, credit: 0, dimensions: { costCenterId: 'cc-1' } },
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 0, credit: 1000, dimensions: { costCenterId: 'cc-1' } },
      ],
    });
    await journalService.postEntry(invDraft.id);
    const payDraft = await journalService.createDraft({
      entryDate: new Date('2026-06-17'),
      sourceModule: 'procurement',
      sourceDocumentId: 'pay-chain',
      sourceDocumentType: 'payment_payable',
      description: 'Payment chain',
      lines: [
        { accountId: 'acc-ap', accountCode: 'AP', accountName: 'Payables', debit: 1000, credit: 0 },
        { accountId: 'acc-cash', accountCode: 'CASH', accountName: 'Cash', debit: 0, credit: 1000 },
      ],
    });
    await journalService.postEntry(payDraft.id);
    for (const id of [grDraft.id, invDraft.id, payDraft.id]) {
      const je = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES][id] as Record<string, unknown>;
      expect(je.status).toBe('posted');
      const lines = je.lines as Array<{ debit: number; credit: number }>;
      const d = lines.reduce((s, l) => s + l.debit, 0);
      const c = lines.reduce((s, l) => s + l.credit, 0);
      expect(d).toBe(c);
    }
    expect(true).toBe(true);
  });
});
