import type { Timestamps } from './common';

/**
 * One employee's state for one calendar day.
 *
 * `leave` and `holiday` are payroll-relevant but not "absent": the payroll
 * deduction logic (Phase 3) is what decides whether a day costs the employee
 * pay. This module only records the fact, so a leave day is never silently
 * recorded as an absence.
 */
export type AttendanceStatus = 'present' | 'absent' | 'leave' | 'holiday';

export const ATTENDANCE_STATUSES: AttendanceStatus[] = ['present', 'absent', 'leave', 'holiday'];

/** A day the employee is not marked absent. */
export function isPaidDay(status: AttendanceStatus): boolean {
  return status !== 'absent';
}

/**
 * The document id for one employee-day: `<employeeId>_<YYYY-MM-DD>`.
 *
 * Deterministic on purpose. Two consequences, both wanted:
 *  - re-entering the same day UPDATES the one record instead of creating a
 *    second, so a day can never hold two conflicting states;
 *  - a payroll period read is a bounded range query, not a scan.
 */
export function attendanceDocId(employeeId: string, date: Date): string {
  return `${employeeId}_${dateKey(date)}`;
}

/** `YYYY-MM-DD` in LOCAL time. Deliberately not `toISOString()`, which shifts the
 *  day across the UTC boundary for evening entries and would file the record
 *  under the wrong date. */
export function dateKey(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Parses `YYYY-MM-DD` back to a LOCAL midnight Date, for form inputs. */
export function dateFromKey(key: string): Date {
  const [year, month, day] = key.split('-').map((part) => Number(part));
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

/**
 * Whether a calendar day is a working day for this factory: Sunday–Thursday.
 *
 * Mirrors the week `workingDaysInPeriod` (payroll_runs) counts, and exists so
 * "missed attendance" never flags a Friday or Saturday. A day that was saved
 * as a `holiday` on a weekend is simply a saved day.
 */
export function isWorkingDay(date: Date): boolean {
  const weekday = date.getDay();
  // 5 and 6 are Friday and Saturday.
  return weekday !== 5 && weekday !== 6;
}

export interface EmployeeAttendance extends Timestamps {
  id: string;
  employeeId: string;
  /** Convenience mirror of the id suffix, so a day query never needs to parse the id. */
  date: string;
  status: AttendanceStatus;
  /** Optional worked hours; payroll treats these as informational, not a basis. */
  workedHours?: number;
  overtimeHours?: number;
  notes?: string;
  /** Set when an entry overwrote an existing one, so a correction is visible. */
  corrected?: boolean;
  isActive: boolean;
}

/** One row of the day sheet: what the user chose for one employee. */
export interface AttendanceEntryInput {
  employeeId: string;
  status: AttendanceStatus;
  workedHours?: number;
  overtimeHours?: number;
  notes?: string;
}

export interface AttendanceDayResult {
  /** How many employee-day records this call wrote. */
  written: number;
  /** How many of those overwrote an existing record. */
  corrected: number;
}