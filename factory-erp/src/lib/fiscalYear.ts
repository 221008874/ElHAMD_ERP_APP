/**
 * Fiscal-year arithmetic for the single source of truth stored in Accounting
 * Settings (`fiscalYearStartMonth`, 1-12). General Settings no longer carries
 * its own fiscal-year field — the year is always derived from this start month.
 */

/** Clamp an arbitrary stored value to a valid calendar month (1-12); default January. */
export function clampFiscalMonth(startMonth: number | undefined | null): number {
  if (typeof startMonth !== 'number' || !Number.isFinite(startMonth)) return 1;
  const m = Math.trunc(startMonth);
  return m >= 1 && m <= 12 ? m : 1;
}

/**
 * The fiscal year containing `today`, running from the configured start month
 * for twelve months. `start` is the first day of that month; `end` is the last
 * day of the final month (inclusive).
 */
export function currentFiscalYearRange(
  startMonth: number | undefined | null,
  today: Date = new Date(),
): { start: Date; end: Date } {
  const month = clampFiscalMonth(startMonth);
  const currentMonth = today.getMonth() + 1;
  const startYear = currentMonth >= month ? today.getFullYear() : today.getFullYear() - 1;
  return {
    start: new Date(startYear, month - 1, 1),
    end: new Date(startYear + 1, month - 1, 0),
  };
}

/**
 * Human label for a fiscal year range: "2026/2027" when it crosses a year
 * boundary, or just "2026" for a calendar-year fiscal year.
 */
export function fiscalYearLabel(range: { start: Date; end: Date }): string {
  const startYear = range.start.getFullYear();
  const endYear = range.end.getFullYear();
  return startYear === endYear ? String(startYear) : `${startYear}/${endYear}`;
}
