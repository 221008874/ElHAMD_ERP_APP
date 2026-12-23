import { where, type QueryConstraint } from 'firebase/firestore';
import { CodedMasterDataService, requireActiveReference } from './MasterDataService';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import {
  isEmployeePayrollEligible,
  monthlyGross,
  type Employee,
  type EmployeeSalary,
  type EmployeeStatus,
} from '../types/firebase/employees';
import { AuthorizationService } from './AuthorizationService';
import type { TransactionContext } from './TransactionContext';
import { tryToMillis, type DateLike } from './dateCompatibility';

function assertSalaryIsSane(salary: unknown): asserts salary is EmployeeSalary {
  if (!salary || typeof salary !== 'object') {
    throw new Error('راتب الموظف مطلوب');
  }
  const record = salary as Record<string, unknown>;
  const basic = record.basic;
  if (typeof basic !== 'number' || !Number.isFinite(basic) || basic < 0) {
    throw new Error('الراتب الأساسي مطلوب ويجب ألا يكون سالباً');
  }
  for (const key of ['housingAllowance', 'transportAllowance', 'otherAllowances'] as const) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error('بدلات الراتب يجب أن تكون أرقاماً غير سالبة');
    }
  }
}

/**
 * The salary-expense account must be a REAL, postable expense account.
 *
 * `requireActiveReference` is deliberately not enough here. It answers "does
 * this id resolve to a live document", which is the right question for a cost
 * centre but the wrong one for an accounting destination: a group account
 * (`isGroup`), a non-posting account (`allowPosting: false`), a deleted one, or
 * a `liability` / `revenue` account would all pass it and then produce a journal
 * entry debiting the wrong side of the ledger — the exact failure the payroll
 * mapping exists to prevent.
 *
 * The check runs on the SAME transaction context as the employee write, so an
 * account deactivated a moment earlier cannot be referenced by a payroll subject
 * that commits after it. Read through `ctx` rather than `accountingService` to
 * avoid a service import cycle and to keep the validation inside the atomic
 * unit (see the identical note on `findAccountUsages`).
 */
async function requirePayrollExpenseAccount(
  ctx: TransactionContext,
  value: unknown,
): Promise<void> {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) {
    throw new Error('حساب مصروف راتب الموظف مطلوب — اختر حساب المصروف الذي يُحمَّل عليه راتب هذا الموظف.');
  }
  const snapshot = await ctx.get(ctx.docRef(COLLECTIONS.ACCOUNTS, id));
  const data = (snapshot.data() ?? {}) as Record<string, unknown>;
  if (!snapshot.exists() || data.deletedAt != null || data.isActive === false) {
    throw new Error(`حساب مصروف الراتب غير موجود أو غير نشط: ${id}`);
  }
  if (data.isGroup === true) {
    throw new Error('لا يمكن اختيار حساب تجميعي كحساب مصروف راتب — اختر حساباً فرعياً.');
  }
  if (data.allowPosting === false) {
    throw new Error('الحساب المختار غير مسموح بالترحيل عليه — اختر حساباً قابلاً للترحيل.');
  }
  if (data.accountType !== 'expense') {
    throw new Error(
      'حساب مصروف الراتب يجب أن يكون من نوع مصروف — الخيارات المتاحة تعرض حسابات المصروف فقط.',
    );
  }
}

export class EmployeesService extends CodedMasterDataService<Employee> {
  private static instance: EmployeesService;

  protected readonly entityLabel = 'Employee';
  protected readonly codeLabel = 'Employee';
  protected readonly writePermission = Permissions.HR_WRITE;

  private constructor() {
    super(COLLECTIONS.EMPLOYEES);
  }

  static getInstance(): EmployeesService {
    if (!EmployeesService.instance) {
      EmployeesService.instance = new EmployeesService();
    }
    return EmployeesService.instance;
  }

  /**
   * The login account is the one thing an employee document cannot exist
   * without, so it is validated inside the same transaction that writes the
   * employee — `requireActiveReference` reads `users/{userId}` through `ctx`, so
   * a deleted or deactivated account is refused atomically rather than being
   * discovered after the payroll subject already exists.
   *
   * `costCenterId` is validated the same way when present, because it is a real
   * reference into `cost_centers` and an unvalidated id would silently drop the
   * employee out of per-department payroll cost.
   *
   * `payrollExpenseAccountId` is REQUIRED and checked more strictly than a
   * plain reference: it names the account this employee's gross pay is charged
   * to when a payroll run is approved, so it has to be a live, postable leaf
   * expense account. Validating it here — inside the same transaction that
   * writes the employee — means an employee can never be created pointing at an
   * account that could not receive the posting, and the failure lands on the
   * form that caused it instead of on a payroll approval weeks later.
   */
  protected override async validateCreateData(
    data: Record<string, unknown>,
    ctx: TransactionContext,
  ): Promise<void> {
    await requireActiveReference(ctx, COLLECTIONS.USERS, data.userId, 'User');
    assertSalaryIsSane(data.salary);
    await requirePayrollExpenseAccount(ctx, data.payrollExpenseAccountId);
    if (data.costCenterId) {
      await requireActiveReference(ctx, COLLECTIONS.COST_CENTERS, data.costCenterId, 'Cost center');
    }
    assertDateWindow(data.hireDate, data.endDate);
  }

  protected override async validateUpdateData(
    _id: string,
    _before: Employee,
    after: Employee,
    incoming: Record<string, unknown>,
    ctx: TransactionContext,
  ): Promise<void> {
    if (Object.prototype.hasOwnProperty.call(incoming, 'userId')) {
      throw new Error('لا يمكن تغيير حساب الدخول المرتبط بالموظف');
    }
    if (Object.prototype.hasOwnProperty.call(incoming, 'costCenterId') && incoming.costCenterId) {
      await requireActiveReference(ctx, COLLECTIONS.COST_CENTERS, incoming.costCenterId, 'Cost center');
    }
    // Editable after creation — this is how staff already on the roster get
    // re-pointed between the manufacturing and operational salary accounts. It is
    // validated whenever it is supplied, and also when the stored value is
    // missing, so an edit to an un-migrated employee cannot slip through with
    // the account still unset (which would then block payroll approval).
    if (
      Object.prototype.hasOwnProperty.call(incoming, 'payrollExpenseAccountId')
        ? incoming.payrollExpenseAccountId
        : after.payrollExpenseAccountId
    ) {
      await requirePayrollExpenseAccount(
        ctx,
        Object.prototype.hasOwnProperty.call(incoming, 'payrollExpenseAccountId')
          ? incoming.payrollExpenseAccountId
          : after.payrollExpenseAccountId,
      );
    }
    if (Object.prototype.hasOwnProperty.call(incoming, 'salary')) {
      assertSalaryIsSane(incoming.salary);
    }
    assertDateWindow(after.hireDate, after.endDate);
    // A termination always needs an end date, otherwise the employee has no
    // defined last day and payroll-period boundaries become guesswork.
    if (after.status === 'terminated' && !after.endDate) {
      throw new Error('تاريخ انتهاء الخدمة مطلوب عند إنهاء علاقة العمل');
    }
  }

  /** Employees a payroll run may include: not soft-deleted, `isActive`, and payroll-eligible status. */
  async listPayrollEligible(): Promise<Employee[]> {
    // Capped rather than unbounded: this feeds the attendance sheet, and an
    // uncapped `where(deletedAt == null)` read on a collection this size is the
    // pattern `readBudget.guard` (M10/H5) exists to prevent. 500 is well above a
    // factory headcount; a bigger workforce needs paged reads.
    const rows = await this.query({ constraints: [where('deletedAt', '==', null)], limitCount: 500 });
    return rows.filter((row) => row.isActive !== false && isEmployeePayrollEligible(row.status));
  }

  async listByStatus(status: EmployeeStatus): Promise<Employee[]> {
    const rows = await this.query({ constraints: [where('status', '==', status)] });
    return rows.filter((row) => row.deletedAt == null);
  }

  /**
   * Single-field read on `fullName`, NOT the inherited `(deletedAt, …)` shape.
   *
   * Two reasons, both about not depending on an index that is not deployed:
   *
   * 1. The base `listActive` orders by `name`, which an employee document does
   *    not have (its display name is `fullName`) — that read returns nothing.
   * 2. Pairing `where(deletedAt,'==',null)` with `orderBy(fullName)` needs a
   *    `(deletedAt, fullName)` composite. Declaring it in
   *    `firestore.indexes.json` is not enough: the read fails closed until
   *    `firebase deploy --only firestore:indexes` actually runs, and
   *    `indexGuard.deployed.test.ts` refuses a declared-but-undeployed index.
   *    A single-field orderBy/range on `fullName` is served by Firestore's
   *    automatic index, so the page works with no deploy step at all — the same
   *    trade-off `cost_centers` already makes (see `referencePicker`).
   *
   * The cost is that a soft-deleted row can occupy a page slot; the browser-side
   * filter below is the same `isActive`/`deletedAt` trade-off the picker already
   * documents.
   */
  override async listActive(options?: {
    pageSize?: number;
    cursor?: unknown;
    search?: string;
    searchField?: string;
    orderByField?: string;
    includeInactive?: boolean;
  }) {
    const term = (options?.search ?? '').trim();
    const constraints: QueryConstraint[] = [];
    if (term) {
      constraints.push(where('fullName', '>=', term), where('fullName', '<=', `${term}\uf8ff`));
    }
    const page = await this.queryPaginated({
      constraints,
      orderByField: options?.orderByField ?? 'fullName',
      limitCount: options?.pageSize ?? 20,
      cursor: options?.cursor,
    });
    const alive = page.data.filter((row) => row.deletedAt == null);
    if (options?.includeInactive) return { ...page, data: alive };
    return { ...page, data: alive.filter((row) => row.isActive !== false) };
  }

  /**
   * An employee is terminated, not deleted.
   *
   * Soft delete is refused while the employee is still employed, because their
   * payroll history stays attached to the record; the correct terminal state is
   * `status: 'terminated'` plus an end date, which keeps the payslip trail
   * resolvable.
   */
  override async softDeleteWithAudit(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.HR_WRITE);
    const employee = await this.getById(id);
    if (!employee) throw new Error('الموظف غير موجود');
    if (isEmployeePayrollEligible(employee.status)) {
      throw new Error(
        `لا يمكن حذف الموظف "${employee.fullName || id}" لأنه على رأس العمل — أنهِ علاقة العمل أولاً`,
      );
    }
    await super.softDeleteWithAudit(id, userId, userEmail);
  }

  /** Contractual monthly gross for an employee, from their salary components. */
  grossFor(employee: Pick<Employee, 'salary'>): number {
    return monthlyGross(employee.salary);
  }

  /** Cross-collection check used by the employee form to reject a reused account. */
  async isUserIdTaken(userId: string, exceptId?: string): Promise<boolean> {
    if (!userId) return false;
    const employees = new BaseService<Employee>(COLLECTIONS.EMPLOYEES);
    const rows = await employees.query({
      constraints: [where('userId', '==', userId)],
    });
    return rows.some((row) => row.deletedAt == null && row.id !== exceptId);
  }
}

function assertDateWindow(hireDate: unknown, endDate: unknown): void {
  // Stored dates come back from Firestore as Timestamps, while the form hands
  // us Dates. The shared dateCompatibility codec is the one place that knows
  // every representation this codebase writes; a bare `instanceof Date` made
  // an edit of an existing employee fail unless the form re-sent hireDate.
  const hireMs = tryToMillis(hireDate as DateLike);
  if (hireMs === null) {
    throw new Error('تاريخ التعيين مطلوب');
  }
  if (endDate === undefined || endDate === null) return;
  const endMs = tryToMillis(endDate as DateLike);
  if (endMs === null) {
    throw new Error('تاريخ انتهاء الخدمة غير صالح');
  }
  if (endMs < hireMs) {
    throw new Error('تاريخ انتهاء الخدمة لا يمكن أن يسبق تاريخ التعيين');
  }
}

export const employeesService = EmployeesService.getInstance();