import type { Timestamps } from './common';

/**
 * Employment status.
 *
 * `active` and `on_leave` are both payroll-eligible (an employee on leave is
 * still paid); `terminated` and `inactive` are excluded from payroll runs.
 */
export type EmployeeStatus = 'active' | 'on_leave' | 'inactive' | 'terminated';

/** An employee still eligible for a payroll run. */
export function isEmployeePayrollEligible(status: EmployeeStatus): boolean {
  return status === 'active' || status === 'on_leave';
}

export type EmploymentType = 'full_time' | 'part_time' | 'contract' | 'temporary';

/**
 * Monthly salary components, in the employee's currency.
 *
 * There is deliberately NO statutory rate field (GOSI / social-insurance
 * percentages) on this type. Those are company-and-jurisdiction policy, so they
 * belong in accounting settings as configurable rates, not baked into an
 * employee document. A payroll run reads the configured rate; if none is
 * configured the contribution is zero rather than guessed.
 */
export interface EmployeeSalary {
  /** Base monthly salary. Always present, never negative. */
  basic: number;
  housingAllowance?: number;
  transportAllowance?: number;
  /** Any other recurring monthly allowance, in one bucket. */
  otherAllowances?: number;
}

/** Sum of every allowance component — the employee's contractual monthly gross. */
export function monthlyGross(salary: EmployeeSalary): number {
  const components = [
    salary?.basic,
    salary?.housingAllowance,
    salary?.transportAllowance,
    salary?.otherAllowances,
  ];
  return components.reduce<number>((sum, value) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return sum;
    return sum + value;
  }, 0);
}

export interface Employee extends Timestamps {
  id: string;
  /** Employee code, also the document id (e.g. `EMP-0001`). */
  code: string;
  /**
   * The `users` document this employee signs in with.
   *
   * Required, not optional: this application requires a login account for every
   * employee, so an employee record without one would be an orphan payroll
   * subject that can never be reconciled against an authenticated identity.
   */
  userId: string;
  fullName: string;
  email?: string;
  phone?: string;
  /** National ID / Iqama number. */
  nationalId?: string;
  nationality?: string;
  jobTitle?: string;
  /**
   * Free text until a departments master exists. Deliberately NOT a reference
   * to a collection: departments are out of scope for the first HR tranche, and
   * an unvalidated id would be a dangling reference.
   */
  department?: string;
  employmentType: EmploymentType;
  hireDate: Date;
  /** Nullable so the form can CLEAR it: `undefined` is dropped by the Firestore client. */
  endDate?: Date | null;
  status: EmployeeStatus;
  salary: EmployeeSalary;
  /** Defaults to the base currency when absent. */
  currency?: string;
  /** Per-department payroll cost allocation (existing `cost_centers` collection). */
  costCenterId?: string;
  /**
   * The salary-expense account THIS employee's gross pay is charged to.
   *
   * Not a department, and not a setting. A factory books its direct labour
   * against the manufacturing expense account while its administrative staff
   * are an operating cost, so the payroll expense destination is a property of
   * the individual, not of the company. A single global
   * `defaultPayrollExpenseAccountId` cannot express that: one of the two groups
   * is always mis-booked.
   *
   * It points at a real `accounts` document, so the chart of accounts stays the
   * only place an account is defined. The employee form requires it and
   * `EmployeesService` refuses anything that is not an active, postable leaf
   * `expense` account, which means a posting to it can never silently land in a
   * revenue, liability or group account.
   */
  payrollExpenseAccountId?: string;
  bankName?: string;
  iban?: string;
  notes?: string;
  /** Soft-delete + picker mirror; `status` is the employment truth. */
  isActive: boolean;
}

export interface EmployeeCreate {
  code: string;
  userId: string;
  fullName: string;
  email?: string;
  phone?: string;
  nationalId?: string;
  nationality?: string;
  jobTitle?: string;
  department?: string;
  employmentType: EmploymentType;
  hireDate: Date;
  endDate?: Date | null;
  status: EmployeeStatus;
  salary: EmployeeSalary;
  currency?: string;
  costCenterId?: string;
  /** Required on the employee form: the account this employee's gross is charged to. */
  payrollExpenseAccountId?: string;
  bankName?: string;
  iban?: string;
  notes?: string;
}

export interface EmployeeUpdate {
  code?: never;
  /** Immutable: the login account an employee is bound to is never re-pointed. */
  userId?: never;
  fullName?: string;
  email?: string;
  phone?: string;
  nationalId?: string;
  nationality?: string;
  jobTitle?: string;
  department?: string;
  employmentType?: EmploymentType;
  hireDate?: Date;
  endDate?: Date | null;
  status?: EmployeeStatus;
  salary?: EmployeeSalary;
  currency?: string;
  costCenterId?: string;
  /** Editable after creation — this is how existing staff get re-pointed. */
  payrollExpenseAccountId?: string;
  bankName?: string;
  iban?: string;
  notes?: string;
}