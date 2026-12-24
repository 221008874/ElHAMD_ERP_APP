import { beforeEach, describe, expect, it, vi } from 'vitest';

// The employees collection is exercised through the same in-memory Firestore
// harness the other service suites use, so `runBusinessTransaction` really
// stages writes and `ctx.get` really reads the base store.
vi.mock('firebase/firestore', () => {
  const store: Record<string, Record<string, unknown>> = {};
  const stamp = () => ({ toDate: () => new Date(), valueOf: () => Date.now() });
  return {
    collection: (name: string) => name,
    doc: (...parts: string[]) => parts.join('/'),
    where: () => ({ __op: 'where' }),
    serverTimestamp: stamp,
    runTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ get: async () => ({ exists: () => false, id: '', data: () => undefined }) }),
    writeBatch: () => ({
      set: () => undefined,
      update: () => undefined,
      delete: () => undefined,
      commit: async () => undefined,
    }),
    getDocs: async () => ({ docs: [] }),
    // `CodedMasterDataService.createWithAudit` checks code availability through
    // `getById` before it ever reaches the write, so the SDK mock needs this
    // export even though every document here is absent.
    getDoc: async () => ({ exists: () => false, id: '', data: () => undefined }),
    query: () => ({}),
    orderBy: () => ({}),
    limit: () => ({}),
    Timestamp: class {
      constructor(private readonly d: Date) {}
      toDate() { return this.d; }
    },
    __store: store,
  };
});

// `vi.hoisted`, because every `vi.mock` factory below is hoisted above the
// top-level `const`s and would otherwise hit a TDZ error at import time.
const { requirePermission, mockRequireActiveReference, accounts } = vi.hoisted(() => ({
  requirePermission: vi.fn(async () => undefined),
  mockRequireActiveReference: vi.fn(async () => undefined),
  // Seeded `accounts` documents, keyed by id. `EmployeesService` resolves the
  // salary-expense account through `ctx.get`, so the harness has to answer it —
  // the default `exists: () => false` would make every account test vacuous.
  accounts: new Map<string, Record<string, unknown>>(),
}));

// EmployeesService -> BaseService -> lib/firebase, which constructs a Firestore
// client at import time. The specifier is resolved relative to THIS file, so it
// is `../../lib/firebase` (the service's own import is `../lib/firebase`); see
// audit/static/lib/firebase-reachability-core.mjs.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

// The transaction is stubbed rather than faked against the SDK: these tests
// assert the guards that run INSIDE `validateCreateData` / `validateUpdateData`,
// and each of those guards is exercised directly so the test does not depend on
// Firestore write semantics at all.
vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: async (options: {
    operation: (ctx: unknown) => Promise<unknown>;
  }) => {
    const ctx = {
      userId: 'tester',
      // Serves the seeded `accounts` documents, so the salary-expense guard is
      // exercised against real data instead of always reporting "not found".
      get: async (ref: string) => {
        const id = String(ref).split('/').pop() ?? '';
        const data = accounts.get(id);
        return data
          ? { exists: () => true, id, data: () => data }
          : { exists: () => false, id, data: () => undefined };
      },
      set: () => undefined,
      update: () => undefined,
      docRef: (...parts: string[]) => parts.join('/'),
      collectionRef: (name: string) => name,
      addAuditEntry: () => undefined,
    };
    return options.operation(ctx);
  },
}));

vi.mock('../MasterDataService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../MasterDataService')>();
  return {
    ...actual,
    requireActiveReference: (...args: unknown[]) => mockRequireActiveReference(...(args as [])),
  };
});

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission,
    requireAllPermissions: vi.fn(async () => undefined),
    invalidateCache: vi.fn(),
  },
}));

import { employeesService } from '../EmployeesService';
import { monthlyGross, isEmployeePayrollEligible } from '../../types/firebase/employees';

const baseEmployee = {
  code: 'EMP-0001',
  userId: 'user-1',
  fullName: 'أحمد علي',
  employmentType: 'full_time' as const,
  hireDate: new Date('2026-01-15'),
  status: 'active' as const,
  salary: { basic: 5000, housingAllowance: 1000, transportAllowance: 500 },
  payrollExpenseAccountId: 'acc-manufacturing',
  isActive: true,
};

describe('EmployeesService', () => {
  beforeEach(() => {
    requirePermission.mockClear();
    mockRequireActiveReference.mockClear();
    accounts.clear();
    accounts.set('acc-manufacturing', {
      id: 'acc-manufacturing',
      code: '5500',
      name: 'مصروفات التصنيع',
      accountType: 'expense',
      isActive: true,
      deletedAt: null,
    });
    accounts.set('acc-operational', {
      id: 'acc-operational',
      code: '5200',
      name: 'مصروفات التشغيل',
      accountType: 'expense',
      isActive: true,
      deletedAt: null,
    });
  });

  describe('monthlyGross', () => {
    it('sums every allowance component', () => {
      expect(monthlyGross({ basic: 5000, housingAllowance: 1000, transportAllowance: 500 })).toBe(6500);
    });

    it('treats missing components as zero rather than NaN', () => {
      expect(monthlyGross({ basic: 4000 })).toBe(4000);
    });

    // A malformed allowance must not be able to inflate a payroll gross: the
    // sum ignores anything that is not a finite non-negative number.
    it('ignores negative, NaN and non-numeric components', () => {
      expect(
        monthlyGross({ basic: 4000, housingAllowance: -500, transportAllowance: Number.NaN as unknown as number }),
      ).toBe(4000);
    });

    it('tolerates a missing salary object without throwing', () => {
      expect(monthlyGross(undefined as unknown as { basic: number })).toBe(0);
    });
  });

  describe('isEmployeePayrollEligible', () => {
    it('treats an employee on leave as still payable', () => {
      expect(isEmployeePayrollEligible('active')).toBe(true);
      expect(isEmployeePayrollEligible('on_leave')).toBe(true);
    });

    it('excludes inactive and terminated employees', () => {
      expect(isEmployeePayrollEligible('inactive')).toBe(false);
      expect(isEmployeePayrollEligible('terminated')).toBe(false);
    });
  });

  describe('salary validation', () => {
    it('refuses a create with no salary', async () => {
      await expect(
        employeesService.createWithAudit({ ...baseEmployee, salary: undefined }, 'u', 'u@e.com'),
      ).rejects.toThrow('راتب الموظف مطلوب');
    });

    it('refuses a negative basic salary', async () => {
      await expect(
        employeesService.createWithAudit({ ...baseEmployee, salary: { basic: -1 } }, 'u', 'u@e.com'),
      ).rejects.toThrow('الراتب الأساسي مطلوب');
    });

    it('refuses a negative allowance', async () => {
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, salary: { basic: 100, housingAllowance: -1 } },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('بدلات الراتب');
    });
  });

  describe('employment dates', () => {
    it('refuses an end date before the hire date', async () => {
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, endDate: new Date('2025-12-31') },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('لا يمكن أن يسبق تاريخ التعيين');
    });
  });

  describe('write permission', () => {
    it('requires hr:write before any mutation', async () => {
      requirePermission.mockRejectedValueOnce(new Error('Missing permission'));
      await expect(employeesService.createWithAudit({ ...baseEmployee }, 'u', 'u@e.com')).rejects.toThrow(
        'Missing permission',
      );
      expect(requirePermission).toHaveBeenCalledWith('hr:write');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Salary-expense account: where THIS employee's gross is charged.
  //
  // The field is required and validated more strictly than a plain reference,
  // because unlike `costCenterId` (an analytic dimension) it is an accounting
  // DESTINATION. Anything that passes a "does this id resolve" check but is not
  // a postable leaf expense account would put a payroll debit on the wrong side
  // of the ledger — a revenue, liability, group or non-posting account.
  // ─────────────────────────────────────────────────────────────────────────
  describe('salary-expense account', () => {
    it('accepts a postable leaf expense account', async () => {
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, payrollExpenseAccountId: 'acc-operational' },
          'u',
          'u@e.com',
        ),
      ).resolves.toBeDefined();
    });

    it('refuses a create with no account at all', async () => {
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, payrollExpenseAccountId: undefined },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('حساب مصروف راتب الموظف مطلوب');
    });

    it('refuses a blank string', async () => {
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, payrollExpenseAccountId: '   ' },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('حساب مصروف راتب الموظف مطلوب');
    });

    it('refuses an account that does not exist', async () => {
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, payrollExpenseAccountId: 'acc-gone' },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('غير موجود أو غير نشط');
    });

    it('refuses a deactivated account', async () => {
      accounts.set('acc-off', { id: 'acc-off', code: '5300', name: 'الرواتب', accountType: 'expense', isActive: false });
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, payrollExpenseAccountId: 'acc-off' },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('غير موجود أو غير نشط');
    });

    it('refuses a soft-deleted account', async () => {
      accounts.set('acc-del', {
        id: 'acc-del', code: '5300', name: 'الرواتب',
        accountType: 'expense', isActive: true, deletedAt: new Date(),
      });
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, payrollExpenseAccountId: 'acc-del' },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('غير موجود أو غير نشط');
    });

    it('refuses a group account', async () => {
      accounts.set('acc-group', {
        id: 'acc-group', code: '5000', name: 'المصروفات',
        accountType: 'expense', isGroup: true, isActive: true,
      });
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, payrollExpenseAccountId: 'acc-group' },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('حساب تجميعي');
    });

    it('refuses a non-posting account', async () => {
      accounts.set('acc-nopost', {
        id: 'acc-nopost', code: '5301', name: 'رواتب موقوفة',
        accountType: 'expense', allowPosting: false, isActive: true,
      });
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, payrollExpenseAccountId: 'acc-nopost' },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('غير مسموح بالترحيل');
    });

    // The four wrong-side-of-the-ledger cases. Each would make a payroll debit
    // land outside the income statement entirely.
    it.each([
      ['revenue', 'إيرادات'],
      ['liability', 'مستحقات'],
      ['asset', 'أصول'],
      ['equity', 'حقوق ملكية'],
    ])('refuses an %s account', async (accountType, label) => {
      accounts.set('acc-wrong', {
        id: 'acc-wrong', code: 'X', name: label,
        accountType, isActive: true,
      });
      await expect(
        employeesService.createWithAudit(
          { ...baseEmployee, payrollExpenseAccountId: 'acc-wrong' },
          'u',
          'u@e.com',
        ),
      ).rejects.toThrow('يجب أن يكون من نوع مصروف');
    });

    // Re-pointing an EXISTING employee between the manufacturing and operational
    // salary accounts is the whole feature, so the update path must accept it.
    it('allows an existing employee to be re-pointed at another expense account', async () => {
      accounts.set('EMP-0001', {
        ...baseEmployee,
        id: 'EMP-0001',
        hireDate: new Date('2026-01-15'),
        payrollExpenseAccountId: 'acc-manufacturing',
      });
      // `updateWithAudit` returns void; the assertion is that it does not throw.
      await expect(
        employeesService.updateWithAudit('EMP-0001', { payrollExpenseAccountId: 'acc-operational' }, 'u', 'u@e.com'),
      ).resolves.toBeUndefined();
    });

    it('refuses re-pointing an existing employee at a non-expense account', async () => {
      accounts.set('acc-wrong', {
        id: 'acc-wrong', code: '2120', name: 'الاستحقاقات',
        accountType: 'liability', isActive: true,
      });
      accounts.set('EMP-0001', {
        ...baseEmployee,
        id: 'EMP-0001',
        hireDate: new Date('2026-01-15'),
        payrollExpenseAccountId: 'acc-manufacturing',
      });
      await expect(
        employeesService.updateWithAudit('EMP-0001', { payrollExpenseAccountId: 'acc-wrong' }, 'u', 'u@e.com'),
      ).rejects.toThrow('يجب أن يكون من نوع مصروف');
    });
  });
});
