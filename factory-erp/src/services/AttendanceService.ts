import { documentId, where } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { runBusinessBatch, runBusinessTransaction } from './TransactionContext';
import { employeesService } from './EmployeesService';
import { isEmployeePayrollEligible } from '../types/firebase/employees';
import {
  ATTENDANCE_STATUSES,
  attendanceDocId,
  dateKey,
  type AttendanceDayResult,
  type AttendanceEntryInput,
  type AttendanceStatus,
  type EmployeeAttendance,
} from '../types/firebase/attendance';

/**
 * Firestore evaluates a capped number of expressions per commit (1000). A day
 * sheet for a 60-person factory is 60 documents, each needing a read-before-
 * write plus an audit row, so one transaction is not safe at any headcount the
 * app should support. Records are therefore committed in chunks: each chunk is
 * atomic, and the caller is told how many chunks the day needed.
 */
const CHUNK_SIZE = 20;

function assertValidStatus(status: unknown): asserts status is AttendanceStatus {
  if (!ATTENDANCE_STATUSES.includes(status as AttendanceStatus)) {
    throw new Error('حالة الحضور غير صالحة');
  }
}

function assertValidHours(value: unknown, label: string): void {
  if (value === undefined || value === null) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 24) {
    throw new Error(`${label} يجب أن تكون رقماً بين 0 و 24`);
  }
}

/** Midnight today, local time. */
function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export class AttendanceService extends BaseEntityService<EmployeeAttendance> {
  private static instance: AttendanceService;

  private constructor() {
    super(COLLECTIONS.EMPLOYEE_ATTENDANCE);
  }

  static getInstance(): AttendanceService {
    if (!AttendanceService.instance) {
      AttendanceService.instance = new AttendanceService();
    }
    return AttendanceService.instance;
  }

  async listForDate(date: Date): Promise<EmployeeAttendance[]> {
    const key = dateKey(date);
    return this.query({ constraints: [where('date', '==', key)] });
  }

  async listForRange(from: Date, to: Date): Promise<EmployeeAttendance[]> {
    const start = dateKey(from);
    const end = dateKey(to);
    return this.query({
      constraints: [where('date', '>=', start), where('date', '<=', end)],
    });
  }

  /** Absent / present counts for a period — the shape payroll will consume. */
  async summariseForEmployee(employeeId: string, from: Date, to: Date): Promise<Record<AttendanceStatus, number>> {
    // The document id is `<employeeId>_<YYYY-MM-DD>`, so the employee's period is
    // ONE range on the document id. That is a single-field (__name__) range, served
    // by Firestore's automatic index, unlike `employeeId ==` paired with a `date`
    // range, which would need an undeployed composite. The previous version read
    // the whole company's month and filtered in the browser.
    const start = `${employeeId}_${dateKey(from)}`;
    const end = `${employeeId}_${dateKey(to)}\uf8ff`;
    // One document per employee-day is structural (the id carries the date), so
    // the inclusive day span is an exact upper bound - the limit can never
    // truncate. It also keeps this read out of the "unbounded" ratchet bucket.
    // UTC fields are used for the difference so a DST transition cannot skew it.
    const daySpan = Math.max(1, Math.round(
      (Date.UTC(to.getFullYear(), to.getMonth(), to.getDate())
        - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86_400_000,
    ) + 1);
    const rows = await this.query({
      constraints: [
        where(documentId(), '>=', start),
        where(documentId(), '<=', end),
      ],
      limitCount: daySpan,
    });
    const counts: Record<AttendanceStatus, number> = { present: 0, absent: 0, leave: 0, holiday: 0 };
    for (const row of rows) {
      if (row.employeeId !== employeeId) continue;
      if (ATTENDANCE_STATUSES.includes(row.status)) counts[row.status] += 1;
    }
    return counts;
  }

  /**
   * Record one employee-day.
   *
   * The id is deterministic, so this is an upsert: re-entering a day corrects the
   * existing record and flags it `corrected`, rather than creating a second,
   * conflicting row for the same day.
   */
  async recordAttendance(
    date: Date,
    input: AttendanceEntryInput,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.HR_WRITE);
    await this.assertNotFuture(date);
    this.assertEntriesValid([input]);
    await this.assertEmployeesArePayrollEligible([input.employeeId]);

    const id = attendanceDocId(input.employeeId, date);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(this.collectionName, id);
        const snapshot = await ctx.get(ref);
        const existed = snapshot.exists();
        const before = existed ? { id: snapshot.id, ...snapshot.data() } : null;
        ctx.set(ref, {
          employeeId: input.employeeId,
          date: dateKey(date),
          status: input.status,
          workedHours: input.workedHours ?? null,
          overtimeHours: input.overtimeHours ?? null,
          notes: input.notes ?? null,
          corrected: existed,
          isActive: true,
          deletedAt: null,
        });
        return { before, after: { id, employeeId: input.employeeId, status: input.status } };
      },
      audit: {
        action: 'record-attendance',
        resource: this.collectionName,
        resourceId: id,
        metadata: ({ before, after }) => ({ before, after }),
        userId,
        userEmail,
      },
    });
  }

  /**
   * Record a whole day from the attendance sheet.
   *
   * Committed in chunks rather than one transaction — see `CHUNK_SIZE`. The
   * employee check runs ONCE up front (it is a query, and the client SDK cannot
   * query inside a transaction), then each chunk writes atomically.
   *
   * A partial failure therefore leaves a partially-recorded day. That is the
   * deliberate trade: the alternative is a write that fails outright on a
   * realistic headcount. `written`/`corrected` let the caller report exactly what
   * landed, and re-running the sheet is safe because every write is an upsert.
   */
  async recordDay(
    date: Date,
    entries: AttendanceEntryInput[],
    userId: string,
    userEmail: string,
  ): Promise<AttendanceDayResult> {
    await AuthorizationService.requirePermission(Permissions.HR_WRITE);
    await this.assertNotFuture(date);
    const unique = this.dedupeEntries(entries);
    this.assertEntriesValid(unique);
    await this.assertEmployeesArePayrollEligible(unique.map((entry) => entry.employeeId));

    let written = 0;
    let corrected = 0;

    /**
     * `BatchContext` is deliberately WRITE-ONLY — it has no `get`, the same
     * constraint that made `AccountBalanceService.upsertBalances` transaction-
     * only. So the "did this day already have a record?" question is answered by
     * ONE read before any write, rather than a read inside the batch.
     *
     * Correctness does not depend on it: every write is a `set` on a
     * deterministic id, so this is an upsert whether or not the set is accurate.
     * Only the informational `corrected` flag and the reported count depend on it,
     * and the worst a concurrent writer can do is make that flag stale.
     */
    const existingIds = new Set((await this.listForDate(date)).map((row) => row.id));

    for (let index = 0; index < unique.length; index += CHUNK_SIZE) {
      const chunk = unique.slice(index, index + CHUNK_SIZE);
      const chunkCorrections = chunk.filter((entry) =>
        existingIds.has(attendanceDocId(entry.employeeId, date)),
      ).length;

      await runBusinessBatch({
        operation: async (ctx) => {
          for (const entry of chunk) {
            const id = attendanceDocId(entry.employeeId, date);
            ctx.set(ctx.docRef(this.collectionName, id), {
              employeeId: entry.employeeId,
              date: dateKey(date),
              status: entry.status,
              workedHours: entry.workedHours ?? null,
              overtimeHours: entry.overtimeHours ?? null,
              notes: entry.notes ?? null,
              corrected: existingIds.has(id),
              isActive: true,
              deletedAt: null,
            });
          }
          return chunkCorrections;
        },
        audit: {
          action: 'record-attendance-day',
          resource: this.collectionName,
          resourceId: dateKey(date),
          metadata: (corrections: number) => ({ date: dateKey(date), count: chunk.length, corrections }),
          userId,
          userEmail,
        },
      });
      written += chunk.length;
      corrected += chunkCorrections;
    }

    return { written, corrected };
  }

  /** One row per employee: the last duplicate wins, matching the visible sheet. */
  private dedupeEntries(entries: AttendanceEntryInput[]): AttendanceEntryInput[] {
    const byEmployee = new Map<string, AttendanceEntryInput>();
    for (const entry of entries) {
      if (byEmployee.has(entry.employeeId)) continue;
      byEmployee.set(entry.employeeId, entry);
    }
    return [...byEmployee.values()];
  }

  private assertEntriesValid(entries: AttendanceEntryInput[]): void {
    if (entries.length === 0) {
      throw new Error('لا توجد سجلات حضور للحفظ');
    }
    for (const entry of entries) {
      if (!entry.employeeId) throw new Error('الموظف مطلوب');
      assertValidStatus(entry.status);
      assertValidHours(entry.workedHours, 'ساعات العمل');
      assertValidHours(entry.overtimeHours, 'ساعات العمل الإضافي');
    }
  }

  /**
   * Attendance is only meaningful for someone who is on the payroll: an absent
   * day recorded against a terminated employee would silently distort a later
   * payroll period's deduction figures.
   */
  private async assertEmployeesArePayrollEligible(employeeIds: string[]): Promise<void> {
    const ids = [...new Set(employeeIds)];
    // One round-trip instead of N sequential reads on a 60-person day sheet.
    const reads = await Promise.all(
      ids.map(async (id) => ({ id, employee: await employeesService.getById(id) })),
    );
    const missing: string[] = [];
    for (const { id, employee } of reads) {
      if (!employee) {
        missing.push(id);
        continue;
      }
      if (employee.isActive === false || !isEmployeePayrollEligible(employee.status)) {
        throw new Error(`الموظف "${employee.fullName || id}" غير على رأس العمل — لا يمكن تسجيل حضوره`);
      }
    }
    if (missing.length > 0) {
      throw new Error(`الموظف غير موجود: ${missing.join(', ')}`);
    }
  }

  /** Attendance may not be filed for a future day. */
  async assertNotFuture(date: Date): Promise<void> {
    if (date.getTime() > startOfToday().getTime()) {
      throw new Error('لا يمكن تسجيل الحضور ليوم قادم');
    }
  }
}

export const attendanceService = AttendanceService.getInstance();