import type { Account, AccountCategory } from '../types/firebase/accounts';

/**
 * The minimum an object must expose to be classified. Structurally satisfied by
 * `Account`, by a report row, and by anything else carrying an accountType.
 *
 * `accountType` tolerates `''`: a report row synthesised for a journal line
 * whose account no longer exists carries an empty type, and falls through to
 * the same default a missing account always took.
 */
export interface CategorisableAccount {
  accountType: Account['accountType'] | '';
  category?: AccountCategory;
}

/**
 * Resolve the financial-statement category of an account.
 *
 * Explicit `category` metadata always wins. When an account has none (a legacy
 * or user-created account), fall back to a sensible default derived from the
 * fundamental `accountType`, so the account is still classified correctly
 * WITHOUT relying on any account-code prefix convention.
 *
 * This is the single source of truth for classification: the accounting reports
 * and the opening-balance guard both use it, so a chart that is missing
 * metadata is classified identically everywhere.
 */
export function resolveAccountCategory(acc: CategorisableAccount): AccountCategory {
  if (acc.category) return acc.category;
  switch (acc.accountType) {
    case 'revenue': return 'revenue';
    case 'equity': return 'equity';
    case 'liability': return 'current_liability';
    case 'expense': return 'operating_expense';
    case 'asset':
    default:
      return 'current_asset';
  }
}

/**
 * The categories that appear on the Balance Sheet. An account in any other
 * category (revenue, cogs, operating/other expense) is reported on the Income
 * Statement, so it has no balance to carry forward from prior years.
 */
const BALANCE_SHEET_CATEGORIES: ReadonlySet<AccountCategory> = new Set<AccountCategory>([
  'current_asset',
  'non_current_asset',
  'accum_depreciation',
  'current_liability',
  'non_current_liability',
  'equity',
]);

export function isBalanceSheetCategory(category: AccountCategory): boolean {
  return BALANCE_SHEET_CATEGORIES.has(category);
}

/**
 * True when this account may legally hold an opening balance — i.e. it lands on
 * the Balance Sheet. Opening an income-statement account is always a mistake:
 * those balances start at zero and are earned during the year.
 */
export function canCarryOpeningBalance(acc: CategorisableAccount): boolean {
  return isBalanceSheetCategory(resolveAccountCategory(acc));
}