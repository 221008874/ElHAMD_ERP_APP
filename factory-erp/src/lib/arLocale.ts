/**
 * Arabic (Egypt) locale formatting utilities.
 * Centralizes all date/number/currency formatting to ensure consistency.
 * Locale: ar-EG (Arabic, Egypt) — used throughout the UI.
 */

/**
 * The ONE locale this app formats in.
 *
 * Exported because a private constant is what let the ad-hoc
 * `toLocaleDateString()` / `toLocaleString(undefined, …)` calls creep back in:
 * with no exported handle on the locale, the next call site had nothing to reach
 * for and fell back to the browser default (audit C15). Prefer the helpers below;
 * use this only when you need the raw locale, e.g. `date.toLocaleDateString(AR_EG)`.
 */
export const AR_EG = 'ar-EG';

/**
 * Options for currency formatting (2 decimal places, fixed).
 */
const CURRENCY_OPTS: Intl.NumberFormatOptions = {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
};

/**
 * Options for percentage formatting (1 decimal place).
 */
const PCT_OPTS: Intl.NumberFormatOptions = {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
};

/**
 * Options for general integer formatting (grouping separators).
 */
const INTEGER_OPTS: Intl.NumberFormatOptions = {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
};

/**
 * Formats a number with Arabic (Egypt) locale grouping.
 * @param n Number to format
 * @param opts Optional Intl.NumberFormatOptions (defaults to integer grouping)
 * @returns Formatted string (e.g., "١٬٢٣٤")
 */
export function fmtNum(n: number | undefined | null, opts: Intl.NumberFormatOptions = INTEGER_OPTS): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return Number(n).toLocaleString(AR_EG, opts);
}

/**
 * Formats a number as currency with Arabic (Egypt) locale (2 decimal places).
 * @param n Number to format
 * @returns Formatted string (e.g., "١٬٢٣٤٫٥٠")
 */
export function fmtCurrency(n: number | undefined | null): string {
  return fmtNum(n, CURRENCY_OPTS);
}

/**
 * Formats a number as a percentage.
 *
 * The input is a RATIO, matching the convention of the sales-side
 * `LineItem.taxRate` / `getSalesLineAmounts` derivation (`net * taxRate / 100`),
 * so 0.15 renders as 15%. Pass an already-percentage value (15) only after
 * dividing by 100 first.
 *
 * Note: this helper had no live caller, because
 * `src/modules/production/components/BomCostSheetDialog.tsx` declared a
 * module-local `fmtPct` that shadowed it and did NOT multiply — which is why
 * the off-by-100 here survived so long unnoticed. The local one remains, since
 * its inputs (`sharePct`, `wastePercentage`) are already percentages.
 *
 * @param n Ratio to format (e.g., 0.15 for 15%)
 * @returns Formatted string (e.g., "١٥٫٠٪")
 */
export function fmtPct(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return Number(n * 100).toLocaleString(AR_EG, PCT_OPTS) + '٪';
}

/**
 * Formats a Date as a short date string (DD/MM/YYYY) in Arabic (Egypt) locale.
 * @param d Date to format
 * @returns Formatted string (e.g., "١٥/٠١/٢٠٢٦")
 */
export function fmtDateShort(d: Date | undefined | null): string {
  if (!d) return '—';
  try {
    return d.toLocaleDateString(AR_EG, { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return '—';
  }
}

/**
 * Formats a Date as a long date string in Arabic (Egypt) locale.
 * @param d Date to format
 * @returns Formatted string (e.g., "١٥ يناير ٢٠٢٦")
 */
export function fmtDateLong(d: Date | undefined | null): string {
  if (!d) return '—';
  try {
    return d.toLocaleDateString(AR_EG, { day: '2-digit', month: 'long', year: 'numeric' });
  } catch {
    return '—';
  }
}

/**
 * Safely converts a Firestore Timestamp, JS Date, or missing value to a Date.
 * Returns null for missing/invalid values instead of throwing — use it
 * anywhere a document field may be absent (legacy docs) or Date-typed
 * (mixed writes), especially inside table accessors where a throw unmounts
 * the whole table.
 */
export function toDateSafe(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const maybeTs = value as { toDate?: unknown };
  if (typeof maybeTs.toDate === 'function') {
    try {
      const d = (maybeTs as { toDate: () => Date }).toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Formats a Timestamp-like object (with toDate()) as short date.
 * @param ts Object with toDate() method (e.g., Firestore Timestamp)
 * @returns Formatted string or '—'
 */
export function fmtTimestamp(ts: { toDate?: () => Date } | undefined | null): string {
  if (!ts || !ts.toDate) return '—';
  try {
    return ts.toDate().toLocaleDateString(AR_EG, { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return '—';
  }
}

/**
 * Formats an arbitrary stored date value as a short date in `ar-EG`.
 *
 * Unlike {@link fmtTimestamp}, this accepts EVERY shape a date arrives in — a
 * Firestore `Timestamp` (`.toDate()`), a JS `Date`, a legacy ISO string, or
 * missing — because Firestore documents written before a schema change can hold
 * any of them and a table cell renderer must never throw (a throw unmounts the
 * whole table). `ar-EG` is applied explicitly so the numeral system is a
 * property of the app rather than of whatever browser is running.
 *
 * @param value Timestamp-like, Date, ISO string, or nullish
 * @param fallback Rendered when the value is absent or unparseable
 */
export function arDate(value: unknown, fallback = '—'): string {
  const d = toDateSafe(value) ?? (typeof value === 'string' && value ? new Date(value) : null);
  if (!d || Number.isNaN(d.getTime())) return fallback;
  try {
    return d.toLocaleDateString(AR_EG, { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return fallback;
  }
}

/**
 * Formats an arbitrary stored date value as a date+time in `ar-EG`.
 *
 * Same accepted shapes and rationale as {@link arDate}.
 *
 * @param value Timestamp-like, Date, ISO string, or nullish
 * @param fallback Rendered when the value is absent or unparseable
 */
export function arDateTime(value: unknown, fallback = '—'): string {
  const d = toDateSafe(value) ?? (typeof value === 'string' && value ? new Date(value) : null);
  if (!d || Number.isNaN(d.getTime())) return fallback;
  try {
    return d.toLocaleString(AR_EG, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return fallback;
  }
}

/**
 * Formats a Timestamp-like object as datetime string in Arabic (Egypt) locale.
 * @param ts Object with toDate() method
 * @returns Formatted string or '—'
 */
export function fmtTimestampDateTime(ts: { toDate?: () => Date } | undefined | null): string {
  if (!ts || !ts.toDate) return '—';
  try {
    return ts.toDate().toLocaleString(AR_EG, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

/**
 * Safe number formatting with explicit locale for inline use where helpers aren't available.
 * @param n Number
 * @param opts Options
 */
export function toLocaleString(n: number | undefined | null, opts?: Intl.NumberFormatOptions): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return Number(n).toLocaleString(AR_EG, opts);
}

/**
 * Safe date formatting with explicit locale for inline use where helpers aren't available.
 * @param d Date
 * @param opts Options
 */
export function toLocaleDateString(d: Date | undefined | null, opts?: Intl.DateTimeFormatOptions): string {
  if (!d) return '—';
  try {
    return d.toLocaleDateString(AR_EG, opts);
  } catch {
    return '—';
  }
}