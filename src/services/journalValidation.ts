/**
 * PHASE 4 — the journal-entry structural and accounting-integrity validators.
 *
 * These are the AUTHORITATIVE boundary for journal lines. They live in their own
 * module, deliberately not inside `JournalService`, for two reasons:
 *
 *  1. They are pure functions with no service state, so every write path can call
 *     them without importing a singleton.
 *  2. Several suites replace `JournalService` wholesale with `vi.mock`. A
 *     validator exported from the service would then be missing from the mock and
 *     `AccountingEventHandler` would fail at import time — correctness of the
 *     validator must not depend on which parts of the service a test doubles.
 *
 * `JournalService` re-exports `assertValidJournalLines` so existing importers and
 * callers keep one obvious entry point.
 *
 * ── Why the service and not `firestore.rules` ────────────────────────────────
 * The rules language has no way to iterate a list, so `validJournalEntryLines`
 * can only ever check `lines[0]`, cannot sum the lines to cross-check the header
 * totals, and cannot `get()` an account per line. Those are documented
 * limitations in firestore.rules (and pinned by the "KNOWN GAP" emulator test);
 * they are NOT approximated here. The rules remain the client-write boundary for
 * the permission, the status transition and the open-period gate; this module
 * owns line-level and arithmetic integrity, which is where the checks can
 * actually be correct.
 *
 * Precision: the balance test uses the project's existing convention
 * (JournalService already compared `Math.abs(totalDebit - totalCredit) > 0.005`)
 * so sub-cent currency rounding still posts. Non-finite amounts are rejected
 * explicitly, which the previous code did NOT do — `NaN > 0.005` is false, so a
 * line with a NaN amount passed the old balance check and poisoned every total.
 */
import type { JournalLine } from '../types/firebase/journal_entries';

/**
 * Validate every line of a journal entry and return the totals it implies.
 *
 * Rejects: an empty entry, a missing/blank `accountId`, `accountCode` or
 * `accountName` on ANY line, a non-string description, a non-finite or negative
 * debit/credit, an entry that debits and credits nothing, and an entry whose
 * debits and credits do not balance.
 */
export function assertValidJournalLines(
  lines: readonly Omit<JournalLine, 'id'>[] | readonly JournalLine[],
  context: string,
): { totalDebit: number; totalCredit: number } {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error(`Journal entry must contain at least one line (${context})`);
  }

  lines.forEach((line, idx) => {
    const at = `${context}: line ${idx + 1}`;
    if (line.accountId === undefined || line.accountId === null || String(line.accountId).trim() === '') {
      throw new Error(`Journal line is missing an accountId (${at})`);
    }
    if (typeof line.accountCode !== 'string' || line.accountCode.trim() === '') {
      throw new Error(`Journal line is missing an accountCode (${at})`);
    }
    if (typeof line.accountName !== 'string' || line.accountName.trim() === '') {
      throw new Error(`Journal line is missing an accountName (${at})`);
    }
    if (line.description !== undefined && typeof line.description !== 'string') {
      throw new Error(`Journal line description must be a string (${at})`);
    }
    for (const side of ['debit', 'credit'] as const) {
      const amount = line[side];
      if (typeof amount !== 'number' || !Number.isFinite(amount)) {
        throw new Error(`Journal line ${side} must be a finite number (${at})`);
      }
      if (amount < 0) {
        throw new Error(`Journal line ${side} cannot be negative (${at})`);
      }
    }
  });

  const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);
  if (!Number.isFinite(totalDebit) || !Number.isFinite(totalCredit)) {
    throw new Error(`Journal entry totals are not finite (${context})`);
  }
  // A balanced entry of all zeros passes every other check above: the lines are
  // present, the accounts are named, the amounts are finite and non-negative,
  // and debit equals credit. It would then post as a permanent, audit-logged
  // "posted" ledger row with a zero period movement in every affected account —
  // indistinguishable from a real posting to anyone reading the ledger, and it
  // makes a broken upstream cost resolution look like a successful one.
  //
  // The real hazard is a source document whose costs failed to resolve (a product
  // with no costPrice, an unconfigured account pair): the entry still balances,
  // so nothing else catches it. Refused here, never repaired.
  //
  // Same 0.005 precision as the balance test below, and deliberately a guard on
  // BOTH totals rather than on their difference: a genuinely zero-value posting
  // is not a representation this ledger needs, and `AccountingEventHandler`
  // already discards sub-0.005 lines for the same reason.
  if (totalDebit < 0.005 && totalCredit < 0.005) {
    throw new Error(
      `Journal entry must have a non-zero total: it debits and credits nothing (${context})`,
    );
  }
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(
      `Journal entry must balance: total debit must equal total credit (${context})`,
    );
  }
  return { totalDebit, totalCredit };
}

/**
 * The header totals a document carries must agree with its own lines.
 *
 * `createDraft`/`updateDraft` COMPUTE the totals from the lines, so they cannot
 * disagree there. `postEntry` re-checks, because between drafting and posting a
 * document can be altered by a direct client write, and a posted entry whose
 * header contradicts its lines would silently misstate every report and every
 * balance derived from it. Refused, never repaired.
 *
 * The header is checked for TYPE, not coerced: a numeric string such as `'100'`
 * is a wrong-typed total, not a total, and accepting it would let a malformed
 * document post and then read back as a number in every report.
 */
export function assertHeaderTotalsMatchLines(
  entry: { lines: readonly JournalLine[]; totalDebit: unknown; totalCredit: unknown },
  context: string,
): void {
  const { totalDebit, totalCredit } = assertValidJournalLines(entry.lines, context);
  if (typeof entry.totalDebit !== 'number' || typeof entry.totalCredit !== 'number') {
    throw new Error(`Journal entry header totals must be numbers (${context})`);
  }
  const headerDebit = entry.totalDebit;
  const headerCredit = entry.totalCredit;
  if (!Number.isFinite(headerDebit) || !Number.isFinite(headerCredit)) {
    throw new Error(`Journal entry header totals must be numbers (${context})`);
  }
  if (Math.abs(headerDebit - totalDebit) > 0.005 || Math.abs(headerCredit - totalCredit) > 0.005) {
    throw new Error(
      `Journal entry header totals do not match the sum of its lines (${context})`,
    );
  }
}
