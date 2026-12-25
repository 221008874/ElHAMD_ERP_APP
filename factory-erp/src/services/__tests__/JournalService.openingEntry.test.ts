/**
 * JournalService.createOpeningDraft tests — opening balances (قيود افتتاحية).
 *
 * An opening entry states what the company already owns and owes on its first
 * day. It is stored as an ordinary draft journal entry tagged
 * `sourceDocumentType: 'opening'` so the reports (which derive from posted
 * journal lines, never from the account_balances cache) pick it up with no
 * report-layer special case.
 *
 * Covered:
 *   - signed one-side grid rows expand to exactly one journal line each
 *   - the entry is tagged + retrievable by its fixed sourceDocumentId
 *   - only Balance Sheet accounts may be opened (metadata OR accountType fallback)
 *   - group / inactive / unknown accounts are refused with a precise reason
 *   - one account may appear only once
 *   - an unbalanced or all-zero grid never reaches the ledger
 *   - a rejected call writes nothing at all
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

// ── Shared mock store ──────────────────────────────────────────────────────
const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-01-01T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['accounting:write', 'accounting:post'] as any,
}));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matches(docVal: Record<string, unknown>): boolean {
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
      if (Array.isArray(qObj.constraints)) {
        activeConstraints = qObj.constraints as { field: string; op: string; value: unknown }[];
      }
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (activeConstraints.length > 0) {
        entries = entries.filter(([, d]) => matches(d as Record<string, unknown>));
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
    updateDoc: vi.fn(async () => {}),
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
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
            }
          });
        },
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
        commit: async () => { ops.forEach(op => op()); },
      };
    }),
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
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
      txOps.forEach(op => op());
      return result;
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAnyPermission: vi.fn().mockResolvedValue(mockAuthCtx),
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

import { JournalService, journalService } from '../JournalService';

// ── Fixtures ───────────────────────────────────────────────────────────────
interface SeedOverrides {
  accountType?: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  category?: string;
  isGroup?: boolean;
  allowPosting?: boolean;
  isActive?: boolean;
  omitCategory?: boolean;
}

function seedAccount(id: string, code: string, name: string, o: SeedOverrides = {}) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  const account: Record<string, unknown> = {
    id,
    code,
    name,
    accountType: o.accountType ?? 'asset',
    level: 3,
    isGroup: o.isGroup ?? false,
    allowPosting: o.allowPosting ?? true,
    isActive: o.isActive ?? true,
    deletedAt: null,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  if (!o.omitCategory && o.category) account.category = o.category;
  mockStore.data[COLLECTIONS.ACCOUNTS]![id] = account;
}

function seedSettings() {
  if (!mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]) mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!['default'] = {
    id: 'default',
    currency: 'SAR',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

function seedChart() {
  seedAccount('acc-cash', '1110', 'النقدية', { accountType: 'asset', category: 'current_asset' });
  seedAccount('acc-inv', '1141', 'المواد الخام', { accountType: 'asset', category: 'current_asset' });
  seedAccount('acc-ap', '2110', 'ذمم الموردين', { accountType: 'liability', category: 'current_liability' });
  seedAccount('acc-capital', '3100', 'رأس المال', { accountType: 'equity', category: 'equity' });
  seedAccount('acc-revenue', '4100', 'إيرادات المبيعات', { accountType: 'revenue', category: 'revenue' });
  seedAccount('acc-cogs', '5100', 'تكلفة المبيعات', { accountType: 'expense', category: 'cogs' });
  // Legacy accounts with NO category metadata: classification must fall back to
  // accountType, exactly as the reports do.
  seedAccount('acc-legacy-asset', '1990', 'أصل قديم', { accountType: 'asset', omitCategory: true });
  seedAccount('acc-legacy-expense', '5990', 'مصروف قديم', { accountType: 'expense', omitCategory: true });
  // Refusals.
  seedAccount('acc-group', '1100', 'الأصول المتداولة', { accountType: 'asset', isGroup: true, allowPosting: false, category: 'current_asset' });
  seedAccount('acc-inactive', '1150', 'البضاعة التامة', { accountType: 'asset', isActive: false, category: 'current_asset' });
}

function openingEntries(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  if (!col) return [];
  return Object.entries(col).map(([id, doc]) => ({ id, ...doc }));
}

const BALANCED = {
  entryDate: new Date('2026-01-01'),
  description: 'رصيد افتتاحي',
  lines: [
    { accountId: 'acc-cash', amount: 1000 },
    { accountId: 'acc-inv', amount: 5000 },
    { accountId: 'acc-ap', amount: -2000 },
    { accountId: 'acc-capital', amount: -4000 },
  ],
};

beforeEach(() => {
  mockStore.data = {};
  mockStore.docCounter = 0;
  jeCounter = 0;
  vi.clearAllMocks();
  seedChart();
  seedSettings();
});

describe('JournalService.createOpeningDraft', () => {
  describe('success', () => {
    it('writes one balanced draft journal entry tagged as an opening entry', async () => {
      const entry = await journalService.createOpeningDraft(BALANCED);

      expect(entry.status).toBe('draft');
      expect(entry.sourceModule).toBe('manual');
      expect(entry.sourceDocumentType).toBe(JournalService.OPENING_SOURCE_DOCUMENT_TYPE);
      expect(entry.sourceDocumentId).toBe(JournalService.OPENING_SOURCE_DOCUMENT_ID);
      expect(entry.entryNumber).toBe('JE-0001');
      expect(entry.currency).toBe('SAR');
      expect(entry.totalDebit).toBe(6000);
      expect(entry.totalCredit).toBe(6000);

      expect(openingEntries()).toHaveLength(1);
      expect(openingEntries()[0]).toMatchObject({
        entryNumber: 'JE-0001',
        status: 'draft',
        totalDebit: 6000,
        totalCredit: 6000,
      });
    });

    it('expands each signed row into exactly one single-sided journal line', async () => {
      const entry = await journalService.createOpeningDraft(BALANCED);

      // Debit side: the two positive rows. Credit side: the two negative rows,
      // stored as positive credits. No line may carry both a debit and a credit.
      expect(entry.lines).toEqual([
        { id: 'line-1', accountId: 'acc-cash', accountCode: '1110', accountName: 'النقدية', debit: 1000, credit: 0 },
        { id: 'line-2', accountId: 'acc-inv', accountCode: '1141', accountName: 'المواد الخام', debit: 5000, credit: 0 },
        { id: 'line-3', accountId: 'acc-ap', accountCode: '2110', accountName: 'ذمم الموردين', debit: 0, credit: 2000 },
        { id: 'line-4', accountId: 'acc-capital', accountCode: '3100', accountName: 'رأس المال', debit: 0, credit: 4000 },
      ]);
      expect(entry.lines.every((l) => (l.debit > 0) !== (l.credit > 0))).toBe(true);
    });

    it('discards rows left at zero without rejecting the entry', async () => {
      const entry = await journalService.createOpeningDraft({
        ...BALANCED,
        lines: [...BALANCED.lines, { accountId: 'acc-revenue', amount: 0 }],
      });
      // The zero revenue row never becomes a journal line, so the
      // income-statement guard never has to fire.
      expect(entry.lines).toHaveLength(4);
      expect(entry.lines.some((l) => l.accountId === 'acc-revenue')).toBe(false);
    });

    it('keeps a rounded-but-balanced grid within the 0.005 money tolerance', async () => {
      const entry = await journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-cash', amount: 100.004 }, { accountId: 'acc-ap', amount: -100 }],
      });
      expect(entry.totalDebit).toBeCloseTo(100.004, 5);
      expect(entry.totalCredit).toBeCloseTo(100, 5);
    });

    it('is retrievable by the fixed source document id used by the opening screen', async () => {
      await journalService.createOpeningDraft(BALANCED);
      const found = await journalService.getEntriesBySource(JournalService.OPENING_SOURCE_DOCUMENT_ID);
      expect(found).toHaveLength(1);
      expect(found[0]?.entryNumber).toBe('JE-0001');
    });
  });

  describe('account eligibility', () => {
    it('refuses a revenue account with the income-statement reason', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-revenue', amount: 100 }, { accountId: 'acc-cash', amount: -100 }],
      })).rejects.toThrow(/قائمة الدخل/);
    });

    it('refuses a cost-of-sales account', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-cogs', amount: 100 }, { accountId: 'acc-cash', amount: -100 }],
      })).rejects.toThrow(/قائمة الدخل/);
    });

    it('classifies a legacy account with no category metadata by its accountType', async () => {
      // No metadata: an asset defaults to a balance-sheet category, so it opens.
      const assetEntry = await journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-legacy-asset', amount: 750 }, { accountId: 'acc-cash', amount: -750 }],
      });
      expect(assetEntry.lines[0]).toMatchObject({ accountId: 'acc-legacy-asset', debit: 750 });

      // No metadata: an expense defaults to an income-statement category, so it
      // is refused — exactly as the Balance Sheet report would exclude it.
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-legacy-expense', amount: 750 }, { accountId: 'acc-cash', amount: -750 }],
      })).rejects.toThrow(/قائمة الدخل/);
    });

    it('refuses a group account', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-group', amount: 100 }, { accountId: 'acc-cash', amount: -100 }],
      })).rejects.toThrow(/لا يقبل الترحيل/);
    });

    it('refuses an inactive account', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-inactive', amount: 100 }, { accountId: 'acc-cash', amount: -100 }],
      })).rejects.toThrow(/غير نشط/);
    });

    it('refuses an unknown account', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-missing', amount: 100 }, { accountId: 'acc-cash', amount: -100 }],
      })).rejects.toThrow(/الحساب غير موجود/);
    });

    it('refuses the same account twice instead of silently netting it', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [
          { accountId: 'acc-cash', amount: 1000 },
          { accountId: 'acc-cash', amount: -400 },
          { accountId: 'acc-capital', amount: -600 },
        ],
      })).rejects.toThrow(/مكرر/);
    });
  });

  describe('validation', () => {
    it('refuses an unbalanced grid', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-cash', amount: 1000 }, { accountId: 'acc-capital', amount: -400 }],
      })).rejects.toThrow(/غير متوازن/);
    });

    it('refuses a grid whose rows are all zero', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-cash', amount: 0 }, { accountId: 'acc-ap', amount: 0 }],
      })).rejects.toThrow(/رصيد واحد على الأقل/);
    });

    it('refuses an empty grid', async () => {
      await expect(journalService.createOpeningDraft({ ...BALANCED, lines: [] }))
        .rejects.toThrow(/رصيد واحد على الأقل/);
    });

    it('refuses a non-finite amount by naming the row', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-cash', amount: Number.NaN }, { accountId: 'acc-ap', amount: -100 }],
      })).rejects.toThrow(/السطر 1/);
    });
  });

  describe('atomicity', () => {
    it('writes nothing when validation rejects the entry', async () => {
      await expect(journalService.createOpeningDraft({
        ...BALANCED,
        lines: [{ accountId: 'acc-revenue', amount: 100 }, { accountId: 'acc-cash', amount: -100 }],
      })).rejects.toThrow();

      expect(openingEntries()).toHaveLength(0);
      expect(mockStore.data[COLLECTIONS.ACCOUNT_BALANCES]).toBeUndefined();
    });

    it('does not touch account_balances — the opening entry lives in the ledger only', async () => {
      await journalService.createOpeningDraft(BALANCED);
      // account_balances stays empty until the entry is POSTED (postEntry owns
      // the balance upsert), so no cache row can drift from the journals.
      expect(mockStore.data[COLLECTIONS.ACCOUNT_BALANCES]).toBeUndefined();
    });
  });
});