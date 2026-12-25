/**
 * Posting-account guards — the AUTHORITATIVE boundary for "every account a
 * journal entry touches must be a real, postable, active, undeleted account".
 *
 * ── Why this module exists ──────────────────────────────────────────────────
 * `AssetService.getPostingAccounts` was the ONE place in the codebase that
 * resolved a set of account ids to validated `Account` rows before posting:
 * not-found, group, non-postable and inactive each refused with a distinct
 * `AccountingPostingError` reason. Four other posting services skipped it and
 * passed `accountingService.getById` results STRAIGHT into
 * `accountBalanceService.upsertBalances`:
 *
 *   - `CreditNoteService.postCreditNote`
 *   - `FxRevaluationService.run`
 *   - `PaymentService.postPayment`
 *   - `PayrollService.approveRun`
 *
 * A `null` in that array writes a balance row for an account that does not
 * exist. Every report reads journals rather than balances today, so the corruption
 * is invisible until the day a report does read `account_balances` — and it is
 * then unattributable.
 *
 * `firestore.rules` does not close this: `validJournalEntrySchema` →
 * `validJournalEntryLines` checks only that each line carries a non-empty
 * `accountId` string. `journalValidation.ts:17-25` documents this as a known,
 * accepted gap, and the "KNOWN GAP" emulator test pins it.
 *
 * ── Why the resolver is injected ────────────────────────────────────────────
 * The caller passes `accountingService.getById`. This module therefore has NO
 * runtime import of any service and cannot create an import cycle — the concern
 * that made `AccountBalanceService.reconcile` take journal entries as a
 * parameter instead of importing `JournalService`.
 */
import { AccountingPostingError } from '../types/errors';
import type { Account } from '../types/firebase/accounts';

/** Why an account was refused. Matches the reason codes already in use. */
export type PostingAccountRefusal = 'accountMissing' | 'accountNotPostable' | 'accountInactive';

function refuse(
  accountId: string,
  account: Account | null,
  context: string,
): void {
  if (!account) {
    throw new AccountingPostingError(
      `Account not found: ${accountId} (${context})`,
      'accountMissing',
    );
  }
  if (account.isGroup || !account.allowPosting) {
    throw new AccountingPostingError(
      `Account ${account.code} - ${account.name} is not a posting account (${context})`,
      'accountNotPostable',
    );
  }
  if (!account.isActive) {
    throw new AccountingPostingError(
      `Account ${account.code} - ${account.name} is not active (${context})`,
      'accountInactive',
    );
  }
  if (account.deletedAt != null) {
    throw new AccountingPostingError(
      `Account ${account.code} - ${account.name} is deleted (${context})`,
      'accountInactive',
    );
  }
  // A VALID account falls through every check above and simply returns —
  // `refuse` is invoked for every resolved account by `resolvePostingAccounts`,
  // so a "refuse everything" shape (as when this ended in an exhaustiveness
  // throw with no valid path) rejects every posting outright with
  // "could not be validated".
}

/**
 * Resolve every account id a posting touches and refuse any that is missing,
 * a group, non-postable, inactive or deleted.
 *
 * Deduplicates the ids first, so a balanced entry hitting the same account on
 * both sides is resolved once. Returns the resolved accounts aligned with
 * `accountIds` for callers that need a positional mapping.
 *
 * `context` is embedded in every message because the same missing account id
 * means something completely different per posting path (a credit note's
 * contra-revenue account versus a payroll expense account), and a bare
 * "Account not found: acc-9" is unactionable at 2am.
 */
export async function resolvePostingAccounts(
  accountIds: readonly string[],
  resolve: (accountId: string) => Promise<Account | null>,
  context: string,
): Promise<Account[]> {
  const unique = [...new Set(accountIds.filter((id) => typeof id === 'string' && id.trim() !== ''))];
  const resolved = await Promise.all(unique.map((id) => resolve(id)));
  resolved.forEach((account, index) => {
    const id = unique[index] as string;
    refuse(id, account ?? null, context);
  });
  return resolved as Account[];
}

/**
 * Same contract for an already-resolved array, for callers that fetched the
 * accounts with a different mechanism (e.g. inside an existing transaction).
 *
 * The `null`-in-the-array case is the one the four posting services actually
 * hit, so it is checked first and named explicitly.
 */
export function assertPostingAccounts(
  accounts: readonly (Account | null | undefined)[],
  accountIds: readonly string[],
  context: string,
): Account[] {
  accounts.forEach((account, index) => {
    const id = accountIds[index] ?? '(unknown)';
    refuse(id, account ?? null, context);
  });
  return accounts as Account[];
}

/**
 * Resolve the account ids referenced by a set of journal lines. Thin helper so
 * callers pass lines rather than re-deriving the id set themselves.
 */
export function accountIdsOfLines(
  lines: readonly { accountId: string }[],
): string[] {
  return [...new Set(lines.map((line) => line.accountId))];
}