import type { RegisterOptions } from 'react-hook-form';

/** Convert a Date, Firestore Timestamp, or null/undefined to a YYYY-MM-DD string for <input type="date">. */
export function toInputDate(value: unknown): string {
  if (!value) return '';
  const d = value instanceof Date ? value : typeof value === 'object' && value !== null && 'toDate' in value ? (value as { toDate(): Date }).toDate() : new Date(value as string | number);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** RHF setValueAs transform for date inputs backed by zod `z.date()`.
 * Converts the input's `YYYY-MM-DD` string to a local Date, so the DOM input
 * always holds a parseable value while form state stays a `Date`.
 * Empty input -> undefined (so required `z.date()` fails with the Arabic message). */
export function dateValue(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value === '') return undefined;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Pass as the register options object to make a field date-safe under `z.date()`. */
export const registerDate = {
  setValueAs: dateValue,
} satisfies RegisterOptions;

/**
 * RHF setValueAs transform for numeric inputs backed by zod `z.number()`.
 * - Empty string -> undefined (required fields then fail zod with the Arabic base message,
 *   optional fields stay valid).
 * - Valid numeric strings -> number.
 * - Never produces NaN in form state, which avoids the browser
 *   "The specified value 'NaN' cannot be parsed" warning when RHF re-syncs the input.
 */
export function numericValue(value: unknown): number | undefined {
  if (value === '' || value === null || value === undefined) return undefined;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** Pass as the register options object to make a field numeric & NaN-safe. */
export const registerNumber = {
  setValueAs: numericValue,
} satisfies RegisterOptions;