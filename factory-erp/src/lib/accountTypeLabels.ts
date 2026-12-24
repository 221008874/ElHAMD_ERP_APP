/**
 * The five fundamental account types and their Arabic names.
 *
 * This lives in `lib` because it is shared vocabulary, not a form detail: the
 * accounting schema validates the enum, the account form renders the options,
 * the report components label the columns, and the select-option builders show
 * it as an account's secondary line. Keeping it in the accounting module meant
 * `lib/selectLabels` either duplicated the strings or rendered the raw English
 * enum (`asset`) inside an Arabic dropdown.
 *
 * `modules/accounting/schemas/accountSchema` re-exports these, so every
 * existing import keeps working unchanged.
 */

export type AccountTypeValue = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export const accountTypeLabels: Record<AccountTypeValue, string> = {
  asset: 'الأصول',
  liability: 'الخصوم',
  equity: 'حقوق الملكية',
  revenue: 'الإيرادات',
  expense: 'المصروفات',
};

export const accountTypeOptions: Array<{ value: AccountTypeValue; label: string }> = (
  Object.keys(accountTypeLabels) as AccountTypeValue[]
).map((value) => ({ value, label: accountTypeLabels[value] }));

/**
 * Arabic name for a stored account type, or the raw value when it is not one
 * of the five known types (an unknown value must stay visible, not vanish).
 */
export function accountTypeLabel(value: string | undefined | null): string {
  if (!value) return '';
  return accountTypeLabels[value as AccountTypeValue] ?? value;
}
