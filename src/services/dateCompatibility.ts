/**
 * Date-compatibility guards — the AUTHORITATIVE boundary for "a child document
 * cannot be dated before the document it derives from".
 *
 * ── Why this module exists ──────────────────────────────────────────────────
 * Before this, the services layer had **no date-comparison helper at all**: every
 * ordering test was hand-rolled on `.getTime()` at the call site. Across 81 service
 * files there were exactly THREE cross-document date checks, and 44 methods set a
 * date field with no validation on it. Consequences included a payment that could
 * settle an invoice dated years later, a journal reversal that could be dated
 * before the entry it reverses, and a depreciation run that depreciated assets
 * bought after the run date.
 *
 * `fiscalPeriodService.requireOpenPeriod` does NOT close this hole. It checks that
 * an OPEN period *exists* for a date — not that the date is chronologically
 * coherent. A future-dated document posts cleanly into a future open period.
 *
 * ── Why it lives outside any service ────────────────────────────────────────
 * 1. Pure functions, no service state, so any write path can call them without
 *    importing a singleton.
 * 2. Several suites replace whole services with `vi.mock`. A validator exported
 *    from a service would vanish from the mock and the importing module would
 *    fail at load time — correctness of a guard must not depend on which parts of
 *    a service a test doubles. Same reasoning as `journalValidation.ts`.
 * 3. Zero imports from `src/services`, so it cannot create an import cycle. The
 *    services layer already has two live cycles (see
 *    `audit/DATA-INTEGRITY-DEFECT-REGISTER.md` F-07); this adds none.
 *
 * ── Policy ──────────────────────────────────────────────────────────────────
 * Owner decision (2026-10-08): a child dated before its parent is a HARD BLOCK on
 * both save and post, and future-dated documents are BLOCKED everywhere. These
 * throw; they never repair, coerce, or silently clamp.
 */

/** Anything this codebase actually stores or hands to a date guard. */
export type DateLike =
  | Date
  | { toDate(): Date }
  | number
  | string
  | null
  | undefined;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parse a `YYYY-MM-DD` string as a LOCAL calendar date.
 *
 * `<input type="date">` produces a local-calendar string, and `new Date('2026-10-02')`
 * parses it as UTC midnight — which in any negative-offset timezone renders as the
 * PREVIOUS day. That single mismatch makes a same-day comparison fail by 24 hours,
 * so a date-only string must be read as local. Returns `null` for anything else,
 * including an overflowing day such as `2026-02-31` (which `Date` would roll over
 * into March instead of failing).
 */
export function parseDateOnly(value: string): Date | null {
  const m = DATE_ONLY.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

/** Coerce to epoch millis, or `null` when the value is absent or unparseable. */
export function tryToMillis(value: DateLike): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const dateOnly = parseDateOnly(value);
    if (dateOnly) return dateOnly.getTime();
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  // Firestore `Timestamp`, and anything else exposing a date accessor. The
  // order matters: `toMillis` is the cheapest exact read, `toDate` is the
  // canonical one, and the remaining shapes cover legacy/hand-built values.
  if (typeof value === 'object') {
    const o = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      getTime?: () => number;
      seconds?: number;
    };
    if (typeof o.toMillis === 'function') {
      const ms = o.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof o.toDate === 'function') {
      const date = o.toDate();
      return date instanceof Date && !Number.isNaN(date.getTime()) ? date.getTime() : null;
    }
    if (typeof o.getTime === 'function') {
      const ms = o.getTime();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof o.seconds === 'number' && Number.isFinite(o.seconds)) {
      return o.seconds * 1000;
    }
  }
  return null;
}

/** Coerce to epoch millis or throw. Use when an absent date is a defect. */
export function toMillis(value: DateLike, label: string): number {
  const ms = tryToMillis(value);
  if (ms === null) {
    throw new Error(`${label} is missing or is not a valid date`);
  }
  return ms;
}

/** `YYYY-MM-DD` for a value, for inclusion in a message. Never throws. */
export function formatForMessage(value: DateLike): string {
  const ms = tryToMillis(value);
  if (ms === null) return 'unset';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Start of the next local calendar day, as epoch millis.
 *
 * Built from the calendar fields rather than `now + 86_400_000` so a DST
 * transition inside the window cannot shift the boundary by an hour.
 */
export function startOfNextLocalDay(now: Date = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
}

/**
 * A document date may not be in the future.
 *
 * Compared at DAY granularity: a document dated today is not "in the future" at
 * 4pm, and `Timestamp.fromDate(new Date())` carries a time-of-day that must not
 * make a same-day document fail. Tomorrow at 00:00 is rejected.
 */
export function assertNotInFuture(value: DateLike, label: string, now: Date = new Date()): void {
  const ms = toMillis(value, label);
  if (ms >= startOfNextLocalDay(now)) {
    throw new Error(`${label} (${formatForMessage(value)}) cannot be in the future`);
  }
}

/** A child document may not pre-date its parent. */
export function assertOnOrAfter(
  child: DateLike,
  parent: DateLike,
  childLabel: string,
  parentLabel: string,
): void {
  const childMs = toMillis(child, childLabel);
  const parentMs = toMillis(parent, parentLabel);
  if (childMs < parentMs) {
    throw new Error(
      `${childLabel} (${formatForMessage(child)}) cannot be earlier than ${parentLabel} ` +
        `(${formatForMessage(parent)})`,
    );
  }
}

/** A child document may not post-date its parent (delivery after invoice, etc.). */
export function assertOnOrBefore(
  child: DateLike,
  parent: DateLike,
  childLabel: string,
  parentLabel: string,
): void {
  const childMs = toMillis(child, childLabel);
  const parentMs = toMillis(parent, parentLabel);
  if (childMs > parentMs) {
    throw new Error(
      `${childLabel} (${formatForMessage(child)}) cannot be later than ${parentLabel} ` +
        `(${formatForMessage(parent)})`,
    );
  }
}

/** A named parent, for the latest-of-many comparison. */
export interface DatedParent {
  value: DateLike;
  label: string;
}

/**
 * A child must be on/after EVERY listed parent, i.e. after the LATEST one.
 *
 * This is the payment case: a single payment allocated to three invoices is only
 * coherent against the newest of them, so validating per-invoice in isolation is
 * not enough — the binding constraint is the maximum.
 */
export function assertOnOrAfterLatest(
  child: DateLike,
  parents: readonly DatedParent[],
  childLabel: string,
): void {
  let latest: DatedParent | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const parent of parents) {
    const ms = tryToMillis(parent.value);
    if (ms === null) continue;
    if (ms > latestMs) {
      latestMs = ms;
      latest = parent;
    }
  }
  if (!latest) return;
  assertOnOrAfter(child, latest.value, childLabel, latest.label);
}

/**
 * A date must fall inside an inclusive window. Mirrors the containment check that
 * already exists for BOM and routing effective windows
 * (`ProductionService.ts:385-393`), lifted so other chains use the same rule.
 */
export function assertWithinWindow(
  value: DateLike,
  from: DateLike,
  to: DateLike,
  label: string,
  windowLabel?: string,
): void {
  const ms = toMillis(value, label);
  const fromMs = toMillis(from, `${windowLabel ?? 'window'} start`);
  const toMs = toMillis(to, `${windowLabel ?? 'window'} end`);
  if (ms < fromMs || ms > toMs) {
    throw new Error(
      `${label} (${formatForMessage(value)}) is outside the ${windowLabel ?? 'window'} ` +
        `(${formatForMessage(from)} → ${formatForMessage(to)})`,
    );
  }
}

/**
 * A document's own start/end pair must be coherent (due >= invoice,
 * endDate >= hireDate). An absent end date means "open-ended" and is allowed.
 */
export function assertDateWindowSelfConsistent(
  start: DateLike,
  end: DateLike,
  startLabel: string,
  endLabel: string,
): void {
  const startMs = toMillis(start, startLabel);
  if (tryToMillis(end) === null) return;
  const endMs = toMillis(end, endLabel);
  if (endMs < startMs) {
    throw new Error(
      `${endLabel} (${formatForMessage(end)}) cannot be earlier than ${startLabel} ` +
        `(${formatForMessage(start)})`,
    );
  }
}

/** The latest of the given dates, or `null` when none is present/valid. */
export function latestOf(values: readonly DateLike[]): Date | null {
  let best: number | null = null;
  for (const value of values) {
    const ms = tryToMillis(value);
    if (ms !== null && (best === null || ms > best)) best = ms;
  }
  return best === null ? null : new Date(best);
}

/** The earliest of the given dates, or `null` when none is present/valid. */
export function earliestOf(values: readonly DateLike[]): Date | null {
  let best: number | null = null;
  for (const value of values) {
    const ms = tryToMillis(value);
    if (ms !== null && (best === null || ms < best)) best = ms;
  }
  return best === null ? null : new Date(best);
}

/**
 * Day difference from `parent` to `child`; positive means the child is LATER.
 *
 * Used for the "overdue by N days" affordance on the payment invoice picker —
 * `dueDate` was previously never read by `PaymentService` at all, so paying 90
 * days early and 90 days late were indistinguishable to the system.
 */
export function daysBetween(parent: DateLike, child: DateLike): number {
  const parentMs = toMillis(parent, 'start date');
  const childMs = toMillis(child, 'end date');
  const MS_PER_DAY = 86_400_000;
  return Math.round((childMs - parentMs) / MS_PER_DAY);
}

/** Local-calendar `YYYY-MM-DD` for a value, for `<input type="date">` defaults. */
export function toDateInputValue(value: DateLike): string {
  const ms = tryToMillis(value);
  if (ms === null) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}