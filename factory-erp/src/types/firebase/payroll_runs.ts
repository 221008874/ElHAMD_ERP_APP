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

/** How the payroll payable is settled. Mirrors the payment methods of `PaymentService`. */
export type PayrollPaymentMethod = 'cash' | 'bank';

/** One employee's calculation for one run. */
export interface Payslip {
  id: string;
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
  /** Sum of `grossPay` (already net of absence and inclusive of overtime). */
  grossTotal: number;
  employeeInsuranceTotal: number;
  employerInsuranceTotal: number;
  /**
   * Amounts WITHHELD from `grossPay` (employee insurance + manual deductions).
   *
   * Absence is deliberately NOT included: `grossPay` already had it subtracted,
   * so counting it again made `grossTotal - deductionTotal` disagree with
   * `netTotal` by exactly the absence (and overtime/addition) amounts.
   * Invariant: `grossTotal - deductionTotal + additionTotal = netTotal`.
   */
  deductionTotal: number;
  /** Manual bonuses, the other side of the invariant. Absent on legacy runs. */
  additionTotal?: number;
  /** Absence pay lost, informational: already excluded from `grossTotal`. */
  absenceTotal?: number;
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
  /**
   * Settlement of the payable approval created. The HR module posts the
   * disbursement too, so the liability is not left to a manual journal.
   */
  paidAt?: Date;
  paidBy?: string;
  paymentMethod?: PayrollPaymentMethod;
  paymentAccountId?: string;
  /** The journal entry that debited payroll payable and credited cash/bank. */
  paymentEntryId?: string;
  paymentEntryNumber?: string;
  /**
   * The liability THIS run posted: the credit to the payroll-payable account in
   * its approval entry. Snapshot at approval so settlement pays exactly what was
   * booked, even if older approval logic credited a different amount.
   */
  payableAmount?: number;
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

/**
 * Contractual working hours in one working day, used to turn the daily rate into
 * an HOURLY rate for overtime.
 *
 * The absence rate is daily (basic / working days) because an allowance is not
 * earned per day. Overtime, however, is recorded in HOURS
 * (`employee_attendance.overtimeHours`), so multiplying the daily rate by hours
 * would pay a full day for every overtime hour. Eight hours is the standard
 * factory shift; it is a named constant so the assumption is explicit rather
 * than buried in the arithmetic.
 */
export const STANDARD_WORK_HOURS_PER_DAY = 8;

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
export function computePayslip(input: PayslipInput): Omit<Payslip, 'id' | 'employeeId' | 'employeeCode' | 'employeeName'> {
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

  // Overtime is in HOURS, so the daily rate is divided by the standard shift
  // length first. Using the daily rate directly paid a whole day per overtime
  // hour (see STANDARD_WORK_HOURS_PER_DAY).
  const hourlyRate = round2(dailyRate / STANDARD_WORK_HOURS_PER_DAY);
  const overtimePay = input.overtimeMultiplier > 0 && (input.overtimeHours ?? 0) > 0
    ? round2(hourlyRate * (input.overtimeHours ?? 0) * input.overtimeMultiplier)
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
    additionTotal: 0,
    absenceTotal: 0,
    netTotal: 0,
  };
  for (const slip of payslips) {
    // `?? 0` on every component: a legacy or partially-written payslip must not
    // turn the whole run into NaN. `NaN <= 0` is false, so a NaN netTotal would
    // even pass the "net is zero" guards and post a nonsense entry.
    totals.grossTotal += slip.grossPay ?? 0;
    totals.employeeInsuranceTotal += slip.employeeInsurance ?? 0;
    totals.employerInsuranceTotal += slip.employerInsurance ?? 0;
    // Withheld from grossPay only. `absenceDeduction` is already reflected in
    // grossPay, so adding it here double-counted it (see PayrollTotals).
    totals.deductionTotal += (slip.employeeInsurance ?? 0) + (slip.otherDeduction ?? 0);
    totals.additionTotal = (totals.additionTotal ?? 0) + (slip.otherAddition ?? 0);
    totals.absenceTotal = (totals.absenceTotal ?? 0) + (slip.absenceDeduction ?? 0);
    totals.netTotal += slip.netPay ?? 0;
  }
  return {
    employeeCount: totals.employeeCount,
    grossTotal: round2(totals.grossTotal),
    employeeInsuranceTotal: round2(totals.employeeInsuranceTotal),
    employerInsuranceTotal: round2(totals.employerInsuranceTotal),
    deductionTotal: round2(totals.deductionTotal),
    additionTotal: round2(totals.additionTotal ?? 0),
    absenceTotal: round2(totals.absenceTotal ?? 0),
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
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) {
    throw new Error(`فترة الرواتب يجب أن تكون بصيغة YYYY-MM: ${period}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new Error(`شهر فترة الرواتب غير صالح (${month}) — يجب أن يكون بين 01 و 12`);
  }
  return {
    from: new Date(year, month - 1, 1),
    // Day 0 of the NEXT month is the last day of this one.
    to: new Date(year, month, 0),
  };
}

/** Working days in a period: Sunday–Thursday, the factory week. */
export function workingDaysInPeriod(period: string): number {
  const { from, to } = payrollPeriodBounds(period);
  const year = from.getFullYear();
  const month = from.getMonth();
  const lastDay = to.getDate();
  let count = 0;
  // Walk CALENDAR days, not fixed 24h steps: adding 86_400_000 ms across a DST
  // transition lands on 23:00 of the previous day (or 01:00 of the next), which
  // can count a date twice or skip one in timezones whose transition falls
  // inside the month.
  for (let day = 1; day <= lastDay; day += 1) {
    const weekday = new Date(year, month, day).getDay();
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