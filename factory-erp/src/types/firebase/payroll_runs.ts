import type { Timestamps } from './common';
import type { EmployeeSalary } from './employees';

/**
 * Payroll run lifecycle.
 *
 * `draft` is the review state: payslips are computed and editable.
 * `approved` is the terminal, posted state — the journal entry exists and
 * balances are updated atomically with it. There is deliberately NO way back
 * from `approved`: a posted payroll run is an accounting fact, and reversing it
 * is a separate, explicit operation (a correction run), not an edit.
 */
export type PayrollRunStatus = 'draft' | 'approved';

/** One employee's calculation for one run. */
export interface Payslip {
  id: string;
  runId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  /** Snapshot of the salary components used, so a payslip stays readable after
   *  the employee's salary changes. */
  basic: number;
  housingAllowance: number;
  transportAllowance: number;
  otherAllowances: number;
  /** basic + every allowance — the contractual monthly gross. */
  gross: number;
  /** Gross pay for THIS run, after absence deduction and overtime. */
  grossPay: number;
  /** Overtime included in grossPay (informational; already inside grossPay). */
  overtimePay: number;
  /** Pay lost to unpaid absence, when the setting is enabled. */
  absenceDeduction: number;
  daysAbsent: number;
  /** Withheld social insurance, as a positive number. */
  employeeInsurance: number;
  /** The employer's share. Cost to the company, never deducted from net. */
  employerInsurance: number;
  /** Other manual deduction/adjustment; positive means deducted. */
  otherDeduction: number;
  otherAddition: number;
  /** What the employee actually receives. Never negative. */
  netPay: number;
  currency: string;
  costCenterId?: string;
  /**
   * Snapshot of the employee's salary-expense account at draft time.
   *
   * Snapshotted for the same reason the salary components are: the payroll run
   * is an accounting fact, so the account a gross was charged to must stay
   * readable after the employee is re-pointed at another one. Without this,
   * re-classifying an employee would silently rewrite the meaning of an already
   * approved run's payslips.
   */
  payrollExpenseAccountId?: string;
  notes?: string;
}

/** The totals a journal entry is built from. Kept on the run so the GL entry
 *  is traceable without re-reading every payslip. */
export interface PayrollTotals {
  employeeCount: number;
  grossTotal: number;
  employeeInsuranceTotal: number;
  employerInsuranceTotal: number;
  deductionTotal: number;
  netTotal: number;
}

export interface PayrollRun extends Timestamps {
  id: string;
  runNumber: string;
  /** Period covered, `YYYY-MM`. */
  period: string;
  /** Posting date — the date the journal entry carries. */
  payDate: Date;
  status: PayrollRunStatus;
  currency: string;
  /**
   * Payslips live INSIDE the run document.
   *
   * This is the deliberate opposite of the chunked attendance design. A run is
   * bounded by headcount and is approved as one indivisible accounting fact, so
   * embedding keeps the whole calculation and its journal entry in ONE atomic
   * write. A 150-employee month is roughly 100 KB, well inside Firestore's
   * 1 MiB document limit; `assertPayslipsFit` refuses rather than silently
   * truncating if that ever stops being true.
   */
  payslips: Payslip[];
  totals: PayrollTotals;
  /** Rates applied to this run, snapshotted so a later settings change does
   *  not retroactively alter an approved run. */
  employeeInsuranceRate: number;
  employerInsuranceRate: number;
  absenceDeductionEnabled: boolean;
  overtimeMultiplier: number;
  approvedAt?: Date;
  approvedBy?: string;
  /** The journal entry posted by this run. */
  postedEntryId?: string;
  entryNumber?: string;
  notes?: string;
  isActive: boolean;
}

/** Pure arithmetic for one employee's payslip. No I/O, fully unit-testable. */
export interface PayslipInput {
  salary: EmployeeSalary;
  currency: string;
  costCenterId?: string;
  daysAbsent?: number;
  /** Working days in the period, used as the absence divisor. */
  workingDays: number;
  overtimeHours?: number;
  employeeInsuranceRate: number;
  employerInsuranceRate: number;
  absenceDeductionEnabled: boolean;
  overtimeMultiplier: number;
  otherDeduction?: number;
  otherAddition?: number;
  notes?: string;
}

/** Round to 2dp, the application's money policy (see AccountingEventHandler). */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const ZERO: EmployeeSalary = { basic: 0 };

/**
 * Compute one payslip.
 *
 * Every input that could make a number wrong is defaulted rather than trusted:
 * a negative rate, a negative allowance, or an absurd hours figure cannot
 * produce a negative net pay, because `netPay` is floored at 0. A negative
 * `netPay` on a payslip would flow straight into a journal entry as a credit on
 * the salary expense, so the floor is a correctness guard, not cosmetics.
 */
export function computePayslip(input: PayslipInput): Omit<Payslip, 'id' | 'runId' | 'employeeId' | 'employeeCode' | 'employeeName'> {
  const basic = nonNegative(input.salary?.basic ?? ZERO.basic);
  const housing = nonNegative(input.salary?.housingAllowance ?? 0);
  const transport = nonNegative(input.salary?.transportAllowance ?? 0);
  const other = nonNegative(input.salary?.otherAllowances ?? 0);
  const gross = round2(basic + housing + transport + other);

  const workingDays = Math.max(1, Math.floor(input.workingDays));
  const daysAbsent = Math.max(0, Math.floor(input.daysAbsent ?? 0));

  // Daily rate is derived from the BASIC salary, not the gross: an allowance is
  // not earned per-day work, so using gross would over-deduct on absence.
  const dailyRate = round2(basic / workingDays);
  const absenceDeduction = input.absenceDeductionEnabled
    ? round2(Math.min(dailyRate * daysAbsent, gross))
    : 0;

  const overtimePay = input.overtimeMultiplier > 0 && (input.overtimeHours ?? 0) > 0
    ? round2(dailyRate * (input.overtimeHours ?? 0) * input.overtimeMultiplier)
    : 0;

  const grossPay = round2(Math.max(0, gross - absenceDeduction + overtimePay));

  const employeeRate = clampRate(input.employeeInsuranceRate);
  const employerRate = clampRate(input.employerInsuranceRate);
  const employeeInsurance = round2((grossPay * employeeRate) / 100);
  const employerInsurance = round2((grossPay * employerRate) / 100);

  const otherDeduction = nonNegative(input.otherDeduction ?? 0);
  const otherAddition = nonNegative(input.otherAddition ?? 0);

  const netPay = round2(Math.max(0, grossPay - employeeInsurance - otherDeduction + otherAddition));

  return {
    basic,
    housingAllowance: housing,
    transportAllowance: transport,
    otherAllowances: other,
    gross,
    grossPay,
    overtimePay,
    absenceDeduction,
    daysAbsent,
    employeeInsurance,
    employerInsurance,
    otherDeduction,
    otherAddition,
    netPay,
    currency: input.currency,
    ...(input.costCenterId ? { costCenterId: input.costCenterId } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
  };
}

/** Sum a run's payslips into the totals the journal entry posts from. */
export function sumPayslips(payslips: Payslip[]): PayrollTotals {
  const totals: PayrollTotals = {
    employeeCount: payslips.length,
    grossTotal: 0,
    employeeInsuranceTotal: 0,
    employerInsuranceTotal: 0,
    deductionTotal: 0,
    netTotal: 0,
  };
  for (const slip of payslips) {
    totals.grossTotal += slip.grossPay;
    totals.employeeInsuranceTotal += slip.employeeInsurance;
    totals.employerInsuranceTotal += slip.employerInsurance;
    totals.deductionTotal += slip.absenceDeduction + slip.employeeInsurance + slip.otherDeduction;
    totals.netTotal += slip.netPay;
  }
  return {
    employeeCount: totals.employeeCount,
    grossTotal: round2(totals.grossTotal),
    employeeInsuranceTotal: round2(totals.employeeInsuranceTotal),
    employerInsuranceTotal: round2(totals.employerInsuranceTotal),
    deductionTotal: round2(totals.deductionTotal),
    netTotal: round2(totals.netTotal),
  };
}

/**
 * Refuse a run whose embedded payslips would exceed Firestore's 1 MiB document
 * limit. A silent truncation would post a journal entry that does not match the
 * stored payslips — the exact "committed state contradicts the detail" failure
 * this module is written to avoid.
 */
export function assertPayslipsFit(payslips: Payslip[], limitBytes = 900_000): void {
  const bytes = new TextEncoder().encode(JSON.stringify(payslips)).length;
  if (bytes > limitBytes) {
    throw new Error(
      `كشف الرواتب كبير جداً (${Math.round(bytes / 1024)} كيلوبايت). `
      + 'قسّم الفترة إلى كشوف متعددة قبل الاعتماد.',
    );
  }
}

/** `YYYY-MM` for a date, local time. */
export function payrollPeriodKey(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  return `${year}-${month}`;
}

/** First and last day of a `YYYY-MM` period. */
export function payrollPeriodBounds(period: string): { from: Date; to: Date } {
  const [year, month] = period.split('-').map((part) => Number(part));
  return {
    from: new Date(year ?? 1970, (month ?? 1) - 1, 1),
    // Day 0 of the NEXT month is the last day of this one.
    to: new Date(year ?? 1970, month ?? 1, 0),
  };
}

/** Working days in a period: Sunday–Thursday, the factory week. */
export function workingDaysInPeriod(period: string): number {
  const { from, to } = payrollPeriodBounds(period);
  let count = 0;
  for (let day = from.getTime(); day <= to.getTime(); day += 86_400_000) {
    const weekday = new Date(day).getDay();
    // 5 and 6 are Friday and Saturday.
    if (weekday !== 5 && weekday !== 6) count += 1;
  }
  return Math.max(1, count);
}

function nonNegative(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return numeric < 0 ? 0 : numeric;
}

function clampRate(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  if (numeric < 0) return 0;
  return numeric > 100 ? 100 : numeric;
}