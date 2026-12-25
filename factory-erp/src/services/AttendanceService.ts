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
  isWorkingDay,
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

/**
 * How far back the pending-day scan looks: one payroll month.
 *
 * The scan is one existence probe per WORKING day (at most one document read
 * each), so a 31-day window costs at most ~23 reads and can never grow with
 * headcount. A month matches the period payroll consumes attendance for.
 */
export const PENDING_ATTENDANCE_LOOKBACK_DAYS = 31;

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

/** Calendar-day arithmetic on LOCAL midnights (new Date(y, m, d + n)). */
function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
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

  /**
   * Whether ANY attendance was ever filed for a day.
   *
   * One bounded existence probe (`limit(1)`), not a day read: the caller only
   * needs "saved or not", and a day sheet at a 150-person factory would
   * otherwise be 150 documents per checked day.
   */
  async hasRecordsForDate(date: Date): Promise<boolean> {
    const rows = await this.query({
      constraints: [where('date', '==', dateKey(date))],
      limitCount: 1,
    });
    return rows.length > 0;
  }

  /**
   * Working days in the lookback window with NO attendance at all, oldest
   * first, as `YYYY-MM-DD` keys.
   *
   * A day is "pending" when nothing was saved for it. It deliberately does not
   * count TODAY: today is still savable and is reported separately by the
   * page's warning. Friday/Saturday are skipped because the factory week is
   * Sunday–Thursday (`isWorkingDay`).
   *
   * Partially-saved days are treated as saved: detecting a half-filled day
   * would require reading every employee's record for it. Opening the day
   * sheet still shows every employee (defaulting to حاضر) so the user can
   * verify and re-save it.
   */
  async listPendingWorkingDays(options: { from?: Date; to?: Date } = {}): Promise<string[]> {
    const yesterday = addDays(startOfToday(), -1);
    const requestedEnd = options.to
      ? new Date(options.to.getFullYear(), options.to.getMonth(), options.to.getDate())
      : yesterday;
    // Pending means "a day that already passed": never today or the future.
    const end = requestedEnd.getTime() < yesterday.getTime() ? requestedEnd : yesterday;
    const start = options.from
      ? new Date(options.from.getFullYear(), options.from.getMonth(), options.from.getDate())
      : addDays(end, -(PENDING_ATTENDANCE_LOOKBACK_DAYS - 1));
    if (end.getTime() < start.getTime()) return [];

    const candidates: Date[] = [];
    for (let cursor = start; cursor.getTime() <= end.getTime(); cursor = addDays(cursor, 1)) {
      if (isWorkingDay(cursor)) candidates.push(cursor);
    }

    // Existence probes run in parallel; each resolves to at most one document.
    const saved = await Promise.all(candidates.map((date) => this.hasRecordsForDate(date)));
    return candidates.filter((_, index) => !saved[index]).map(dateKey);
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
        const before: { id: string; createdAt?: unknown; createdBy?: unknown } | null = existed
          ? { id: snapshot.id, ...snapshot.data() }
          : null;
        ctx.set(ref, this.attendancePayload(date, input, before));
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
     * Correctness of the upsert does not depend on it: every write is a `set`
     * on a deterministic id. The snapshot is also what lets a correction keep
     * the stored `createdAt`/`createdBy` (the update rule requires them
     * unchanged), and it feeds the informational `corrected` flag. The worst a
     * concurrent writer can do is make that flag stale.
     */
    const existingById = new Map((await this.listForDate(date)).map((row) => [row.id, row]));

    for (let index = 0; index < unique.length; index += CHUNK_SIZE) {
      const chunk = unique.slice(index, index + CHUNK_SIZE);
      const chunkCorrections = chunk.filter((entry) =>
        existingById.has(attendanceDocId(entry.employeeId, date)),
      ).length;

      await runBusinessBatch({
        operation: async (ctx) => {
          for (const entry of chunk) {
            const id = attendanceDocId(entry.employeeId, date);
            ctx.set(
              ctx.docRef(this.collectionName, id),
              this.attendancePayload(date, entry, existingById.get(id) ?? null),
            );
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

  /**
   * The document body for one employee-day.
   *
   * Two rules-driven details, both of which made a save fail with a bare
   * "Missing or insufficient permissions":
   *
   * - `notes` is OMITTED when empty. `firestore.rules` validates it as an
   *   optional STRING (`validOptionalString`), so a present `null` is refused.
   *   (`workedHours`/`overtimeHours` stay null: the attendance schema allows
   *   null for those explicitly.)
   * - `createdAt`/`createdBy` are carried over verbatim when correcting an
   *   existing record. A `set` replaces the whole document and the update rule
   *   requires both to equal the stored values, so re-stamping them would deny
   *   every re-save of a day.
   */
  private attendancePayload(
    date: Date,
    entry: AttendanceEntryInput,
    existing: { createdAt?: unknown; createdBy?: unknown } | null,
  ): Record<string, unknown> {
    return {
      employeeId: entry.employeeId,
      date: dateKey(date),
      status: entry.status,
      workedHours: entry.workedHours ?? null,
      overtimeHours: entry.overtimeHours ?? null,
      ...(entry.notes ? { notes: entry.notes } : {}),
      corrected: existing !== null,
      isActive: true,
      deletedAt: null,
      ...(existing?.createdAt !== undefined ? { createdAt: existing.createdAt } : {}),
      ...(existing?.createdBy !== undefined ? { createdBy: existing.createdBy } : {}),
    };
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