import type { Timestamps } from './common';

/**
 * Denormalized account balance for a fiscal period.
 *
 * Updated atomically when a journal entry is posted.
 * Used by reports (Trial Balance, GL, BS, IS) to avoid
 * scanning all journal lines every time.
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
