import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { resolve } from 'node:path';

const { requirePermission, requireAllPermissions, getSettings } = vi.hoisted(() => ({
  requirePermission: vi.fn(async () => undefined),
  requireAllPermissions: vi.fn(async () => undefined),
  getSettings: vi.fn(async () => ({
    currency: 'SAR',
    autoPostEnabled: true,
    defaultPayrollExpenseAccountId: 'acc-salary-expense',
    defaultPayrollPayableAccountId: 'acc-payroll-payable',
    defaultPayrollBenefitsExpenseAccountId: 'acc-benefits',
  })),
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission,
    requireAllPermissions,
    invalidateCache: vi.fn(),
  },
}));

const journalLines: Array<{ accountId: string; debit: number; credit: number }> = [];
let resolveEntryResult: unknown = { currency: 'SAR', lines: [] };
const resolveEntryCalls: unknown[] = [];
const upsertCalls: unknown[] = [];
const committed: Record<string, unknown> = {};

vi.mock('../AccountingService', () => ({
  accountingSettingsService: { getSettings },
  // A complete posting account: resolvePostingAccounts refuses stubs missing
  // allowPosting / isActive, which are required on every real chart-of-accounts doc.
  accountingService: { getById: async (id: string) => ({ id, code: id, name: id, isGroup: false, allowPosting: true, isActive: true }) },
}));

vi.mock('../AccountBalanceService', () => ({
  accountBalanceService: {
    upsertBalances: async (periodId: string, lines: unknown, accounts: unknown, ctx: unknown) => {
      upsertCalls.push({ periodId, lines, accounts, ctx });
    },
  },
}));

vi.mock('../FiscalPeriodService', () => ({
  fiscalPeriodService: {
    requireOpenPeriod: async () => ({ id: 'fp-2026-01' }),
    requireOpenPeriodInTxn: async () => undefined,
  },
}));

vi.mock('../DocumentNumberService', () => ({
  documentNumberService: { next: async () => 'PR-000001' },
}));

vi.mock('../AccountingEventHandler', () => ({
  accountingEventHandler: {
    resolveEntry: async (event: unknown) => {
      resolveEntryCalls.push(event);
      return resolveEntryResult;
    },
  },
}));

vi.mock('../employees', () => ({}));

vi.mock('../EmployeesService', () => ({
  employeesService: {
    listPayrollEligible: async () => [
      { id: 'EMP-0001', code: 'EMP-0001', fullName: 'أحمد', status: 'active', salary: { basic: 6000, housingAllowance: 1000 }, isActive: true },
    ],
  },
}));

vi.mock('../AttendanceService', () => ({
  attendanceService: {
    listForRange: async () => [
      { id: 'EMP-0001_2026-01-05', employeeId: 'EMP-0001', date: '2026-01-05', status: 'absent' },
      { id: 'EMP-0001_2026-01-06', employeeId: 'EMP-0001', date: '2026-01-06', status: 'absent' },
      { id: 'EMP-0001_2026-01-07', employeeId: 'EMP-0001', date: '2026-01-07', status: 'present' },
    ],
  },
}));

vi.mock('firebase/firestore', () => ({
  doc: (...parts: string[]) => `ref:${parts.join('/')}`,
  collection: (name: string) => name,
  where: () => ({}),
  orderBy: () => ({}),
  limit: () => ({}),
  query: () => ({}),
  serverTimestamp: () => ({ toDate: () => new Date() }),
getDocs: async () => ({ docs: [] }),
    // The standalone read backing `getById` (the OUTSIDE-transaction load of the
    // run). It must return the same fixture the in-transaction read does, or
    // approveRun fails at its first guard before reaching any real logic.
    getDoc: async () => ({ exists: () => true, id: 'run-1', data: () => committed }),
    Timestamp: class {
      constructor(private readonly d: Date = new Date()) {}
      toDate() { return this.d; }
      static now() { return { toDate: () => new Date() }; }
      static fromDate(d: Date) { return { toDate: () => d }; }
    },
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: async (options: {
    operation: (ctx: unknown) => Promise<unknown>;
  }) => {
    const ctx = {
      userId: 'approver-1',
      userEmail: 'approver@e.com',
      docRef: (...parts: string[]) => `payroll_runs/${parts[1]}`,
      collectionRef: (name: string) => name,
      get: async () => ({ exists: () => true, id: 'run-1', data: () => committed }),
      set: (ref: string, data: Record<string, unknown>) => { journalLines.length = 0; Object.assign(committed, { ref, ...data }); },
      update: (_ref: string, data: Record<string, unknown>) => { Object.assign(committed, data); },
      addAuditEntry: () => undefined,
    };
    return options.operation(ctx);
  },
  runBusinessBatch: async () => undefined,
}));

import { PayrollService } from '../PayrollService';
import { computePayslip, sumPayslips, workingDaysInPeriod, payrollPeriodBounds, round2 } from '../../types/firebase/payroll_runs';

describe('computePayslip', () => {
  const base = {
    salary: { basic: 6000, housingAllowance: 1000, transportAllowance: 500 },
    currency: 'SAR',
    workingDays: 22,
    employeeInsuranceRate: 0,
    employerInsuranceRate: 0,
    absenceDeductionEnabled: false,
    overtimeMultiplier: 0,
  };

  it('sums every allowance into the contractual gross', () => {
    expect(computePayslip(base).gross).toBe(7500);
  });

  it('pays gross in full when absence deduction is disabled', () => {
    const slip = computePayslip({ ...base, daysAbsent: 5 });
    expect(slip.absenceDeduction).toBe(0);
    expect(slip.netPay).toBe(7500);
  });

  // The daily rate is derived from BASIC, not gross: an allowance is not earned
  // per day worked, so deducting from gross would over-charge absence.
  // The assertion uses the SERVICE's own daily rate, not an independent
  // `(6000/22)*2`, because the service deliberately rounds the daily rate to 2dp
  // BEFORE multiplying. 6000/22 = 272.727... -> 272.73 -> x2 = 545.46, whereas
  // rounding only at the end gives 545.45. Pinning the service's rounding order is
  // the point; deriving the expectation separately would just re-implement it.
  it('derives the absence daily rate from the basic salary only', () => {
    const slip = computePayslip({ ...base, absenceDeductionEnabled: true, daysAbsent: 2 });
    expect(slip.absenceDeduction).toBe(round2(round2(6000 / 22) * 2));
    expect(slip.netPay).toBe(7500 - slip.absenceDeduction);
  });

  it('never deducts more absence pay than the whole salary', () => {
    const slip = computePayslip({ ...base, absenceDeductionEnabled: true, daysAbsent: 99 });
    expect(slip.absenceDeduction).toBeLessThanOrEqual(slip.gross);
    expect(slip.netPay).toBeGreaterThanOrEqual(0);
  });

  it('withholds the employee share and adds the employer share to cost', () => {
    const slip = computePayslip({ ...base, employeeInsuranceRate: 9.75, employerInsuranceRate: 9 });
    expect(slip.employeeInsurance).toBe(round2((7500 * 9.75) / 100));
    expect(slip.employerInsurance).toBe(round2((7500 * 9) / 100));
    // The employer share is NOT deducted from the employee.
    expect(slip.netPay).toBe(round2(7500 - slip.employeeInsurance));
  });

  // Same rounding-order note as the absence test: the daily rate is rounded to
  // 2dp first, then multiplied by hours and the multiplier.
  it('adds overtime pay at the configured multiplier', () => {
    const slip = computePayslip({ ...base, overtimeHours: 10, overtimeMultiplier: 1.5 });
    expect(slip.overtimePay).toBe(round2(round2(6000 / 22) * 10 * 1.5));
    expect(slip.grossPay).toBe(7500 + slip.overtimePay);
  });

  // A negative allowance or rate must never make net pay negative: that would
  // flow into a journal entry as a CREDIT on the salary expense.
  it('floors net pay at zero even with hostile inputs', () => {
    const slip = computePayslip({
      ...base,
      salary: { basic: 100, housingAllowance: -9999, transportAllowance: Number.NaN },
      employeeInsuranceRate: 100,
      otherDeduction: 5000,
      otherAddition: -5000,
    });
    expect(slip.netPay).toBe(0);
  });

  it('clamps a rate above 100 rather than producing a negative net', () => {
    const slip = computePayslip({ ...base, employeeInsuranceRate: 250 });
    expect(slip.employeeInsurance).toBe(7500);
    expect(slip.netPay).toBe(0);
  });

  it('treats a zero working-day divisor as one day rather than dividing by zero', () => {
    const slip = computePayslip({ ...base, workingDays: 0, absenceDeductionEnabled: true, daysAbsent: 1 });
    expect(Number.isFinite(slip.absenceDeduction)).toBe(true);
    expect(slip.absenceDeduction).toBe(6000);
  });
});

describe('sumPayslips', () => {
  const slip = (net: number, gross: number, employeeInsurance = 0, employerInsurance = 0) => ({
    id: 'x', runId: 'r', employeeId: 'e', employeeCode: 'E', employeeName: 'N',
    basic: gross, housingAllowance: 0, transportAllowance: 0, otherAllowances: 0,
    gross, grossPay: gross, overtimePay: 0, absenceDeduction: 0, daysAbsent: 0,
    employeeInsurance, employerInsurance, otherDeduction: 0, otherAddition: 0,
    netPay: net, currency: 'SAR',
  });

  it('aggregates the totals the journal entry posts from', () => {
    const totals = sumPayslips([
      slip(1000, 1200, 100, 90),
      slip(2000, 2400, 200, 180),
    ]);
    expect(totals.employeeCount).toBe(2);
    expect(totals.grossTotal).toBe(3600);
    expect(totals.employeeInsuranceTotal).toBe(300);
    expect(totals.employerInsuranceTotal).toBe(270);
    expect(totals.netTotal).toBe(3000);
  });
});

describe('period helpers', () => {
  it('counts Sunday-Thursday working days, excluding Friday and Saturday', () => {
    // Verified against the calendar, not assumed: January 2026 has 31 days with
    // 5 Fridays and 5 Saturdays -> 21 working days. February 2026 has 28 days
    // with 4 of each -> 20.
    expect(workingDaysInPeriod('2026-01')).toBe(21);
    expect(workingDaysInPeriod('2026-02')).toBe(20);
  });

  it('returns the full month bounds', () => {
    const { from, to } = payrollPeriodBounds('2026-02');
    expect(from.getDate()).toBe(1);
    expect(to.getDate()).toBe(28);
  });
});

describe('PayrollService.approveRun', () => {
  beforeEach(() => {
    requireAllPermissions.mockClear();
    resolveEntryCalls.length = 0;
    upsertCalls.length = 0;
    for (const key of Object.keys(committed)) delete committed[key];
    Object.assign(committed, {
      status: 'draft',
      runNumber: 'PR-000001',
      period: '2026-01',
      payDate: new Date(2026, 0, 31),
      payslips: [{
        id: 'p1',
        employeeCode: 'EMP-0001',
        employeeName: 'أحمد',
        netPay: 1000,
        employeeInsurance: 100,
        // The account this employee's gross is charged to. Snapshotted onto the
        // payslip at draft time, so it is present on every approval path.
        payrollExpenseAccountId: 'acc-salary-expense',
      }],
      totals: { employeeCount: 1, netTotal: 1000, grossTotal: 1200, employeeInsuranceTotal: 100, employerInsuranceTotal: 90 },
      currency: 'SAR',
    });
    resolveEntryResult = { currency: 'SAR', lines: [{ accountId: 'a', accountCode: 'a', accountName: 'a', debit: 1200, credit: 0 }] };
  });

  it('requires hr:approve plus both accounting authorities', async () => {
    await PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com');
    expect(requireAllPermissions).toHaveBeenCalledWith(['hr:approve', 'accounting:write', 'accounting:post']);
  });

  it('refuses an already-approved run without posting anything', async () => {
    committed.status = 'approved';
    await expect(PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com')).rejects.toThrow('معتمد مسبقاً');
    expect(resolveEntryCalls).toHaveLength(0);
  });

  it('refuses a run with no payslips', async () => {
    committed.payslips = [];
    await expect(PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com')).rejects.toThrow('بدون قسائم رواتب');
  });

  it('refuses a zero-net run', async () => {
    committed.totals = { ...committed.totals, netTotal: 0 };
    await expect(PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com')).rejects.toThrow('صافي الرواتب صفر');
  });

  it('refuses when auto-posting is disabled', async () => {
    getSettings.mockResolvedValueOnce({ currency: 'SAR', autoPostEnabled: false });
    await expect(PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com')).rejects.toThrow('الترحيل التلقائي معطّل');
  });

  it('refuses when the payroll accounts are not configured', async () => {
    getSettings.mockResolvedValueOnce({ currency: 'SAR', autoPostEnabled: true });
    await expect(PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com')).rejects.toThrow('حساب الرواتب المستحقة');
  });

  // The salary-expense account is no longer a company-wide setting, so it is NOT
  // part of this gate. What IS required is that every payslip names an account.
  // Falling back to a global default for the unassigned ones would re-introduce
  // exactly the mis-booking this feature removes: whichever group did not match
  // the default would silently land in the wrong expense account, and it would
  // surface months later as an unexplained variance rather than as a refusal.
  it('refuses a run whose employees have no salary account, naming them', async () => {
    committed.payslips = [
      { ...committed.payslips[0], payrollExpenseAccountId: undefined, employeeName: 'سالم' },
    ];
    await expect(PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com'))
      .rejects.toThrow('سالم');
    expect(resolveEntryCalls).toHaveLength(0);
    expect(committed.status).toBe('draft');
  });

  it('passes the per-account expense split to the line builder', async () => {
    await PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com');
    // One account in the fixture run, so the split is a single bucket equal to
    // `netPay + employeeInsurance` — the same gross the single-line version
    // posted, which is why the ledger's bottom line does not move.
    expect(resolveEntryCalls[0]).toMatchObject({
      data: { expenseByAccount: [{ accountId: 'acc-salary-expense', amount: 1100 }] },
    });
  });

  it('groups a mixed workforce into one bucket per salary account', async () => {
    // The scenario this feature exists for: three direct-labour employees on the
    // manufacturing account and two administrative ones on the operating account.
    // Each employee's gross (netPay + their own withheld insurance) is summed
    // into its own account, so the run posts 2 expense debits, not 5.
    committed.payslips = [
      { id: 'p1', employeeCode: 'EMP-0001', employeeName: 'أحمد', netPay: 1000, employeeInsurance: 100, payrollExpenseAccountId: 'acc-manufacturing' },
      { id: 'p2', employeeCode: 'EMP-0002', employeeName: 'سالم', netPay: 2000, employeeInsurance: 200, payrollExpenseAccountId: 'acc-manufacturing' },
      { id: 'p3', employeeCode: 'EMP-0003', employeeName: 'خالد', netPay: 3000, employeeInsurance: 300, payrollExpenseAccountId: 'acc-manufacturing' },
      { id: 'p4', employeeCode: 'EMP-0004', employeeName: 'نورة', netPay: 4000, employeeInsurance: 0, payrollExpenseAccountId: 'acc-operational' },
      { id: 'p5', employeeCode: 'EMP-0005', employeeName: 'ليلى', netPay: 5000, employeeInsurance: 0, payrollExpenseAccountId: 'acc-operational' },
    ];
    committed.totals = {
      employeeCount: 5,
      netTotal: 15000,
      grossTotal: 18100,
      employeeInsuranceTotal: 600,
      employerInsuranceTotal: 90,
    };

    await PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com');

    const split = (resolveEntryCalls[0] as { data: { expenseByAccount: Array<{ accountId: string; amount: number }> } })
      .data.expenseByAccount;
    // 1100 + 2200 + 3300 = 6600 manufacturing; 4000 + 5000 = 9000 operational.
    expect([...split].sort((a, b) => a.accountId.localeCompare(b.accountId))).toEqual([
      { accountId: 'acc-manufacturing', amount: 6600 },
      { accountId: 'acc-operational', amount: 9000 },
    ]);
    // The invariant that makes the split safe: it re-partitions the gross, it
    // never changes it. `netTotal + employeeInsuranceTotal` is unchanged.
    const splitTotal = split.reduce((sum, s) => sum + s.amount, 0);
    expect(splitTotal).toBe(committed.totals.netTotal + committed.totals.employeeInsuranceTotal);
    expect(committed.status).toBe('approved');
  });

  it('ignores a zero-amount account bucket', async () => {
    // An employee whose net AND withheld both round to zero contributes nothing;
    // writing a 0-debit row would only add noise to the entry.
    committed.payslips = [
      { id: 'p1', employeeCode: 'EMP-0001', employeeName: 'صفر', netPay: 0, employeeInsurance: 0, payrollExpenseAccountId: 'acc-operational' },
      { id: 'p2', employeeCode: 'EMP-0002', employeeName: 'أحمد', netPay: 1000, employeeInsurance: 100, payrollExpenseAccountId: 'acc-salary-expense' },
    ];
    committed.totals = { ...committed.totals, netTotal: 1000 };
    await PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com');
    expect((resolveEntryCalls[0] as { data: { expenseByAccount: unknown[] } }).data.expenseByAccount)
      .toEqual([{ accountId: 'acc-salary-expense', amount: 1100 }]);
  });

  // The employer share is a THIRD account. The fixture run carries
  // `employerInsuranceTotal: 90`, so with the benefits account missing the entry
  // would credit 90 more than it debits — an unbalanced journal entry written
  // inside the approval transaction.
  it('refuses cleanly when the run has an employer share but no benefits account', async () => {
    getSettings.mockResolvedValueOnce({
      currency: 'SAR',
      autoPostEnabled: true,
      defaultPayrollExpenseAccountId: 'acc-salary-expense',
      defaultPayrollPayableAccountId: 'acc-payroll-payable',
      // defaultPayrollBenefitsExpenseAccountId deliberately absent
    });
    await expect(PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com'))
      .rejects.toThrow('حساب مصروف مزايا الموظفين');
  });

  it('writes nothing at all when that refusal happens', async () => {
    getSettings.mockResolvedValueOnce({
      currency: 'SAR',
      autoPostEnabled: true,
      defaultPayrollExpenseAccountId: 'acc-salary-expense',
      defaultPayrollPayableAccountId: 'acc-payroll-payable',
    });
    await expect(PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com')).rejects.toThrow();

    // No journal resolved, no balances touched, run left as a draft.
    expect(resolveEntryCalls).toHaveLength(0);
    expect(upsertCalls).toHaveLength(0);
    expect(committed.status).toBe('draft');
    expect(committed.postedEntryId).toBeUndefined();
  });

  it('still approves a benefits-less configuration when no employer share was computed', async () => {
    // Guards against over-blocking: the third account is only required when a
    // share actually exists. A company with no employer rate configured must be
    // able to run payroll with just the expense and payable accounts.
    committed.totals = {
      ...committed.totals,
      employerInsuranceTotal: 0,
    };
    getSettings.mockResolvedValueOnce({
      currency: 'SAR',
      autoPostEnabled: true,
      defaultPayrollExpenseAccountId: 'acc-salary-expense',
      defaultPayrollPayableAccountId: 'acc-payroll-payable',
    });
    await PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com');
    expect(resolveEntryCalls).toHaveLength(1);
    expect(upsertCalls).toHaveLength(1);
    expect(committed.status).toBe('approved');
  });

  it('approves normally when the benefits account IS configured', async () => {
    // The default `getSettings` fixture includes all three accounts, and the run
    // carries an employer share, so the three-line entry is the balanced case.
    // (The entry id itself is a stub artefact: the mocked `doc` returns a string,
    // so `entryRef.id` is undefined here — the approval state is the signal.)
    await PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com');
    expect(resolveEntryCalls).toHaveLength(1);
    expect(committed.status).toBe('approved');
    expect(committed.approvedBy).toBe('approver-1');
  });

  // resolveEntry returning null means the journal could not be built. Aborting
  // BEFORE the transaction is the point: a committed payroll run with no journal
  // entry is the exact state this module must never produce.
  it('aborts before committing when the journal cannot be resolved', async () => {
    resolveEntryResult = null;
    await expect(PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com')).rejects.toThrow('Failed to post');
    expect(upsertCalls).toHaveLength(0);
    expect(committed.status).toBe('draft');
  });

  it('resolves the payroll event with the three totals the entry posts from', async () => {
    await PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com');
    expect(resolveEntryCalls[0]).toMatchObject({
      eventType: 'PAYROLL_RUN',
      sourceModule: 'hr',
      data: {
        netPayable: 1000,
        employeeInsurance: 100,
        employerInsurance: 90,
      },
    });
  });

  it('updates account balances in the same transaction as the journal', async () => {
    await PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com');
    expect(upsertCalls).toHaveLength(1);
    expect(upsertCalls[0]).toMatchObject({ periodId: 'fp-2026-01' });
  });

  it('marks the run approved with the journal entry id', async () => {
    const entryId = await PayrollService.getInstance().approveRun('run-1', 'u', 'u@e.com');
expect(committed.status).toBe('approved');
      expect(committed.postedEntryId).toBe(entryId);
      expect(committed.approvedBy).toBe('approver-1');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Schema parity: the document createDraft writes vs what the rules require.
  //
  // Payroll run creation was broken in production: `createDraft` omitted
  // `isActive`, which `validPayrollRunSchema()` requires, so the write was
  // rejected with `permission-denied` even though the caller was the OWNER. The
  // error message pointed at permissions because that is what Firestore reports
  // for any rule failure; the schema check had already failed.
  //
  // It survived because (a) the `as unknown as Record<string, unknown>` cast
  // laundered the literal past the compiler, (b) the unit suite mocks Firestore
  // and so cannot observe a rules rejection, and (c) `createDraft` had no test
  // at all - the existing payroll tests cover the pure arithmetic only.
  //
  // The required keys are PARSED OUT OF firestore.rules rather than restated, so
  // this assertion cannot drift away from the rule it protects.
  // ─────────────────────────────────────────────────────────────────────────

  describe('createDraft - the document satisfies validPayrollRunSchema', () => {
    function requiredSchemaKeys(): string[] {
      const rules = fs.readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8');
      const fn = rules.slice(rules.indexOf('function validPayrollRunSchema'));
      const m = /hasAll\(\[([\s\S]*?)\]\)/.exec(fn);
      expect(m, 'could not parse validPayrollRunSchema out of firestore.rules').toBeTruthy();
      return [...m![1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
    }

    beforeEach(() => {
      for (const key of Object.keys(committed)) delete committed[key];
    });

    it('writes every key the schema requires', async () => {
      await PayrollService.getInstance().createDraft(
        '2026-10', new Date(2026, 9, 3), 'u1', 'u1@example.com',
      );

      const required = requiredSchemaKeys();
      expect(required.length).toBeGreaterThan(0);
      const missing = required.filter((key) => !(key in committed));
      expect(missing, 'createDraft omitted keys that firestore.rules requires').toEqual([]);
    });

    it('sets isActive explicitly', async () => {
      await PayrollService.getInstance().createDraft(
        '2026-10', new Date(2026, 9, 3), 'u1', 'u1@example.com',
      );
      expect(committed.isActive).toBe(true);
    });

    it('omits notes entirely when none was given, rather than writing a null', async () => {
      // A present `null` would fail `validOptionalString`, the same class of bug
      // as `isActive`.
      await PayrollService.getInstance().createDraft(
        '2026-10', new Date(2026, 9, 3), 'u1', 'u1@example.com',
      );
      expect('notes' in committed).toBe(false);
    });
  });
