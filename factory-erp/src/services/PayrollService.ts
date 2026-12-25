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
import { journalService } from './JournalService';
import { AccountingPostingError } from '../types/errors';
import { resolveConfiguredBaseCurrency } from '../lib/currency';
import { toMillis, tryToMillis } from './dateCompatibility';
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
  type PayrollPaymentMethod,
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
   *  constraint documented in `EmployeesService.listActive`. The direction MUST
   *  be `desc` with the limit: ascending + limit 100 returned the OLDEST runs and
   *  silently dropped the newest ones. */
  async listRuns(): Promise<PayrollRun[]> {
    const rows = await this.query({
      constraints: [],
      orderByField: 'period',
      orderDirection: 'desc',
      limitCount: 100,
    });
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

    // Validates the YYYY-MM shape AND the month range (01-12): a bare regex let
    // `2026-13` through, and `new Date(2026, 13, 0)` silently became January 2027
    // while the run kept the bogus period key.
    const { from, to } = payrollPeriodBounds(period);

    // ONE equality plus a browser filter. `period == … AND status == …` needs
    // a `payroll_runs(period, status)` composite that is neither declared in
    // `firestore.indexes.json` nor deployed, and a missing index fails the whole
    // read (FAILED_PRECONDITION) -- so creating a draft run would have failed in
    // production. A period has only a handful of runs, so the scan is bounded
    // by the domain (one run per period, plus at most a draft).
    const runsForPeriod = await this.query({
      constraints: [where('period', '==', period)],
    });
    assertNoExistingClaim(
      runsForPeriod,
      (row) => row.deletedAt == null && row.status === 'draft',
      `A draft payroll run for period ${period} already exists`,
    );
    // A period with an approved run cannot produce another approved one, so a
    // second draft would only ever be a dead end. Refuse it here with a clear
    // message instead of at approval time.
    assertNoExistingClaim(
      runsForPeriod,
      (row) => row.deletedAt == null && row.status === 'approved',
      `Payroll for period ${period} has already been approved`,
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

    const workingDays = workingDaysInPeriod(period);
    const employeeInsuranceRate = settings.payrollSocialInsuranceEmployeeRate ?? 0;
    const employerInsuranceRate = settings.payrollSocialInsuranceEmployerRate ?? 0;
    const absenceDeductionEnabled = settings.payrollDeductAbsence === true;
    const overtimeMultiplier = settings.payrollOvertimeMultiplier ?? 0;
    const currency = resolveConfiguredBaseCurrency(settings) ?? '';

    // One read for the whole period, not one per employee: a per-employee query
    // would be N reads for a page the user never sees individually. It is also
    // the only source of the overtime hours the payslip formula consumes.
    const { absentByEmployee, overtimeByEmployee } = await this.summariseAttendance(from, to);
    this.assertEmployeesUseLedgerCurrency(employees, currency);

    // The run number is allocated AFTER the calculation is known to be
    // postable. It used to be taken first, so a zero-net or oversized run
    // consumed a `PR` number that no document ever carried.
    const provisional: Payslip[] = employees.map((employee) => {
      const computed = computePayslip({
        salary: employee.salary,
        currency,
        workingDays,
        daysAbsent: absentByEmployee.get(employee.id) ?? 0,
        overtimeHours: overtimeByEmployee.get(employee.id) ?? 0,
        employeeInsuranceRate,
        employerInsuranceRate,
        absenceDeductionEnabled,
        overtimeMultiplier,
        ...(employee.costCenterId ? { costCenterId: employee.costCenterId } : {}),
      });
      return {
        ...computed,
        // Assigned below, once the run number exists.
        id: '',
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

    const provisionalTotals = sumPayslips(provisional);
    if (provisionalTotals.netTotal <= 0) {
      throw new Error('صافي الرواتب صفر — لن يتم إنشاء كشف رواتب بلا قيمة.');
    }

    const runNumber = await documentNumberService.next('PR');
    const payslips: Payslip[] = provisional.map((slip) => ({
      ...slip,
      id: `${runNumber}-${slip.employeeCode}`,
    }));

    assertPayslipsFit(payslips);

    const totals = sumPayslips(payslips);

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
    if (!run.payslips.some((slip) => slip.id === payslipId)) {
      throw new Error('قسيمة الراتب غير موجودة في هذا الكشف');
    }
    for (const [label, value] of [
      ['خصم آخر', adjustments.otherDeduction],
      ['بدل آخر', adjustments.otherAddition],
    ] as const) {
      // `Math.max(0, NaN)` is still NaN, so a NaN would flow into netPay, the
      // totals and the journal. Refuse it at the boundary instead.
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
        throw new Error(`${label} يجب أن يكون رقماً صالحاً`);
      }
    }

    const payslips = run.payslips.map((slip) => {
      if (slip.id !== payslipId) return slip;
      const employeeInsurance = slip.employeeInsurance;
      // A legacy payslip may predate these fields; `Math.max(0, undefined)` is
      // NaN, which would flow into netPay, the totals and then the journal.
      const previousDeduction = Number.isFinite(slip.otherDeduction) ? slip.otherDeduction : 0;
      const previousAddition = Number.isFinite(slip.otherAddition) ? slip.otherAddition : 0;
      const otherDeduction = Math.max(0, adjustments.otherDeduction ?? previousDeduction);
      const otherAddition = Math.max(0, adjustments.otherAddition ?? previousAddition);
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

    // The ledger is single-currency. A payslip that declares another currency
    // would be summed into the totals as if it were base currency, so the journal
    // would state a number that is not the money owed. Refuse, naming the run.
    const ledgerCurrency = (resolveConfiguredBaseCurrency(settings) ?? '').trim().toUpperCase();
    if (!ledgerCurrency) {
      throw new Error(
        'عملة الدفتر الأساسية غير محددة. اضبط العملة من إعدادات المحاسبة قبل اعتماد كشف الرواتب.',
      );
    }
    const foreignCurrencySlips = run.payslips.filter((slip) => {
      const declared = typeof slip.currency === 'string' ? slip.currency.trim().toUpperCase() : '';
      // A legacy payslip with no currency is assumed to be in the ledger currency
      // (that is what the journal posts), while a DECLARED different one is refused.
      return declared !== '' && declared !== ledgerCurrency;
    });
    if (foreignCurrencySlips.length > 0) {
      throw new Error(
        `كشف الرواتب يتضمن قسائم بعملة غير عملة الدفتر (${ledgerCurrency}): `
        + `${foreignCurrencySlips.map((s) => s.employeeName || s.employeeCode).join('، ')}. `
        + 'الدفتر بعملة واحدة — لا يمكن ترحيل كشف بعملات مختلطة.',
      );
    }

    // Legacy duplicate check. Runs approved before `payroll_period_claims`
    // existed have no claim document, so the claim read inside the transaction
    // cannot see them. This read is non-transactional (the client SDK cannot
    // query inside a transaction); the claim below closes the race between two
    // NEW approvals, and this catches the history that predates it.
    //
    // ONE equality + browser filter, like `createDraft`: the `(period, status)`
    // composite is not deployed.
    const runsForPeriod = await this.query({
      constraints: [where('period', '==', run.period)],
    });
    assertNoExistingClaim(
      runsForPeriod,
      (row) => row.id !== runId && row.deletedAt == null && row.status === 'approved',
      `A payroll run for period ${run.period} has already been approved`,
    );

    // `payDate` is a Firestore Timestamp at runtime despite its `Date` type, and
    // `Timestamp.fromDate` calls `getTime()` on it. Normalising through the
    // shared codec is what keeps a real stored run from crashing at the journal
    // write (the unit fixtures used `Date`, which hid this).
    const entryDate = new Date(toMillis(run.payDate, 'تاريخ الاستحقاق'));
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    const entryNumber = await documentNumberService.next('JE');

    // One debit per DISTINCT (salary-expense account, cost centre), not one per
    // run and not one per employee.
    //
    // The split is over `netPay + employeeInsurance` per payslip — the exact
    // per-employee counterpart of the `netPayable + employeeInsurance` gross the
    // single-line version posted — so the debits still sum to the same total the
    // run always posted. Summing the splits therefore cannot change the ledger's
    // bottom line; it only says WHICH expense account (and which cost centre)
    // carries it.
    //
    // The cost centre is part of the key because `AccountingEventHandler` stamps
    // dimensions per line: merging two centres into one bucket would attribute
    // the whole payroll of a department to whichever centre happened to be first.
    //
    // Grouping rather than one line per employee is deliberate: a 150-employee
    // run across two accounts must produce two expense lines, not 150. Per-employee
    // detail belongs on the payslip, which already carries it.
    const grossByAccount = new Map<string, { accountId: string; costCenterId?: string; amount: number }>();
    for (const slip of run.payslips) {
      const accountId = slip.payrollExpenseAccountId!;
      const costCenterId = slip.costCenterId;
      const key = `${accountId}\u0000${costCenterId ?? ''}`;
      const gross = round2(slip.netPay + slip.employeeInsurance);
      const bucket = grossByAccount.get(key);
      if (bucket) {
        bucket.amount = round2(bucket.amount + gross);
      } else {
        grossByAccount.set(key, {
          accountId,
          ...(costCenterId ? { costCenterId } : {}),
          amount: gross,
        });
      }
    }
    const expenseByAccount = [...grossByAccount.values()]
      .filter((bucket) => bucket.amount > 0)
      .map((bucket) => ({ ...bucket }));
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
    // The exact liability this entry books. Settlement pays THIS, not a
    // re-derived sum, so a later change to the totals cannot make the
    // disbursement disagree with the posted credit.
    const payableAmount = round2(
      lines
        .filter((line) => line.accountId === settings.defaultPayrollPayableAccountId)
        .reduce((sum, line) => sum + line.credit, 0),
    );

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

        // The journal lines were built from the pre-transaction snapshot. If a
        // concurrent writer (payslip adjustment, recompute, pay-date edit)
        // changed the run in between, approving now would post an entry whose
        // money disagrees with the payslips it claims to settle. Refuse instead
        // of silently approving the stale calculation.
        this.assertRunSnapshotUnchanged(run, fresh);

        // The period claim is the transactional half of "one approved run per
        // period". The legacy query ran OUTSIDE the transaction above, so it
        // cannot see two new approvals racing each other; this read/write pair
        // can, because both transactions touch the SAME claim document and
        // Firestore serialises them.
        const claimRef = ctx.docRef(COLLECTIONS.PAYROLL_PERIOD_CLAIMS, fresh.period);
        const claimSnap = await ctx.get(claimRef);
        const claim = claimSnap.exists() ? (claimSnap.data() as { runId?: string } | undefined) : undefined;
        if (claim?.runId && claim.runId !== runId) {
          throw new Error(`تم اعتماد كشف رواتب آخر للفترة ${fresh.period} مسبقاً`);
        }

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
          payableAmount,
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

        // Claim the period for this run. Written in the SAME commit as the
        // approval, so there is no window where two runs are approved and the
        // claim says otherwise. `set` on first approval, `update` afterwards so
        // the original createdAt is not overwritten by the context's stamping.
        if (claimSnap.exists()) {
          ctx.update(claimRef, { runId, runNumber: fresh.runNumber, approvedBy: ctx.userId });
        } else {
          ctx.set(claimRef, { period: fresh.period, runId, runNumber: fresh.runNumber, approvedBy: ctx.userId });
        }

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

  /**
   * Settle the payroll payable: Dr payroll payable / Cr cash or bank.
   *
   * Approval only records the liability. Without this the payable account grows
   * forever and the paid side of payroll exists only as a manual journal. Like
   * approval it is ONE transaction: journal + balances + the run's payment
   * fields + audit commit together, and the payroll entry is re-read inside it
   * so an entry reversed a moment earlier cannot be paid.
   *
   * `_userId`/`_userEmail` are unused for the same reason as `approveRun`: the
   * actor is resolved from the auth context, never from the caller.
   */
  async settleRun(
    runId: string,
    paymentMethod: PayrollPaymentMethod,
    paymentDate: Date,
    _userId: string,
    _userEmail: string,
  ): Promise<string> {
    await AuthorizationService.requireAllPermissions([
      Permissions.HR_APPROVE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);
    if (!(paymentDate instanceof Date) || Number.isNaN(paymentDate.getTime())) {
      throw new Error('تاريخ الصرف غير صالح');
    }
    if (paymentMethod !== 'cash' && paymentMethod !== 'bank') {
      throw new Error('طريقة الصرف غير صالحة');
    }

    const run = await this.getById(runId);
    if (!run) throw new Error('كشف الرواتب غير موجود');
    if (run.status !== 'approved') throw new Error('لا يمكن صرف رواتب كشف غير معتمد');
    if (run.paymentEntryId) throw new Error('تم صرف رواتب هذا الكشف مسبقاً');
    if (!run.postedEntryId) throw new Error('الكشف لا يحتوي على قيد رواتب مرحّل — لا يمكن صرفه');

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.defaultPayrollPayableAccountId) {
      throw new Error('حساب الرواتب المستحقة غير مُعرَّف. عرّفه من إعدادات المحاسبة قبل الصرف.');
    }
    const payableId = settings.defaultPayrollPayableAccountId;
    const paymentAccountId = paymentMethod === 'cash'
      ? settings.defaultCashAccountId
      : settings.defaultBankAccountId;
    if (!paymentAccountId) {
      throw new Error(
        paymentMethod === 'cash'
          ? 'حساب النقدية غير مُعرَّف في إعدادات المحاسبة.'
          : 'حساب البنك غير مُعرَّف في إعدادات المحاسبة.',
      );
    }
    const ledgerCurrency = (resolveConfiguredBaseCurrency(settings) ?? '').trim().toUpperCase();
    if (!ledgerCurrency) {
      throw new Error('عملة الدفتر الأساسية غير محددة. اضبط العملة من إعدادات المحاسبة.');
    }
    // Pay exactly what approval booked. The fallback is for runs approved before
    // `payableAmount` was stored; it is the same gross the old entry credited.
    const amount = round2(
      run.payableAmount
      ?? ((run.totals?.netTotal ?? 0)
        + (run.totals?.employeeInsuranceTotal ?? 0)
        + (run.totals?.employerInsuranceTotal ?? 0)),
    );
    if (amount <= 0) throw new Error('مبلغ الرواتب المستحقة صفر — لا يمكن الصرف');

    const originalEntry = await journalService.getById(run.postedEntryId);
    if (!originalEntry) throw new Error('قيد الرواتب المرحّل غير موجود');
    if (originalEntry.status === 'reversed') {
      throw new Error('قيد الرواتب معكوس محاسبياً — لا يمكن صرف كشف معكوس');
    }

    const period = await fiscalPeriodService.requireOpenPeriod(paymentDate);
    const entryNumber = await documentNumberService.next('JE');
    const accounts = await resolvePostingAccounts(
      [payableId, paymentAccountId],
      (id) => accountingService.getById(id),
      'payroll settlement',
    );
    const byId = new Map(accounts.map((account) => [account.id, account]));
    const payable = byId.get(payableId)!;
    const paymentAccount = byId.get(paymentAccountId)!;
    if (paymentAccount.accountType !== 'asset') {
      throw new Error('حساب الصرف يجب أن يكون حساب أصل (نقدية أو بنك).');
    }
    const methodLabel = paymentMethod === 'cash' ? 'نقداً' : 'بنكياً';
    const lines: JournalLine[] = [
      {
        id: 'line-1',
        accountId: payableId,
        accountCode: payable.code,
        accountName: payable.name,
        debit: amount,
        credit: 0,
        description: `صرف رواتب ${run.runNumber} - ${run.period}`,
      },
      {
        id: 'line-2',
        accountId: paymentAccountId,
        accountCode: paymentAccount.code,
        accountName: paymentAccount.name,
        debit: 0,
        credit: amount,
        description: `صرف رواتب ${run.runNumber} ${methodLabel}`,
      },
    ];

    return runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(this.collectionName, runId);
        const snapshot = await ctx.get(ref);
        if (!snapshot.exists()) {
          throw new Error('كشف الرواتب غير موجود');
        }
        const fresh = { id: snapshot.id, ...snapshot.data() } as PayrollRun;
        if (fresh.status !== 'approved') throw new Error('لا يمكن صرف رواتب كشف غير معتمد');
        if (fresh.paymentEntryId) throw new Error('تم صرف رواتب هذا الكشف مسبقاً');

        // The payroll entry must still be live: a reversal restores the
        // liability, so paying it here would create a debit balance.
        const payrollEntryRef = ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES, fresh.postedEntryId!);
        const payrollEntrySnap = await ctx.get(payrollEntryRef);
        if (!payrollEntrySnap.exists() || payrollEntrySnap.data()?.status === 'reversed') {
          throw new Error('قيد الرواتب معكوس محاسبياً أو غير موجود — لا يمكن صرف الكشف');
        }

        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, paymentDate);

        // Balance upsert owns its own read-then-write phase, so it must be the
        // LAST read and precede every write below.
        await accountBalanceService.upsertBalances(period.id, lines, accounts, ctx);

        const entryRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(entryRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(paymentDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          sourceModule: 'hr',
          sourceDocumentId: runId,
          sourceDocumentType: 'payroll_payment',
          description: `صرف رواتب ${run.runNumber} - ${run.period}`,
          currency: ledgerCurrency,
          lines,
          totalDebit: round2(lines.reduce((sum, line) => sum + line.debit, 0)),
          totalCredit: round2(lines.reduce((sum, line) => sum + line.credit, 0)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          deletedAt: undefined,
        });

        ctx.update(ref, {
          paidAt: Timestamp.fromDate(paymentDate),
          paidBy: ctx.userId,
          paymentMethod,
          paymentAccountId,
          paymentEntryId: entryRef.id,
          paymentEntryNumber: entryNumber,
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });

        ctx.addAuditEntry('PAYROLL_RUN_PAID', this.collectionName, runId, {
          before: { paymentEntryId: null },
          after: {
            paymentEntryNumber: entryNumber,
            amount,
            paymentAccountId,
            paymentMethod,
          },
        });

        return entryRef.id;
      },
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
    const { absentByEmployee, overtimeByEmployee } = await this.summariseAttendance(from, to);

    const employees = await employeesService.listPayrollEligible();
    this.assertEmployeesUseLedgerCurrency(employees, currency);

    // Rebuild from the CURRENT eligible roster, not from the old payslip list:
    //  - an employee who left is dropped (a payslip for someone no longer
    //    employed would be paid from a salary they no longer have);
    //  - an employee hired since the draft is ADDED. Filtering the old list only
    //    meant a mid-month hire could never be paid for that period: a second
    //    draft is refused and there is no add-payslip action.
    // Manual deduction/addition edits are still discarded (documented), but the
    // salary-expense snapshot is NOT: recompute used to drop it, which left the
    // run permanently unapprovable because approval requires it on every payslip.
    const previousById = new Map(run.payslips.map((slip) => [slip.employeeId, slip]));
    const payslips: Payslip[] = employees.map((employee) => {
      const previous = previousById.get(employee.id);
      const computed = computePayslip({
        salary: employee.salary,
        currency,
        workingDays,
        daysAbsent: absentByEmployee.get(employee.id) ?? 0,
        overtimeHours: overtimeByEmployee.get(employee.id) ?? 0,
        employeeInsuranceRate: run.employeeInsuranceRate,
        employerInsuranceRate: run.employerInsuranceRate,
        absenceDeductionEnabled: run.absenceDeductionEnabled,
        overtimeMultiplier: run.overtimeMultiplier,
        ...(employee.costCenterId ? { costCenterId: employee.costCenterId } : {}),
      });
      const payrollExpenseAccountId =
        employee.payrollExpenseAccountId ?? previous?.payrollExpenseAccountId;
      return {
        ...computed,
        id: previous?.id ?? `${run.runNumber}-${employee.code}`,
        employeeId: employee.id,
        employeeCode: employee.code,
        employeeName: employee.fullName,
        ...(payrollExpenseAccountId ? { payrollExpenseAccountId } : {}),
      };
    });

    assertPayslipsFit(payslips);
    const totals = sumPayslips(payslips);
    if (totals.netTotal <= 0) {
      throw new Error('صافي الرواتب صفر — لا يمكن إعادة الحساب');
    }

    await this.updateWithAudit(runId, { payslips, totals }, userId, userEmail);
  }

  /**
   * Delete a DRAFT payroll run.
   *
   * An approved run has no delete path at all: its journal entry is posted and
   * its balances updated, so removing the document would orphan a ledger entry
   * (and the period claim behind it). This is a hard delete of a draft, and the
   * status is re-read INSIDE the transaction so a concurrent approval cannot
   * slip between the check and the delete: the document and its audit entry are
   * deleted atomically, or neither is.
   */
  async deleteDraftRun(runId: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.HR_WRITE);
    const run = await this.getById(runId);
    if (!run) throw new Error('كشف الرواتب غير موجود');
    if (run.status !== 'draft') throw new Error('لا يمكن حذف كشف رواتب معتمد');

    const ref = this.getDocRef(runId);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const snapshot = await ctx.get(ref);
        if (!snapshot.exists()) throw new Error('كشف الرواتب غير موجود');
        const fresh = snapshot.data() as PayrollRun;
        if (fresh.status !== 'draft') throw new Error('لا يمكن حذف كشف رواتب معتمد');
        ctx.delete(ref);
        return fresh.runNumber;
      },
      audit: {
        action: 'PAYROLL_RUN_DELETED',
        resource: COLLECTIONS.PAYROLL_RUNS,
        resourceId: runId,
        metadata: (runNumber) => ({
          runNumber,
          period: run.period,
          netTotal: run.totals?.netTotal ?? 0,
          currency: run.currency,
        }),
        userId,
        userEmail,
      },
    });
  }

  /**
   * The run must still be exactly what the journal was built from.
   *
   * Compares the fields that reach the ledger (pay date, currency, totals, and
   * each payslip's posting amounts/account/cost centre) rather than the whole
   * document: `updatedAt`/`updatedBy` legitimately differ, and every other field
   * is either written by this approval or irrelevant to the entry.
   */
  private assertRunSnapshotUnchanged(expected: PayrollRun, fresh: PayrollRun): void {
    const fingerprint = (slip: Payslip): string => JSON.stringify([
      slip.id,
      slip.employeeId,
      round2(slip.netPay ?? 0),
      round2(slip.employeeInsurance ?? 0),
      round2(slip.employerInsurance ?? 0),
      slip.payrollExpenseAccountId ?? '',
      slip.costCenterId ?? '',
      (slip.currency ?? '').toUpperCase(),
    ]);
    const expectedSlips = new Map(expected.payslips.map((slip) => [slip.id, fingerprint(slip)]));
    const samePayslips = fresh.payslips.length === expected.payslips.length
      && fresh.payslips.every((slip) => expectedSlips.get(slip.id) === fingerprint(slip));
    const sameTotals = expected.totals?.employeeCount === fresh.totals?.employeeCount
      && expected.totals?.grossTotal === fresh.totals?.grossTotal
      && expected.totals?.employeeInsuranceTotal === fresh.totals?.employeeInsuranceTotal
      && expected.totals?.employerInsuranceTotal === fresh.totals?.employerInsuranceTotal
      && expected.totals?.deductionTotal === fresh.totals?.deductionTotal
      && expected.totals?.netTotal === fresh.totals?.netTotal;
    const samePayDate = tryToMillis(expected.payDate) !== null
      && tryToMillis(expected.payDate) === tryToMillis(fresh.payDate);
    const sameCurrency =
      (expected.currency ?? '').toUpperCase() === (fresh.currency ?? '').toUpperCase();

    if (!samePayslips || !sameTotals || !samePayDate || !sameCurrency) {
      throw new Error(
        'تم تعديل كشف الرواتب أثناء الاعتماد. راجع أحدث نسخة من الكشف ثم أعد المحاولة.',
      );
    }
  }

  /**
   * Absence days and overtime hours for one payroll period, from the recorded
   * attendance sheet.
   *
   * Absence is read, never assumed: an employee with no record is paid in full.
   * Overtime is only counted for days that were not marked absent — an absent
   * day with overtime hours is contradictory data, and paying it would hide the
   * contradiction instead of surfacing it.
   */
  private async summariseAttendance(
    from: Date,
    to: Date,
  ): Promise<{ absentByEmployee: Map<string, number>; overtimeByEmployee: Map<string, number> }> {
    const attendance = await attendanceService.listForRange(from, to);
    const absentByEmployee = new Map<string, number>();
    const overtimeByEmployee = new Map<string, number>();
    for (const row of attendance) {
      if (row.status === 'absent') {
        absentByEmployee.set(row.employeeId, (absentByEmployee.get(row.employeeId) ?? 0) + 1);
        continue;
      }
      const hours = row.overtimeHours;
      if (typeof hours === 'number' && Number.isFinite(hours) && hours > 0) {
        overtimeByEmployee.set(row.employeeId, (overtimeByEmployee.get(row.employeeId) ?? 0) + hours);
      }
    }
    return { absentByEmployee, overtimeByEmployee };
  }

  /**
   * The ledger is single-currency, so a payslip in another currency cannot be
   * posted: its amount would be summed as if it were base currency. Refuse the
   * run, naming the employees, rather than silently misstating the journal.
   */
  private assertEmployeesUseLedgerCurrency(
    employees: Array<Pick<Employee, 'id' | 'fullName' | 'code' | 'currency'>>,
    ledgerCurrency: string,
  ): void {
    const base = (ledgerCurrency ?? '').trim().toUpperCase();
    if (!base) {
      throw new Error(
        'عملة الدفتر الأساسية غير محددة. اضبط العملة من إعدادات المحاسبة قبل إنشاء كشف الرواتب.',
      );
    }
    const offenders = employees.filter((employee) => {
      const declared = (employee.currency ?? '').trim().toUpperCase();
      return declared !== '' && declared !== base;
    });
    if (offenders.length > 0) {
      throw new Error(
        `عملة راتب بعض الموظفين لا تطابق عملة الدفتر (${base}): `
        + `${offenders.map((e) => e.fullName || e.code || e.id).join('، ')}. `
        + 'الدفتر بعملة واحدة — عدّل عملة هؤلاء الموظفين أو سعر الصرف قبل إنشاء الكشف.',
      );
    }
  }
}

export const payrollService = PayrollService.getInstance();

/** Re-exported so the page can show the gross without importing the type module. */
export { payrollPeriodKey, monthlyGross, isEmployeePayrollEligible };
export type { Employee };
