import type { RegisterOptions } from 'react-hook-form';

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