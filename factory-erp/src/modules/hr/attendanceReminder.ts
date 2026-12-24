/**
 * De-duplication + wording for the "attendance days not saved" reminder.
 *
 * The reminder fans out a bell notification to every `hr:write` holder, and the
 * page re-runs its pending-day scan on every load/refetch. Without a guard one
 * open tab would notify the whole HR team repeatedly for the same missing day.
 *
 * The guard is intentionally a per-browser/per-user marker keyed by the day it
 * was sent: it is best-effort (another browser can send the same reminder), but
 * it can never suppress a reminder forever, because tomorrow has a new key. A
 * local marker is the smallest mechanism that needs no server state; the
 * alternative - a Firestore marker collection - would be a new write surface
 * just to de-duplicate a warning.
 *
 * `storage` is a parameter rather than `window.localStorage` so the behaviour is
 * testable with a plain fake, and so a browser that refuses storage (private
 * mode, quota) degrades to "send once per mount" instead of throwing.
 */

export const ATTENDANCE_REMINDER_STORAGE_PREFIX = 'factory-erp:attendance-reminder';

type ReminderStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function attendanceReminderKey(dayKey: string, userId: string): string {
  return `${ATTENDANCE_REMINDER_STORAGE_PREFIX}:${dayKey}:${userId}`;
}

/** True when this user has not been reminded today on this browser yet. */
export function shouldSendAttendanceReminder(
  storage: ReminderStorage | null | undefined,
  dayKey: string,
  userId: string,
): boolean {
  if (!storage || !dayKey || !userId) return false;
  try {
    return storage.getItem(attendanceReminderKey(dayKey, userId)) === null;
  } catch {
    // Storage blocked: no de-duplication is possible, so do not claim any.
    return false;
  }
}

/** Records that the reminder went out. Never throws - it is only a guard. */
export function markAttendanceReminderSent(
  storage: ReminderStorage | null | undefined,
  dayKey: string,
  userId: string,
): void {
  if (!storage || !dayKey || !userId) return;
  try {
    storage.setItem(attendanceReminderKey(dayKey, userId), new Date().toISOString());
  } catch {
    // Private mode / quota: the reminder may repeat, which is harmless.
  }
}

function sortUniqueDays(pendingDays: readonly string[]): string[] {
  return [...new Set(pendingDays)].sort();
}

/**
 * Arabic sentence for a banner, toast or notification. Deterministic: the same
 * days always produce the same wording, so a toast and its notification agree.
 */
export function pendingAttendanceMessage(pendingDays: readonly string[]): string {
  const days = sortUniqueDays(pendingDays);
  if (days.length === 0) return '';
  const first = days[0]!;
  const last = days[days.length - 1]!;
  if (days.length === 1) {
    return `لم يُسجَّل حضور يوم العمل ${first}. راجعه واحفظه.`;
  }
  return `لم يُسجَّل حضور ${days.length} أيام عمل (من ${first} إلى ${last}). راجعها واحفظها.`;
}
