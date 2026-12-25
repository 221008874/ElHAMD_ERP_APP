import type { Timestamps } from './common';
import type { BusinessDocumentAudit } from './business_document';
import type { Timestamp } from 'firebase/firestore';

/**
 * Journal Entry status lifecycle:
 * - draft: created but not posted (can be edited)
 * - posted: balanced and posted to GL (immutable)
 * - reversed: a reversing entry was created (original remains posted)
 */
export type JournalEntryStatus = 'draft' | 'posted' | 'reversed';

/**
 * Source module that originated the journal entry.
 * Used for audit trail and filtering.
 */
export type JournalSourceModule =
  | 'procurement'
  | 'sales'
  | 'inventory'
  | 'production'
  | 'assets'
  | 'hr'
  | 'manual';

/**
 * A single line in a journal entry.
 * Must reference a valid posting account (allowPosting: true, !isGroup).
 */
export interface JournalLine {
  /** Unique line identifier within the entry. */
  id: string;
  /** Reference to Chart of Accounts account ID. */
  accountId: string;
  /** Denormalized account code for readability. */
  accountCode: string;
  /** Denormalized account name for readability. */
  accountName: string;
  /** Debit amount in entry currency. */
  debit: number;
  /** Credit amount in entry currency. */
  credit: number;
  /** Optional description for this specific line. */
  description?: string;
  /** Optional dimension tags for reporting (cost center, project, etc.). */
  dimensions?: Record<string, string>;
}

/**
 * A journal entry representing a balanced double-entry posting.
 * All amounts in the entry currency (from AccountingSettings.currency).
 */
export interface JournalEntry extends Timestamps, BusinessDocumentAudit {
  id: string;
  /** Sequential entry number (per fiscal year or global). */
  entryNumber: string;
  /** Date of the entry (when the economic event occurred). */
  entryDate: Timestamp;
  /** Status of the entry. */
  status: JournalEntryStatus;
  /** Module that originated this entry. */
  sourceModule: JournalSourceModule;
  /** Reference to the source document (e.g., GR number, SO number). */
  sourceDocumentId: string;
  /** Type of source document. */
  sourceDocumentType: string;
  /** Human-readable description of the entry. */
  description: string;
  /** Currency code (from AccountingSettings at time of posting). Always the
   *  base currency: the ledger is single-currency, so a foreign source document
   *  is converted to base at its transaction-time rate BEFORE posting. */
  currency: string;
  /**
   * The currency the SOURCE document was denominated in, when it was not the
   * base currency. Undefined for a base-currency entry.
   *
   * The foreign amount itself is never lost: it stays on the source document
   * (e.g. `SupplierInvoice.total`), and together with `exchangeRate` this pair
   * records exactly how the base figures on `lines` were derived. It is what
   * lets `AccountingReportService.getFxExposure` compute the SUBSEQUENT
   * unrealized difference at a later rate, instead of revaluing the original
   * transaction a second time.
   */
  foreignCurrency?: string;
  /** Base-currency amount per one unit of `foreignCurrency`, at posting time. */
  exchangeRate?: number;
  /** Journal lines - must balance (sum debit === sum credit). */
  lines: JournalLine[];
  /** Total debit amount (denormalized for quick display). */
  totalDebit: number;
  /** Total credit amount (denormalized for quick display). */
  totalCredit: number;
  /** Fiscal period that this entry belongs to (set on posting). */
  periodId?: string;
  /** ID of the reversing entry (if this entry was reversed). */
  reversedByEntryId?: string;
  /**
   * CUMULATIVE value already offset against this entry by `partial` slice
   * reversals (purchase-receipt accruals only).
   *
   * A goods receipt accrues once but can be settled by SEVERAL supplier
   * invoices, so a single `reversedByEntryId` cannot express "half released".
   * This counter is the release ledger for that flow, and it is read AND
   * written inside the caller's transaction, so two invoices racing for the
   * same accrual contend on this one document instead of each computing a
   * release from a stale pre-transaction read.
   *
   * ABSENT means "not a slice-reversed entry": a legacy accrual reversed the
   * old way is fully released, and anything else is fully unreleased. Never
   * default it to 0 for an already-reversed entry — see `journalReversedAmount`.
   */
  reversedAmount?: number;
  /**
   * Per-product release state for a PURCHASE-RECEIPT accrual, keyed by
   * `productId`. The quantity dimension of the same release that
   * `reversedAmount` measures in value.
   *
   * Quantity decides WHICH slice is released; this accrual's own per-product
   * value decides what that slice is WORTH. Deriving value from the journal
   * rather than from the invoice's price is what keeps a mixed-cost receipt
   * exact: with P at 10/unit and Q at 30/unit, releasing 4 of P and 6 of Q is
   * 40 + 180, not a proportional share of the invoice total.
   *
   * It lives on the accrual rather than in a separate collection so it is read
   * and written in the SAME transaction as the reversal it authorises —
   * competing invoices contend on this one document, and the release cannot be
   * recorded after the fact.
   *
   * ABSENT means the entry predates quantity-precise release; derive the
   * initial released state from `reversedAmount`/`reversedByEntryId` rather
   * than assuming zero.
   *
   * Releasable quantity is `receivedQty - returnedQty - releasedQty`. A unit
   * that went back to the supplier is not available to invoice, and a unit
   * already invoiced is not available again, so both are subtracted from the
   * same pool. `returnedQty` is absent on entries written before returns
   * participated, and then reads as 0 — the accrual VALUE cap in
   * `accrualReversalValueForGr` still prevents releasing value a return already
   * released, so an un-recorded legacy return cannot cause a financial
   * over-release.
   */
  productRelease?: Record<string, {
    receivedQty: number;
    releasedQty: number;
    returnedQty?: number;
    accrualValue: number;
  }>;
  /** ID of the entry this entry reverses (if this is a reversal). */
  reversesEntryId?: string;
}

/** Data needed to create a new journal entry (draft). */
export interface JournalEntryCreate {
  entryDate: Date;
  sourceModule: JournalSourceModule;
  sourceDocumentId: string;
  sourceDocumentType: string;
  description: string;
  lines: Omit<JournalLine, 'id'>[];
}

/** Data for updating a draft journal entry. */
export interface JournalEntryUpdate {
  entryDate?: Date;
  description?: string;
  lines?: Omit<JournalLine, 'id'>[];
}

/**
 * One row of an opening-balance grid.
 *
 * `amount` is SIGNED and single-sided, which is how an accountant states an
 * opening balance: one figure per account, positive = debit (مدين), negative =
 * credit (دائن). `JournalService.createOpeningDraft` expands each row into
 * exactly one journal line, so a row can never carry a debit AND a credit.
 */
export interface OpeningEntryLine {
  accountId: string;
  /** Signed: positive = debit, negative = credit. Zero rows are discarded. */
  amount: number;
}

/** Data needed to open the books with an opening-balance entry. */
export interface OpeningEntryCreate {
  entryDate: Date;
  description: string;
  lines: OpeningEntryLine[];
}

/** Result of posting a journal entry. */
export interface JournalEntryPostResult {
  entry: JournalEntry;
  /** Updated accounts with new running balances (if tracked). */
  affectedAccounts: Array<{ accountId: string; accountCode: string; debit: number; credit: number }>;
}