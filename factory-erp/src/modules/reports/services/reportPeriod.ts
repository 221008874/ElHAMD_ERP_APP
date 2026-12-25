/**
 * Period presets and period arithmetic for the reports module.
 *
 * Every function is pure and takes `now` explicitly, so a report date range is
 * a plain value that can be unit-tested at month/quarter/year boundaries
 * without freezing the clock.
 *
 * Convention: `from` is the first instant of the period and `to` is the last
 * instant of its last day (23:59:59.999). Report queries compare `entryDate`
 * with `<=`, so an end-of-day bound includes everything posted on that day.
 * Periods that extend into the future ("this month") stop at the end of TODAY
 * rather than the end of the calendar period: a report never needs tomorrow's
 * (nonexistent) entries, and including them would only widen the read.
 */

export type PeriodPreset =
  | 'today'
  | 'last_7_days'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'this_year'
  | 'last_year';

export interface ReportPeriod {
  from: Date;
  to: Date;
}

export const PERIOD_PRESETS: ReadonlyArray<{ key: PeriodPreset; label: string }> = [
  { key: 'today', label: 'اليوم' },
  { key: 'last_7_days', label: 'آخر ٧ أيام' },
  { key: 'this_month', label: 'هذا الشهر' },
  { key: 'last_month', label: 'الشهر السابق' },
  { key: 'this_quarter', label: 'هذا الربع' },
  { key: 'this_year', label: 'هذا العام' },
  { key: 'last_year', label: 'العام السابق' },
];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

/**
 * Resolve a preset to a concrete range.
 *
 * `new Date(y, m, ...)` normalises overflow/underflow (month 12 is January of
 * the next year, day 0 is the last day of the previous month), which is what
 * makes the January "last month" and leap-year cases correct without special
 * handling.
 */
export function resolvePeriodPreset(preset: PeriodPreset, now: Date = new Date()): ReportPeriod {
  const year = now.getFullYear();
  const month = now.getMonth();

  switch (preset) {
    case 'today':
      return { from: startOfDay(now), to: endOfDay(now) };
    case 'last_7_days':
      return { from: startOfDay(new Date(year, month, now.getDate() - 6)), to: endOfDay(now) };
    case 'this_month':
      return { from: new Date(year, month, 1), to: endOfDay(now) };
    case 'last_month':
      return { from: new Date(year, month - 1, 1), to: endOfDay(new Date(year, month, 0)) };
    case 'this_quarter': {
      const quarterStartMonth = Math.floor(month / 3) * 3;
      return { from: new Date(year, quarterStartMonth, 1), to: endOfDay(now) };
    }
    case 'this_year':
      return { from: new Date(year, 0, 1), to: endOfDay(now) };
    case 'last_year':
      return { from: new Date(year - 1, 0, 1), to: endOfDay(new Date(year - 1, 11, 31)) };
  }
}

/**
 * The comparison period: the same duration, ending exactly where `period`
 * starts. Used by the comparative income statement.
 *
 * This is an EQUAL-LENGTH window, not "the previous calendar month": the
 * reports accept arbitrary custom ranges (and "year to date"), so duration is
 * the only rule that is both general and fair. For a full calendar month the
 * result differs from the previous month by a day or two when month lengths
 * differ, which is why the UI labels it "الفترة السابقة" with its dates shown
 * rather than naming a month.
 */
export function previousPeriod(period: ReportPeriod): ReportPeriod {
  const span = period.to.getTime() - period.from.getTime();
  const to = new Date(period.from.getTime() - 1);
  return { from: new Date(to.getTime() - span), to };
}

function sameCalendarDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Whether a range matches a preset, for highlighting the active chip. */
export function matchesPeriodPreset(period: ReportPeriod, preset: PeriodPreset, now: Date = new Date()): boolean {
  const resolved = resolvePeriodPreset(preset, now);
  return sameCalendarDay(period.from, resolved.from) && sameCalendarDay(period.to, resolved.to);
}
