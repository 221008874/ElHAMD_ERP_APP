/**
 * Governed HR report models (attendance register + payroll run).
 *
 * Pure builders: they turn already-loaded business records into the canonical
 * `BusinessReportData` shape, so every export format (Excel / PDF / CSV / print)
 * renders the same document and the call sites never format anything.
 */

import type { BusinessReportData } from '../../lib/document/model';
import { formatCellValue } from '../../lib/document/model';
import type { AttendanceStatus, EmployeeAttendance } from '../../types/firebase/attendance';
import type { Employee } from '../../types/firebase/employees';
import type { PayrollRun } from '../../types/firebase/payroll_runs';

export const ATTENDANCE_STATUS_LABEL: Record<AttendanceStatus, string> = {
  present: 'حاضر',
  absent: 'غائب',
  leave: 'إجازة',
  holiday: 'عطلة',
};

export interface AttendanceRegisterInput {
  records: EmployeeAttendance[];
  /**
   * Employees by id, for code/name/department columns. A record whose employee
   * is no longer in the loaded list (terminated, or filtered out) still exports:
   * the id is used as the fallback name rather than dropping the row.
   */
  employeesById: ReadonlyMap<string, Employee>;
  /** Inclusive day range covered by the report, as `YYYY-MM-DD`. */
  from: string;
  to: string;
}

/** One row per saved employee-day, chronologically. */
export function buildAttendanceRegisterReport(input: AttendanceRegisterInput): BusinessReportData {
  const { records, employeesById, from, to } = input;
  const rows = [...records]
    .sort((a, b) =>
      a.date === b.date ? a.employeeId.localeCompare(b.employeeId) : a.date.localeCompare(b.date),
    )
    .map((record) => {
      const employee = employeesById.get(record.employeeId);
      return {
        date: record.date,
        employeeCode: employee?.code ?? record.employeeId,
        employeeName: employee?.fullName ?? record.employeeId,
        department: employee?.department ?? '—',
        status: ATTENDANCE_STATUS_LABEL[record.status] ?? record.status,
        overtimeHours: record.overtimeHours ?? 0,
        notes: record.notes ?? '',
        corrected: record.corrected ? 'مُصحَّح' : '',
      };
    });

  return {
    title: 'سجل الحضور والانصراف',
    subtitle: `من ${from} إلى ${to}`,
    reportCode: 'HR-ATTENDANCE-REGISTER',
    // A document, not a financial report: HR staff export it through the
    // document audit gate instead of needing reports:read + reports:export.
    kind: 'document',
    filename: `attendance-register-${from}_${to}`,
    columns: [
      { key: 'date', label: 'التاريخ', type: 'date' },
      { key: 'employeeCode', label: 'كود الموظف' },
      { key: 'employeeName', label: 'الموظف' },
      { key: 'department', label: 'القسم' },
      { key: 'status', label: 'الحالة' },
      { key: 'overtimeHours', label: 'ساعات إضافية', type: 'number' },
      { key: 'notes', label: 'ملاحظات' },
      { key: 'corrected', label: 'تصحيح' },
    ],
    rows,
    meta: {
      'عدد السجلات': rows.length,
      'عدد الموظفين': new Set(records.map((record) => record.employeeId)).size,
    },
  };
}

/** Payslips of one payroll run, with the run's own totals as the totals row. */
export function buildPayrollRunReport(run: PayrollRun): BusinessReportData {
  const rows = run.payslips.map((slip) => ({
    employeeCode: slip.employeeCode,
    employeeName: slip.employeeName,
    basic: slip.basic,
    allowances: slip.housingAllowance + slip.transportAllowance + slip.otherAllowances,
    gross: slip.gross,
    overtimePay: slip.overtimePay,
    daysAbsent: slip.daysAbsent,
    absenceDeduction: slip.absenceDeduction,
    employeeInsurance: slip.employeeInsurance,
    otherDeduction: slip.otherDeduction,
    otherAddition: slip.otherAddition,
    netPay: slip.netPay,
  }));

  return {
    title: `كشف الرواتب ${run.runNumber}`,
    subtitle: `الفترة ${run.period}`,
    reportCode: 'HR-PAYROLL-RUN',
    kind: 'document',
    filename: `payroll-${run.runNumber}`,
    columns: [
      { key: 'employeeCode', label: 'كود الموظف' },
      { key: 'employeeName', label: 'الموظف' },
      { key: 'basic', label: 'الأساسي', type: 'currency' },
      { key: 'allowances', label: 'البدلات', type: 'currency' },
      { key: 'gross', label: 'الإجمالي التعاقدي', type: 'currency' },
      { key: 'overtimePay', label: 'أجر إضافي', type: 'currency' },
      { key: 'daysAbsent', label: 'أيام غياب', type: 'integer' },
      { key: 'absenceDeduction', label: 'خصم الغياب', type: 'currency' },
      { key: 'employeeInsurance', label: 'تأمينات الموظف', type: 'currency' },
      { key: 'otherDeduction', label: 'خصم آخر', type: 'currency' },
      { key: 'otherAddition', label: 'بدل آخر', type: 'currency' },
      { key: 'netPay', label: 'الصافي', type: 'currency' },
    ],
    rows,
    meta: {
      'الحالة': run.status === 'approved' ? 'معتمد' : 'مسودة',
      'العملة': run.currency,
      'عدد الموظفين': run.totals?.employeeCount ?? rows.length,
      // Same display format as the table's currency cells: a bare `13200`
      // beside `13,200.00` reads as two different magnitudes on one page.
      'إجمالي المستحق': formatCellValue(run.totals?.grossTotal ?? 0, 'currency'),
      'إجمالي الخصومات': formatCellValue(run.totals?.deductionTotal ?? 0, 'currency'),
      'إجمالي الصافي': formatCellValue(run.totals?.netTotal ?? 0, 'currency'),
    },
  };
}
