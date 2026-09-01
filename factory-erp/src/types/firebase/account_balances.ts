import type { Timestamps } from './common';

/**
 * Denormalized (cached) account balance for a fiscal period.
 *
 * This is NOT the source of truth. The authoritative ledger is the
 * journal_entries collection; reports derive balances directly from
 * posted journal lines. account_balances is a denormalized cache that
 * mirrors those movements so callers that need a quick per-period
 * balance can avoid re-scanning journal lines. It is updated atomically
 * (inside the same Firestore transaction) whenever a journal entry is
 * posted or reversed, and is expected to reconcile with the journals.
 */
export interface AccountBalance extends Timestamps {
  /** Composite key: "${accountId}_${periodId}" */
  id: string;
  /** Reference to Chart of Accounts account */
  accountId: string;
  /** Denormalized account code */
  accountCode: string;
  /** Denormalized account name */
  accountName: string;
  /** Reference to the fiscal period */
  periodId: string;
  /** Opening balance carried forward from prior period */
  openingDebit: number;
  openingCredit: number;
  /** Movement during this period (incremented on each post) */
  periodDebit: number;
  periodCredit: number;
  /** Closing = opening + period movement */
  closingDebit: number;
  closingCredit: number;
  /** Net balance: closingDebit - closingCredit */
  netBalance: number;
  /** Which side the balance sits on */
  balanceSide: 'debit' | 'credit';
}
