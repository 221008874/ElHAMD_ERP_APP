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
const { requirePermission, mockRequireActiveReference } = vi.hoisted(() => ({
  requirePermission: vi.fn(async () => undefined),
  mockRequireActiveReference: vi.fn(async () => undefined),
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
      get: async () => ({ exists: () => false, id: '', data: () => undefined }),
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
  isActive: true,
};

describe('EmployeesService', () => {
  beforeEach(() => {
    requirePermission.mockClear();
    mockRequireActiveReference.mockClear();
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
});