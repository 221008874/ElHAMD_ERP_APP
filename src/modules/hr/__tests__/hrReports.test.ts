import { describe, expect, it } from 'vitest';
import { buildAttendanceRegisterReport, buildPayrollRunReport } from '../hrReports';
import { buildCanonicalDocument } from '../../../lib/document/model';
import type { EmployeeAttendance } from '../../../types/firebase/attendance';
import type { Employee } from '../../../types/firebase/employees';
import type { PayrollRun } from '../../../types/firebase/payroll_runs';

const employeesById = new Map<string, Employee>([
  [
    'E-1',
    { id: 'E-1', code: 'EMP-0001', fullName: 'أحمد عبدالله', department: 'الإنتاج' } as unknown as Employee,
  ],
]);

const record = (over: Partial<EmployeeAttendance> = {}): EmployeeAttendance => ({
  id: 'E-1_2026-01-05',
  employeeId: 'E-1',
  date: '2026-01-05',
  status: 'present',
  isActive: true,
  ...over,
});

describe('buildAttendanceRegisterReport', () => {
  it('is chronological, then by employee id', () => {
    const report = buildAttendanceRegisterReport({
      records: [
        record({ id: 'E-1_2026-01-06', date: '2026-01-06' }),
        record({ id: 'E-2_2026-01-05', employeeId: 'E-2' }),
        record({ id: 'E-1_2026-01-05' }),
      ],
      employeesById,
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(report.rows.map((row) => `${row.date}:${row.employeeCode}`)).toEqual([
      '2026-01-05:EMP-0001',
      '2026-01-05:E-2',
      '2026-01-06:EMP-0001',
    ]);
  });

  it('fills employee columns and falls back to the id when the employee is not loaded', () => {
    const report = buildAttendanceRegisterReport({
      records: [record(), record({ id: 'gone_2026-01-05', employeeId: 'gone' })],
      employeesById,
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(report.rows[0]).toMatchObject({
      employeeCode: 'EMP-0001',
      employeeName: 'أحمد عبدالله',
      department: 'الإنتاج',
      status: 'حاضر',
      overtimeHours: 0,
      corrected: '',
    });
    expect(report.rows[1]).toMatchObject({ employeeCode: 'gone', employeeName: 'gone', department: '—' });
  });

  it('labels every status and keeps the correction flag visible', () => {
    const report = buildAttendanceRegisterReport({
      records: [
        record({ id: 'a', employeeId: 'a', status: 'absent', overtimeHours: 2, corrected: true }),
        record({ id: 'b', employeeId: 'b', status: 'leave' }),
        record({ id: 'c', employeeId: 'c', status: 'holiday', notes: 'عطلة رسمية' }),
      ],
      employeesById,
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(report.rows.map((row) => row.status)).toEqual(['غائب', 'إجازة', 'عطلة']);
    expect(report.rows[0]).toMatchObject({ overtimeHours: 2, corrected: 'مُصحَّح' });
    expect(report.rows[2]).toMatchObject({ notes: 'عطلة رسمية' });
  });

  it('is an HR document with a stable code, filename and meta counts', () => {
    const report = buildAttendanceRegisterReport({
      records: [record(), record({ id: 'E-2_2026-01-05', employeeId: 'E-2' })],
      employeesById,
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(report.kind).toBe('document');
    expect(report.reportCode).toBe('HR-ATTENDANCE-REGISTER');
    expect(report.filename).toBe('attendance-register-2026-01-01_2026-01-31');
    expect(report.meta).toMatchObject({ 'عدد السجلات': 2, 'عدد الموظفين': 2 });
  });

  it('renders the stored day unchanged in the canonical model (no UTC day shift)', () => {
    const report = buildAttendanceRegisterReport({
      records: [record()],
      employeesById,
      from: '2026-01-01',
      to: '2026-01-31',
    });
    const model = buildCanonicalDocument(report);
    expect(model.rows[0]?.byKey.date?.text).toBe('2026-01-05');
  });
});

describe('buildPayrollRunReport', () => {
  const run = {
    id: 'run-1',
    runNumber: 'PR-000001',
    period: '2026-01',
    status: 'approved',
    currency: 'EGP',
    payslips: [
      {
        id: 's1',
        employeeId: 'E-1',
        employeeCode: 'EMP-0001',
        employeeName: 'أحمد عبدالله',
        basic: 4000,
        housingAllowance: 500,
        transportAllowance: 200,
        otherAllowances: 100,
        gross: 4800,
        grossPay: 4800,
        overtimePay: 0,
        absenceDeduction: 0,
        daysAbsent: 0,
        employeeInsurance: 400,
        employerInsurance: 600,
        otherDeduction: 0,
        otherAddition: 0,
        netPay: 4400,
        currency: 'EGP',
      },
      {
        id: 's2',
        employeeId: 'E-2',
        employeeCode: 'EMP-0002',
        employeeName: 'منى',
        basic: 2500,
        housingAllowance: 0,
        transportAllowance: 0,
        otherAllowances: 0,
        gross: 2500,
        grossPay: 2500,
        overtimePay: 0,
        absenceDeduction: 0,
        daysAbsent: 1,
        employeeInsurance: 250,
        employerInsurance: 350,
        otherDeduction: 0,
        otherAddition: 0,
        netPay: 2250,
        currency: 'EGP',
      },
    ],
    totals: {
      employeeCount: 2,
      grossTotal: 7300,
      employeeInsuranceTotal: 650,
      employerInsuranceTotal: 950,
      deductionTotal: 650,
      additionTotal: 0,
      absenceTotal: 0,
      netTotal: 6650,
    },
  } as unknown as PayrollRun;

  it('exports one row per payslip with combined allowances', () => {
    const report = buildPayrollRunReport(run);
    expect(report.title).toContain('PR-000001');
    expect(report.reportCode).toBe('HR-PAYROLL-RUN');
    expect(report.rows).toHaveLength(2);
    expect(report.rows[0]).toMatchObject({
      employeeCode: 'EMP-0001',
      allowances: 800,
      gross: 4800,
      netPay: 4400,
    });
  });

  it('derives per-column totals from the payslips', () => {
    const model = buildCanonicalDocument(buildPayrollRunReport(run));
    expect(model.totals?.byKey.netPay).toBe('6,650.00');
    expect(model.totals?.byKey.absenceDeduction).toBe('0.00');
    expect(model.totals?.byKey.daysAbsent).toBe('1');
  });

  it('carries the run status and currency in the document metadata', () => {
    const report = buildPayrollRunReport(run);
    // Money in the facts band uses the SAME display format as the table cells.
    expect(report.meta).toMatchObject({
      'الحالة': 'معتمد',
      'العملة': 'EGP',
      'إجمالي المستحق': '7,300.00',
      'إجمالي الخصومات': '650.00',
      'إجمالي الصافي': '6,650.00',
    });
  });
});
