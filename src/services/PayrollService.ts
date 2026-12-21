import { doc, where, Timestamp, serverTimestamp } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { runBusinessTransaction } from './TransactionContext';
import { employeesService } from './EmployeesService';
import { attendanceService } from './AttendanceService';
import { accountingSettingsService, accountingService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { resolvePostingAccounts } from './postingAccounts';
import { assertNoExistingClaim } from './parentDocument';
import { documentNumberService } from './DocumentNumberService';
import { accountingEventHandler } from './AccountingEventHandler';
import { AccountingPostingError } from '../types/errors';
import { resolveConfiguredBaseCurrency } from '../lib/currency';
import { isEmployeePayrollEligible, monthlyGross, type Employee } from '../types/firebase/employees';
import {
  assertPayslipsFit,
  computePayslip,
  payrollPeriodBounds,
  payrollPeriodKey,
  round2,
  sumPayslips,
  workingDaysInPeriod,
  type Payslip,
  type PayrollRun,
} from '../types/firebase/payroll_runs';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';

/**
 * Payroll.
 *
 * Two authorities, mirroring procurement: `hr:write` prepares a run, `hr:approve`
 * approves it. Approval is where the money and the ledger move, and it happens in
 * ONE transaction: payslips + journal entry + account balances + the run's own
 * status + the audit entry all commit together, or none of them do. This is the
 * same "Option A" shape as postInvoice / postGoodsReceipt / completeDelivery —
 * `resolveEntry`, never `emit`, because `emit` posts its journal in a DIFFERENT
 * transaction from the business write and would leave a committed payroll run
 * with no journal entry (or the reverse) if either half failed.
 */
export class PayrollService extends BaseEntityService<PayrollRun> {
  private static instance: PayrollService;

  private constructor() {
    super(COLLECTIONS.PAYROLL_RUNS);
  }

  static getInstance(): PayrollService {
    if (!PayrollService.instance) {
      PayrollService.instance = new PayrollService();
    }
    return PayrollService.instance;
  }

  /** Every run, newest period first. Not period-filtered in the query because
   *  `orderBy(period)` would need a composite that is not deployed — same
   *  constraint documented in `EmployeesService.listActive`. */
  async listRuns(): Promise<PayrollRun[]> {
    const rows = await this.query({ constraints: [], orderByField: 'period', limitCount: 100 });
    return rows
      .filter((row) => row.deletedAt == null)
      .sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : 0));
  }

  /**
   * Build a draft run for a period: one payslip per payroll-eligible employee.
   *
   * Absence is read from recorded attendance, NOT assumed. An employee with no
   * attendance record for the period is paid in full, because this module records
   * facts and does not invent them — if the company wants unpaid absence, someone
   * records the absences first. That is the difference between a deduction the
   * user chose and one the software invented.
   */
  async createDraft(
    period: string,
    payDate: Date,
    userId: string,
    userEmail: string,
    notes?: string,
  ): Promise<PayrollRun> {
    await AuthorizationService.requirePermission(Permissions.HR_WRITE);

    if (!/^\d{4}-\d{2}$/.test(period)) {
      throw new Error('فترة الرواتب يجب أن تكون بصيغة YYYY-MM');
    }

    const existingDrafts = await this.query({
      constraints: [
        where('period', '==', period),
        where('status', '==', 'draft'),
      ],
      limitCount: 1,
    });
    assertNoExistingClaim(
      existingDrafts,
      (row) => row.deletedAt == null,
      `A draft payroll run for period ${period} already exists`,
    );
    if (payDate.getFullYear() !== Number(period.slice(0, 4))) {
      // A pay date outside the period is legal (paid in arrears next month), so
      // this is not refused — but it must not be silently accepted either, since
      // it decides which fiscal period the journal entry lands in.
      const confirm = typeof window !== 'undefined'
        ? window.confirm(
          `تاريخ الاستحقاق (${payDate.toISOString().slice(0, 10)}) خارج الفترة ${period}. `
          + 'سيُرحَّل القيد في الفترة المحاسبية المحتضنة لهذا التاريخ. هل تريد المتابعة؟',
        )
        : true;
      if (!confirm) {
        throw new Error('تاريخ الاستحقاق خارج الفترة المحاسبية. تم إلغاء العملية.');
      }
    }

    const settings = await accountingSettingsService.getSettings();
    if (!settings) {
      throw new Error('لم يتم إعداد إعدادات المحاسبة بعد.');
    }

    const employees = await employeesService.listPayrollEligible();
    if (employees.length === 0) {
      throw new Error('لا يوجد موظفون مؤهلون للرواتب في هذه الفترة.');
    }

    const runNumber = await documentNumberService.next('PR');
    const { from, to } = payrollPeriodBounds(period);
    const workingDays = workingDaysInPeriod(period);
    const employeeInsuranceRate = settings.payrollSocialInsuranceEmployeeRate ?? 0;
    const employerInsuranceRate = settings.payrollSocialInsuranceEmployerRate ?? 0;
    const absenceDeductionEnabled = settings.payrollDeductAbsence === true;
    const overtimeMultiplier = settings.payrollOvertimeMultiplier ?? 0;
    const currency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';

    // One range read for the whole period, not one per employee: a per-employee
    // query would be N reads for a page the user never sees individually.
    const attendance = await attendanceService.listForRange(from, to);
    const absentByEmployee = new Map<string, number>();
    for (const row of attendance) {
      if (row.status !== 'absent') continue;
      absentByEmployee.set(row.employeeId, (absentByEmployee.get(row.employeeId) ?? 0) + 1);
    }

    const payslips: Payslip[] = employees.map((employee) => {
      const computed = computePayslip({
        salary: employee.salary,
        currency: employee.currency?.toUpperCase() ?? currency,
        workingDays,
        daysAbsent: absentByEmployee.get(employee.id) ?? 0,
        employeeInsuranceRate,
        employerInsuranceRate,
        absenceDeductionEnabled,
        overtimeMultiplier,
        ...(employee.costCenterId ? { costCenterId: employee.costCenterId } : {}),
      });
      return {
        ...computed,
        id: `${runNumber}-${employee.code}`,
        runId: '',
        employeeId: employee.id,
        employeeCode: employee.code,
        employeeName: employee.fullName,
        // Snapshot the salary-expense account onto the payslip. The employee may
        // be re-pointed at the other salary account tomorrow; this run must keep
        // charging the account that was correct when it was drafted.
        ...(employee.payrollExpenseAccountId
          ? { payrollExpenseAccountId: employee.payrollExpenseAccountId }
          : {}),
      };
    });

    assertPayslipsFit(payslips);

    const totals = sumPayslips(payslips);
    if (totals.netTotal <= 0) {
      throw new Error('صافي الرواتب صفر — لن يتم إنشاء كشف رواتب بلا قيمة.');
    }

    const data = {
      runNumber,
      period,
      payDate,
      status: 'draft' as const,
      currency,
      payslips,
      totals,
      employeeInsuranceRate,
      employerInsuranceRate,
      absenceDeductionEnabled,
      overtimeMultiplier,
      // Required by BOTH the `PayrollRun` type and `validPayrollRunSchema()`
      // (firestore.rules:313,322). It was missing here, so every payroll run
      // creation was rejected by the database with `permission-denied` - the
      // schema check runs even for an owner, because the owner bypass lives
      // inside `hasPerm`, not inside the validators.
      //
      // It went unnoticed because the `as unknown as Record<string, unknown>`
      // cast below laundered the object literal past the compiler, which would
      // otherwise have flagged the missing required field. Pinned by
      // `payrollRunSchema.rules.test.ts`.
      isActive: true,
      ...(notes ? { notes } : {}),
    };

    return this.createWithAudit(data as unknown as Record<string, unknown>, userId, userEmail);
  }

  /** Edit a draft payslip's manual deduction / addition. Recomputes the totals. */
  async updatePayslipAdjustments(
    runId: string,
    payslipId: string,
    adjustments: { otherDeduction?: number; otherAddition?: number; notes?: string },
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.HR_WRITE);
    const run = await this.getById(runId);
    if (!run) throw new Error('كشف الرواتب غير موجود');
    if (run.status !== 'draft') {
      throw new Error('لا يمكن تعديل كشف رواتب معتمد');
    }

    const payslips = run.payslips.map((slip) => {
      if (slip.id !== payslipId) return slip;
      const employeeInsurance = slip.employeeInsurance;
      const otherDeduction = Math.max(0, adjustments.otherDeduction ?? slip.otherDeduction);
      const otherAddition = Math.max(0, adjustments.otherAddition ?? slip.otherAddition);
      const netPay = round2(
        Math.max(0, slip.grossPay - employeeInsurance - otherDeduction + otherAddition),
      );
      return {
        ...slip,
        otherDeduction,
        otherAddition,
        netPay,
        ...(adjustments.notes !== undefined ? { notes: adjustments.notes } : {}),
      };
    });

    assertPayslipsFit(payslips);
    const totals = sumPayslips(payslips);
    if (totals.netTotal <= 0) {
      throw new Error('صافي الرواتب صفر — لا يمكن اعتماد كشف رواتب بلا قيمة.');
    }

    await this.updateWithAudit(runId, { payslips, totals }, userId, userEmail);
  }

  /**
   * Approve a run and post its journal entry, atomically.
   *
   * Everything the posting depends on is resolved OUTSIDE the transaction
   * (settings, period, document number, journal lines) because the client SDK
   * supports no queries inside one. Inside, the order is: read the run, then
   * `upsertBalances` (its own read-then-write phase) as the LAST read, then the
   * writes. That satisfies Firestore's read-before-write requirement, which is
   * what the pinned SDK version enforces at runtime.
   */
  async approveRun(runId: string, _userId: string, _userEmail: string): Promise<string> {
    // `_userId`/`_userEmail` are the acting identity from the caller. They are
    // deliberately NOT used here: `runBusinessTransaction` resolves the actor
    // from the auth context itself, and `approvedBy` is stamped from `ctx.userId`
    // inside the transaction. Trusting a passed-in id instead would let a caller
    // record a different person as the approver.
    await AuthorizationService.requireAllPermissions([
      Permissions.HR_APPROVE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const run = await this.getById(runId);
    if (!run) throw new Error('كشف الرواتب غير موجود');
    if (run.status === 'approved') {
      throw new Error('كشف الرواتب معتمد مسبقاً');
    }
    if (run.payslips.length === 0) {
      throw new Error('لا يمكن اعتماد كشف رواتب بدون قسائم رواتب');
    }
    if (run.totals.netTotal <= 0) {
      throw new Error('صافي الرواتب صفر — لا يمكن الاعتماد');
    }

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error(
        'الترحيل التلقائي معطّل. فعّله من إعدادات المحاسبة أو رحّل القيد يدوياً.',
      );
    }
    if (!settings.defaultPayrollPayableAccountId) {
      throw new Error(
        'حساب الرواتب المستحقة غير مُعرَّف. '
        + 'عرّفه من إعدادات المحاسبة قبل اعتماد كشف الرواتب.',
      );
    }
    // Every payslip names the account its gross is charged to. Refuse here —
    // naming the employees — rather than letting one unassigned employee silently
    // fall back to a company-wide default: that fallback is exactly the
    // mis-booking the per-employee account exists to prevent, and it would show
    // up months later as an unexplained variance, not as a blocked approval.
    const unassigned = run.payslips.filter((slip) => !slip.payrollExpenseAccountId);
    if (unassigned.length > 0) {
      throw new Error(
        'كشف الرواتب يتضمن موظفين بدون حساب مصروف راتب محدد: '
        + `${unassigned.map((s) => s.employeeName || s.employeeCode).join('، ')}. `
        + 'حدّد حساب المصروف لكل موظف من صفحة الموظفين قبل الاعتماد.',
      );
    }
    // The employer's social-insurance share is a THIRD account, needed only when
    // a share was actually computed. Approving without it would build an entry
    // whose credits exceed its debits by that share, so refuse here — before the
    // transaction opens — rather than letting the balance validator report an
    // unexplained "entry must balance" error.
    if (run.totals.employerInsuranceTotal > 0 && !settings.defaultPayrollBenefitsExpenseAccountId) {
      throw new Error(
        'كشف الرواتب يتضمن حصة صاحب العمل من الاشتراكات لكن حساب مصروف مزايا الموظفين غير مُعرَّف. '
        + 'عرّفه من إعدادات المحاسبة قبل الاعتماد، أو أزل نسبة اشتراك صاحب العمل.',
      );
    }

    const entryDate = run.payDate;
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    const entryNumber = await documentNumberService.next('JE');

    // One debit per DISTINCT salary-expense account, not one per run.
    //
    // The split is over `netPay + employeeInsurance` per payslip — the exact
    // per-employee counterpart of the `netPayable + employeeInsurance` gross the
    // single-line version posted — so the debits still sum to the same total the
    // run always posted. Summing the splits therefore cannot change the ledger's
    // bottom line; it only says WHICH expense account carries it.
    //
    // Grouping rather than one line per employee is deliberate: a 150-employee
    // run across two accounts must produce two expense lines, not 150. Per-employee
    // detail belongs on the payslip, which already carries it.
    const grossByAccount = new Map<string, number>();
    for (const slip of run.payslips) {
      const accountId = slip.payrollExpenseAccountId!;
      const gross = round2(slip.netPay + slip.employeeInsurance);
      grossByAccount.set(accountId, round2((grossByAccount.get(accountId) ?? 0) + gross));
    }
    const expenseByAccount = [...grossByAccount.entries()]
      .filter(([, amount]) => amount > 0)
      .map(([accountId, amount]) => ({ accountId, amount }));
    // Filtering zero-amount buckets must not lose the run: if every split is zero
    // there is nothing to post, and the line builder returns null for a zero
    // gross anyway. Nothing to guard beyond what `resolveEntry` already refuses.

    // Resolve the lines BEFORE the transaction. `null` here means the event
    // could not be built (auto-post off, accounts missing, or a zero run) — all
    // of which must abort BEFORE any state changes.
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'PAYROLL_RUN',
      sourceDocumentId: runId,
      sourceModule: 'hr',
      description: `كشف رواتب ${run.runNumber} (${run.period}) - ${run.totals.employeeCount} موظف`,
      entryDate,
      data: {
        runNumber: run.runNumber,
        netPayable: run.totals.netTotal,
        employeeInsurance: run.totals.employeeInsuranceTotal,
        employerInsurance: run.totals.employerInsuranceTotal,
        expenseByAccount,
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this payroll run.',
        'autoPostDisabledOrAccountMissing',
      );
    }

    const lines: JournalLine[] = resolved.lines.map((line, index) => ({
      ...line,
      id: `line-${index + 1}`,
    }));
    const accountIds = [...new Set(lines.map((line) => line.accountId))];
    const accounts = await resolvePostingAccounts(accountIds, (id) => accountingService.getById(id), 'payroll posting');

    return runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(this.collectionName, runId);
        const snapshot = await ctx.get(ref);
        if (!snapshot.exists()) {
          throw new Error('كشف الرواتب غير موجود');
        }
        const fresh = { id: snapshot.id, ...snapshot.data() } as PayrollRun;
        if (fresh.status === 'approved') {
          throw new Error('كشف الرواتب معتمد مسبقاً');
        }

        const existingApproved = await this.query({
          constraints: [
            where('period', '==', fresh.period),
            where('status', '==', 'approved'),
          ],
          limitCount: 100,
        });
        assertNoExistingClaim(
          existingApproved,
          (row) => row.id !== runId && row.deletedAt == null,
          `A payroll run for period ${fresh.period} has already been approved`,
        );

        // Period could have been closed between the check above and this write —
        // most likely exactly at month-end, when that is what is happening.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);

        // Balance upsert owns its own read-then-write phase, so it must be the
        // LAST read and precede every write below.
        await accountBalanceService.upsertBalances(period.id, lines, accounts, ctx);

        const entryRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(entryRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          sourceModule: 'hr',
          sourceDocumentId: runId,
          sourceDocumentType: 'payroll_run',
          description: `كشف رواتب ${run.runNumber} - ${run.period}`,
          currency: resolved.currency,
          lines,
          totalDebit: round2(lines.reduce((sum, line) => sum + line.debit, 0)),
          totalCredit: round2(lines.reduce((sum, line) => sum + line.credit, 0)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          deletedAt: undefined,
        });

        ctx.update(ref, {
          status: 'approved',
          approvedAt: Timestamp.fromDate(new Date()),
          approvedBy: ctx.userId,
          postedEntryId: entryRef.id,
          entryNumber,
          // MUST be serverTimestamp(), not Timestamp.now(): the payroll_runs
          // update guard requires `updatedAt == request.time` (the server commit
          // time), which a browser clock can never equal. Writing the client
          // clock here denied EVERY payroll approval with permission-denied and
          // rolled the whole transaction back — journal entry, balances and audit
          // row included. The emulator fixtures used serverTimestamp(), which is
          // why the rules suite never saw it.
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });

        ctx.addAuditEntry(
          'PAYROLL_RUN_APPROVED',
          this.collectionName,
          runId,
          {
            before: { status: 'draft', totals: fresh.totals },
            after: {
              status: 'approved',
              totals: fresh.totals,
              entryNumber,
              netTotal: fresh.totals.netTotal,
            },
          },
        );

        return entryRef.id;
      },
      // The audit entry is written inside the transaction via ctx.addAuditEntry,
      // so `audit` is deliberately omitted here — a second, separate audit write
      // would commit independently of the payroll it describes.
    });
  }

  /** Recompute a draft from current salaries + attendance, discarding edits. */
  async recomputeDraft(runId: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.HR_WRITE);
    const run = await this.getById(runId);
    if (!run) throw new Error('كشف الرواتب غير موجود');
    if (run.status !== 'draft') throw new Error('لا يمكن إعادة حساب كشف رواتب معتمد');

    const settings = await accountingSettingsService.getSettings();
    // Falls back to the run's OWN currency, not to a hardcoded code: a recompute
    // must not silently re-denominate a draft that was raised in another currency.
    const currency = resolveConfiguredBaseCurrency(settings) ?? run.currency;
    const workingDays = workingDaysInPeriod(run.period);
    const { from, to } = payrollPeriodBounds(run.period);
    const attendance = await attendanceService.listForRange(from, to);
    const absentByEmployee = new Map<string, number>();
    for (const row of attendance) {
      if (row.status !== 'absent') continue;
      absentByEmployee.set(row.employeeId, (absentByEmployee.get(row.employeeId) ?? 0) + 1);
    }

    const employees = await employeesService.listPayrollEligible();
    const byId = new Map(employees.map((employee) => [employee.id, employee]));
    // An employee who left the payroll between draft and recompute is DROPPED,
    // not kept at a stale salary — a payslip for someone no longer employed
    // would be paid from a salary they no longer have.
    const payslips: Payslip[] = run.payslips
      .filter((slip) => byId.has(slip.employeeId))
      .map((slip) => {
        const employee = byId.get(slip.employeeId)!;
        const computed = computePayslip({
          salary: employee.salary,
          currency: employee.currency?.toUpperCase() ?? currency,
          workingDays,
          daysAbsent: absentByEmployee.get(employee.id) ?? 0,
          employeeInsuranceRate: run.employeeInsuranceRate,
          employerInsuranceRate: run.employerInsuranceRate,
          absenceDeductionEnabled: run.absenceDeductionEnabled,
          overtimeMultiplier: run.overtimeMultiplier,
          ...(employee.costCenterId ? { costCenterId: employee.costCenterId } : {}),
        });
        return {
          ...computed,
          id: slip.id,
          runId: slip.runId,
          employeeId: slip.employeeId,
          employeeCode: employee.code,
          employeeName: employee.fullName,
        };
      });

    assertPayslipsFit(payslips);
    const totals = sumPayslips(payslips);
    if (totals.netTotal <= 0) {
      throw new Error('صافي الرواتب صفر — لا يمكن إعادة الحساب');
    }

    await this.updateWithAudit(runId, { payslips, totals }, userId, userEmail);
  }
}

export const payrollService = PayrollService.getInstance();

/** Re-exported so the page can show the gross without importing the type module. */
export { payrollPeriodKey, monthlyGross, isEmployeePayrollEligible };
export type { Employee };
