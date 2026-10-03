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
import type { TransactionContext } from './TransactionContext';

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
   */
  protected override async validateCreateData(
    data: Record<string, unknown>,
    ctx: TransactionContext,
  ): Promise<void> {
    await requireActiveReference(ctx, COLLECTIONS.USERS, data.userId, 'User');
    assertSalaryIsSane(data.salary);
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
  if (!(hireDate instanceof Date) || Number.isNaN(hireDate.getTime())) {
    throw new Error('تاريخ التعيين مطلوب');
  }
  if (endDate === undefined || endDate === null) return;
  if (!(endDate instanceof Date) || Number.isNaN(endDate.getTime())) {
    throw new Error('تاريخ انتهاء الخدمة غير صالح');
  }
  if (endDate.getTime() < hireDate.getTime()) {
    throw new Error('تاريخ انتهاء الخدمة لا يمكن أن يسبق تاريخ التعيين');
  }
}

export const employeesService = EmployeesService.getInstance();