/**
 * WI-3: wired-account deletion guard.
 *
 * findAccountUsages reports settings defaults + asset links; deleteAccount
 * hard-blocks while any remain (no override).
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
    resolveAuthContext: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
  },
}));

vi.mock('../AuditService', () => ({
  AuditService: { log: vi.fn(async () => {}) },
}));

vi.mock('firebase/firestore', () => {
  const matches = (docVal: Record<string, unknown>, cs: Array<{ field: string; op: string; value: unknown }>) => {
    const readField = (value: unknown, field: string): unknown => field.split('.').reduce<unknown>((current, key) => {
      if (Array.isArray(current)) return current.map((item) => (item as Record<string, unknown>)?.[key]);
      return (current as Record<string, unknown> | null | undefined)?.[key];
    }, value);
    return cs.every((c) => {
      if (!c || typeof c.field !== 'string') return true;
      const value = readField(docVal, c.field);
      if (c.op === '==') return value === c.value;
      if (c.op === 'array-contains') return Array.isArray(value) && value.includes(c.value);
      return true;
    });
  };
  // Mirrors the REAL SDK's FieldValue.delete() sentinel: a FieldValue whose
  // only own property is `_methodName: 'deleteField'` (verified against the
  // installed firebase/firestore). The previous mock invented a
  // `_isDeleteFieldSentinel` property that the SDK never sets, which hid a
  // production bug where cleared mappings could never be saved.
  const isDeleteSentinel = (v: unknown): boolean =>
    typeof v === 'object'
    && v !== null
    && (v as { _methodName?: unknown })._methodName === 'deleteField';
  return {
    collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) {
        const ref = first as { collectionName?: string; id: string };
        return { col: ref.collectionName ?? ref.id, id: `auto-${Math.random().toString(36).slice(2)}` };
      }
      if (third === undefined) return { col: second, id: `auto-${Math.random().toString(36).slice(2)}` };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as { col?: string; collectionName?: string; constraints?: Array<{ field: string; op: string; value: unknown }> };
      const colName = qObj.col ?? qObj.collectionName ?? '';
      // Plain collection ref (getChart/getAll paths use query() -> same shape).
      const cs = qObj.constraints ?? [];
      const entries = Object.entries(mockStore.data[colName] ?? {}).filter(([, d]) =>
        matches(d as Record<string, unknown>, cs),
      );
      return { docs: entries.map(([id, d]) => ({ id, data: () => ({ ...d }) })), size: entries.length };
    }),
    query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ...(ref as object), constraints })),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => new Date('2026-06-01')),
    // Mirrors the real SDK's FieldValue.delete() sentinel closely enough for
    // the update helpers below to recognise and apply removal semantics.
    deleteField: vi.fn(() => ({ _methodName: 'deleteField' })),
    Timestamp: { now: () => new Date('2026-06-01'), fromDate: (d: Date) => d },
    setDoc: vi.fn(async () => {}),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      const target = mockStore.data[ref.col]?.[ref.id];
      if (target) {
        // Real Firestore REMOVES the key whose value is deleteField().
        for (const [k, v] of Object.entries(data)) {
          if (isDeleteSentinel(v)) delete target[k];
          else target[k] = v;
        }
      }
    }),
    addDoc: vi.fn(async () => ({ id: 'new', col: 'x' })),
    deleteDoc: vi.fn(async () => {}),
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: Record<string, unknown>) => Promise<unknown>) => {
      const ops: (() => void)[] = [];
      const transaction = {
        get: vi.fn(async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        }),
        set: vi.fn((ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data };
          });
        }),
        update: vi.fn((ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            const target = mockStore.data[ref.col]?.[ref.id];
            if (target) {
              // Real Firestore REMOVES the key whose value is deleteField();
              // filtering the sentinel out of a spread would silently KEEP the
              // old value, so the parity tests below must see true removal.
              for (const [k, v] of Object.entries(data)) {
                if (isDeleteSentinel(v)) delete target[k];
                else target[k] = v;
              }
            }
          });
        }),
      };
      const result = await cb(transaction);
      ops.forEach((op) => op());
      return result;
    }),
    writeBatch: vi.fn(() => ({ set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}) })),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { accountingService, accountingSettingsService } = await import('../AccountingService');
const { AuthorizationService } = await import('../AuthorizationService');
const { Permissions } = await import('../../constants/permissions');

function seed() {
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-cash': { id: 'acc-cash', code: '1110', name: 'النقدية', accountType: 'asset', isGroup: false, isActive: true, allowPosting: true, deletedAt: null },
    'acc-ap': { id: 'acc-ap', code: '2110', name: 'الموردين', accountType: 'liability', isGroup: false, isActive: true, allowPosting: true, deletedAt: null },
    'acc-free': { id: 'acc-free', code: '9999', name: 'حر', accountType: 'asset', isGroup: false, isActive: true, allowPosting: true, deletedAt: null },
  };
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default',
      autoPostEnabled: true,
      currency: 'SAR',
      defaultCashAccountId: 'acc-cash',
      defaultPayablesAccountId: 'acc-ap',
    },
  };
  mockStore.data[COLLECTIONS.ASSETS] = {
    'asset-1': { id: 'asset-1', assetTag: 'ASSET-001', name: 'Compressor', linkedAccountId: 'acc-ap', deletedAt: null },
  };
  mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {};
  mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] = {};
}

function seedAccount(
  id: string,
  accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense',
  overrides: Record<string, unknown> = {},
) {
  mockStore.data[COLLECTIONS.ACCOUNTS]![id] = {
    id,
    code: id,
    name: id,
    accountType,
    isGroup: false,
    isActive: true,
    allowPosting: true,
    deletedAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockStore.data = {};
  seed();
});

describe('findAccountUsages (WI-3)', () => {
  it('reports settings labels using the account', async () => {
    const u = await accountingService.findAccountUsages('acc-cash');
    expect(u.settings).toContain('حساب النقدية');
    expect(u.assets).toHaveLength(0);
  });

  it('reports asset tags linked to the account', async () => {
    const u = await accountingService.findAccountUsages('acc-ap');
    expect(u.settings).toContain('حساب الموردين (دفع)');
    expect(u.assets).toContain('ASSET-001');
  });

  it('returns empty usages for an unwired account', async () => {
    const u = await accountingService.findAccountUsages('acc-free');
    // PHASE 4: `documents` is ADDITIVE — it reports the payments /
    // bank_statements / bank_transactions references that the previous scan
    // never looked at. `settings` and `assets` keep their original meaning.
    expect(u).toEqual({ settings: [], assets: [], documents: [] });
  });
});

describe('deleteAccount hard-block (WI-3)', () => {
  it('refuses a settings-wired account and names the setting', async () => {
    await expect(accountingService.deleteAccount('acc-cash', 'u1', 'u@test.com')).rejects.toThrow(
      /حساب النقدية/,
    );
    // Not soft-deleted.
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-cash']!.deletedAt).toBeNull();
  });

  it('refuses an asset-linked account and names the asset', async () => {
    await expect(accountingService.deleteAccount('acc-ap', 'u1', 'u@test.com')).rejects.toThrow(
      /ASSET-001/,
    );
  });

  it('refuses an account referenced by a journal line from another source', async () => {
    mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] = {
      'je-1': {
        id: 'je-1',
        sourceDocumentId: 'source-other',
        status: 'posted',
        lines: [{ id: 'line-1', accountId: 'acc-free', debit: 100, credit: 0 }],
      },
    };

    await expect(accountingService.deleteAccount('acc-free', 'u1', 'u@test.com')).rejects.toThrow(
      /مرتبط بقيود محاسبية/,
    );
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-free']!.deletedAt).toBeNull();
  });

  it('deletes an unwired account', async () => {
    await accountingService.deleteAccount('acc-free', 'u1', 'u@test.com');
    expect(mockStore.data[COLLECTIONS.ACCOUNTS]!['acc-free']!.deletedAt).not.toBeNull();
  });
});

describe('AccountingSettingsService.saveSettings', () => {
  it('requires accounting write and commits settings with an atomic audit entry', async () => {
    seedAccount('acc-retained', 'equity');

    const result = await accountingSettingsService.saveSettings({
      currency: 'USD',
      defaultRetainedEarningsAccountId: 'acc-retained',
    });

    expect(AuthorizationService.requirePermission).toHaveBeenCalledWith(Permissions.ACCOUNTING_WRITE);
    expect(result).toMatchObject({
      currency: 'USD',
      defaultRetainedEarningsAccountId: 'acc-retained',
      updatedBy: 'u1',
    });
    expect(Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {})).toContainEqual(
      expect.objectContaining({
        action: 'ACCOUNTING_SETTINGS_UPDATED',
        resource: COLLECTIONS.ACCOUNTING_SETTINGS,
        resourceId: 'default',
        userId: 'u1',
      }),
    );
  });

  it('does not write settings or audit when validation fails', async () => {
    const before = { ...mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default };

    await expect(accountingSettingsService.saveSettings({
      defaultRetainedEarningsAccountId: 'missing-account',
    })).rejects.toThrow(/الحساب غير موجود/);

    expect(mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default).toEqual(before);
    expect(Object.keys(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {})).toHaveLength(0);
  });

  it.each([
    ['inactive', { isActive: false }],
    ['archived', { deletedAt: new Date('2026-06-01') }],
    ['group', { isGroup: true, allowPosting: false }],
    ['non-posting', { allowPosting: false }],
  ])('rejects a %s configured account', async (_name, overrides) => {
    seedAccount('acc-retained', 'equity', overrides);

    await expect(accountingSettingsService.saveSettings({
      defaultRetainedEarningsAccountId: 'acc-retained',
    })).rejects.toThrow();
    expect(mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default).not.toHaveProperty('defaultRetainedEarningsAccountId');
  });

  it.each([
    ['defaultCashAccountId', 'liability'],
    ['defaultReceivablesAccountId', 'liability'],
    ['defaultPayablesAccountId', 'asset'],
    ['defaultVatReceivableAccountId', 'liability'],
    ['defaultVatPayableAccountId', 'asset'],
    ['defaultInventoryAccountId', 'expense'],
    ['defaultRetainedEarningsAccountId', 'revenue'],
    ['defaultRevenueAccountId', 'expense'],
    ['defaultCostOfGoodsSoldAccountId', 'asset'],
    ['defaultLaborClearingAccountId', 'asset'],
    ['defaultAccumulatedDepreciationAccountId', 'expense'],
    ['defaultPayrollExpenseAccountId', 'liability'],
    ['defaultPayrollBenefitsExpenseAccountId', 'revenue'],
    ['defaultPayrollPayableAccountId', 'asset'],
  ])('rejects an incompatible accountType for %s', async (field, accountType) => {
    seedAccount('acc-invalid', accountType as 'asset' | 'liability' | 'equity' | 'revenue' | 'expense');

    await expect(accountingSettingsService.saveSettings({
      [field]: 'acc-invalid',
    } as Parameters<typeof accountingSettingsService.saveSettings>[0])).rejects.toThrow(/نوع الحساب غير متوافق/);
  });

  it('allows revenue or expense for gain and loss settings', async () => {
    seedAccount('acc-gain', 'revenue');

    const result = await accountingSettingsService.saveSettings({
      defaultDisposalGainLossAccountId: 'acc-gain',
      defaultExchangeGainLossAccountId: 'acc-gain',
    });

    expect(result.defaultDisposalGainLossAccountId).toBe('acc-gain');
    expect(result.defaultExchangeGainLossAccountId).toBe('acc-gain');
  });

  it('accepts payroll accounts of their own expected types', async () => {
    seedAccount('acc-payroll-expense', 'expense');
    seedAccount('acc-payroll-benefits', 'expense');
    seedAccount('acc-payroll-payable', 'liability');

    const result = await accountingSettingsService.saveSettings({
      defaultPayrollExpenseAccountId: 'acc-payroll-expense',
      defaultPayrollBenefitsExpenseAccountId: 'acc-payroll-benefits',
      defaultPayrollPayableAccountId: 'acc-payroll-payable',
    });

    expect(result.defaultPayrollExpenseAccountId).toBe('acc-payroll-expense');
    expect(result.defaultPayrollBenefitsExpenseAccountId).toBe('acc-payroll-benefits');
    expect(result.defaultPayrollPayableAccountId).toBe('acc-payroll-payable');
  });

  it('reports every invalid mapping in one error instead of only the first', async () => {
    // A liability is wrong for both cash (asset) and receivables (asset).
    seedAccount('acc-wrong', 'liability');

    const error = await accountingSettingsService
      .saveSettings({
        defaultCashAccountId: 'acc-wrong',
        defaultReceivablesAccountId: 'acc-wrong',
      })
      .then(() => null)
      .catch((e: unknown) => e as Error);

    expect(error).toBeInstanceOf(Error);
    const message = error!.message;
    expect(message).toContain('حساب النقدية');
    expect(message).toContain('حساب العملاء (قبض)');
    expect(message.split('\n').filter(Boolean).length).toBeGreaterThanOrEqual(2);
  });

  it('does not write when accounting write permission is denied', async () => {
    vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('denied'));
    const before = { ...mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default };

    await expect(accountingSettingsService.saveSettings({ currency: 'EUR' })).rejects.toThrow('denied');
    expect(mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default).toEqual(before);
  });

  // ── Rules-parity for the merged-document validator ────────────────────────
  // firestore.rules `isPostingAccountRef` admits only an ABSENT mapping key or
  // a non-empty string pointing at a live posting account. A present `null` is
  // neither, so a null that ever lands on the singleton DENIES every later
  // save with "Missing or insufficient permissions" — including the save that
  // would have fixed it. These tests pin the two behaviours that keep the
  // screen writable: null REMOVES the key, and a legacy pre-null is pruned
  // by the next save instead of poisoning the merged doc.
  it('clears a mapping by REMOVING the key (deleteField), never by storing null', async (_ctx) => {
    seedAccount('acc-cash2', 'asset');
    await accountingSettingsService.saveSettings({ defaultCashAccountId: null });

    const stored = mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default!;
    expect(stored).not.toHaveProperty('defaultCashAccountId');
    expect(stored.currency).toBe('SAR');
  });

  it('self-heals a legacy explicit-null mapping on the next save', async () => {
    // The prod state that denied every owner save: an explicit null left on
    // the singleton by an older writer.
    mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default!.defaultAccumulatedDepreciationAccountId = null;
    seedAccount('acc-accum', 'asset');

    const result = await accountingSettingsService.saveSettings({ currency: 'EGP' });

    const stored = mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default!;
    expect(stored).not.toHaveProperty('defaultAccumulatedDepreciationAccountId');
    expect(result.defaultAccumulatedDepreciationAccountId).toBeUndefined();
    expect(stored.currency).toBe('EGP');
  });

  it('rejects a non-string value on a mapping field before any read', async () => {
    const before = { ...mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default };

    await expect(accountingSettingsService.saveSettings({
      defaultCashAccountId: 42 as unknown as string,
    })).rejects.toThrow(/غير صالحة/);
    expect(mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default).toEqual(before);
  });

  it('validates the app-wide scalar settings at the service boundary', async () => {
    const before = { ...mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default };

    // A fiscal month of 99 is silently clamped to January by fiscalYear.ts, so
    // without this guard the company's fiscal year would change with no error.
    await expect(accountingSettingsService.saveSettings({ fiscalYearStartMonth: 99 }))
      .rejects.toThrow(/بداية السنة المالية/);
    await expect(accountingSettingsService.saveSettings({ currency: '' }))
      .rejects.toThrow(/رمز العملة/);
    await expect(accountingSettingsService.saveSettings({
      payrollSocialInsuranceEmployeeRate: 500,
    })).rejects.toThrow(/نسبة بين 0 و100/);
    await expect(accountingSettingsService.saveSettings({
      payrollOvertimeMultiplier: -1,
    })).rejects.toThrow(/معامل العمل الإضافي/);

    expect(mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]!.default).toEqual(before);
  });
});
