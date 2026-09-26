import type { Timestamp } from 'firebase/firestore';
import { COLLECTIONS } from '../../constants/collections';

/**
 * S1 — Business Document core contract.
 *
 * Target architecture:
 *
 *                 BUSINESS DOCUMENT
 *                        │
 *        ┌───────────────┼────────────────┐
 *        │               │                │
 *     Identity       Lifecycle        Audit Trail
 *
 * This module is the shared vocabulary for all three pillars. It is purely
 * additive: every field is optional so existing documents adopt it
 * incrementally without breaking stored data or tests.
 *
 * - Identity: document number + source reference + date + status.
 * - Lifecycle: Draft / Approved / Posted / Completed / Cancelled (+ Reversed).
 * - Audit Trail: who + when for every transition, why (cancel/reversal
 *   reason), and reversal linkage (reversalOfId / reversedById).
 */

// ── Identity ─────────────────────────────────────────────────────────────────

/**
 * Source-document linkage. Every transactional document records what caused
 * it (`sourceDocumentId/Type`) and may list follow-on documents
 * (`relatedDocumentIds`) so the DOCUMENT CHAIN layer can traverse both ways.
 */
export interface BusinessDocumentRef {
  /** Id of the document that caused this one (e.g. PO → GR). */
  sourceDocumentId?: string | null;
  /** Machine type of the source document (e.g. `purchase_order`). */
  sourceDocumentType?: string | null;
  /** Follow-on / sibling documents (e.g. GR → invoice ids). Maintained by
   *  the originating service; never required for reads. */
  relatedDocumentIds?: string[];
}

// ── Lifecycle ────────────────────────────────────────────────────────────────

/**
 * Terminal lifecycle states: a document in one of these states must NOT be
 * modified through generic edits. Further movement happens only via the
 * domain flow (payment application, reversal, cancellation with reason).
 *
 * Note `approved` is deliberately NOT terminal — an approved PO/SO still
 * moves (send / receive / deliver). `matched` is not terminal either.
 */
export const TERMINAL_DOCUMENT_STATUSES: ReadonlySet<string> = new Set([
  'posted',
  'completed',
  'cancelled',
  'reversed',
  'paid',
  'expired',
  'converted',
]);

/** True when `status` locks the document against generic modification. */
export function isTerminalDocumentStatus(status?: string | null): boolean {
  if (!status) return false;
  return TERMINAL_DOCUMENT_STATUSES.has(status);
}

/**
 * Guard for generic edit paths (forms, `updateWithAudit`). Throws when the
 * document sits in a terminal state. Domain transitions (applyPayment,
 * posting, reversal, cancellation) bypass this guard intentionally — they
 * carry their own status checks and audit entries.
 */
export function assertDocumentMutable(status?: string | null, docLabel = 'Document'): void {
  if (isTerminalDocumentStatus(status)) {
    throw new Error(
      `${docLabel} is already ${status}; it cannot be modified. Use the reversal/cancellation flow instead.`,
    );
  }
}

// ── Audit Trail ──────────────────────────────────────────────────────────────

/**
 * Who + when + why for every lifecycle transition. Adopt incrementally:
 * services stamp the fields they own (e.g. postGoodsReceipt stamps
 * postedBy/postedAt); unset fields simply mean "not yet transitioned".
 */
export interface BusinessDocumentAudit {
  /** Last generic editor (complements `updatedAt` from Timestamps). */
  updatedBy?: string | null;
  approvedBy?: string | null;
  approvedAt?: Timestamp;
  postedBy?: string | null;
  postedAt?: Timestamp;
  completedBy?: string | null;
  completedAt?: Timestamp;
  cancelledBy?: string | null;
  cancelledAt?: Timestamp;
  /** Why the document was cancelled (required by the integrity principle). */
  cancelReason?: string;
  reversedBy?: string | null;
  reversedAt?: Timestamp;
  /** Id of the document this one reverses (for reversal documents). */
  reversalOfId?: string | null;
  /** Id of the document that reversed this one. */
  reversedById?: string | null;
  /** Why the reversal was issued. */
  reversalReason?: string;
  bouncedBy?: string | null;
  bouncedAt?: Timestamp;
  bounceReason?: string;
}

/**
 * Full Business Document contract: identity + lifecycle state + audit trail.
 * Concrete documents keep their own `status` unions and line shapes; they
 * intersect this interface to inherit the governance vocabulary, e.g.
 * `interface PurchaseOrder extends Timestamps, BusinessDocumentAudit { … }`.
 */
export interface BusinessDocument extends BusinessDocumentRef, BusinessDocumentAudit {
  id: string;
}

// ── No-hard-delete guard ─────────────────────────────────────────────────────

/**
 * Collections whose documents are business records governed by a status
 * machine. They must NEVER be physically deleted: lifecycle ends in
 * cancel / reverse / close, and history is preserved. Master data
 * (products, suppliers, …) is intentionally NOT in this set.
 */
export const TRANSACTIONAL_COLLECTIONS: ReadonlySet<string> = new Set([
  COLLECTIONS.PURCHASE_REQUISITIONS,
  COLLECTIONS.PURCHASE_ORDERS,
  COLLECTIONS.GOODS_RECEIPTS,
  COLLECTIONS.PURCHASE_RETURNS,
  COLLECTIONS.QUOTATIONS,
  COLLECTIONS.SALES_ORDERS,
  COLLECTIONS.DELIVERIES,
  COLLECTIONS.SALES_RETURNS,
  COLLECTIONS.SUPPLIER_INVOICES,
  COLLECTIONS.CUSTOMER_INVOICES,
  COLLECTIONS.PAYMENTS,
  COLLECTIONS.CREDIT_NOTES,
  COLLECTIONS.JOURNAL_ENTRIES,
  COLLECTIONS.STOCK_TRANSFERS,
  COLLECTIONS.STOCK_MOVEMENTS,
  COLLECTIONS.STOCKTAKES,
  COLLECTIONS.PRODUCTION_ORDERS,
  COLLECTIONS.QUALITY_INSPECTIONS,
  COLLECTIONS.NCRS,
  COLLECTIONS.CAPAS,
  COLLECTIONS.MAINTENANCE_WORK_ORDERS,
  COLLECTIONS.DEPRECIATION_RUNS,
  COLLECTIONS.DUNNING_NOTICES,
  COLLECTIONS.PICK_LISTS,
  COLLECTIONS.BLANKET_ORDERS,
  COLLECTIONS.DOCUMENTS,
]);

/** True when `collectionName` holds transactional business documents. */
export function isTransactionalCollection(collectionName: string): boolean {
  return TRANSACTIONAL_COLLECTIONS.has(collectionName);
}

/**
 * Guard against physical deletion of business documents. Throws when the
 * collection is transactional — callers must use cancel / reverse / close
 * flows (which preserve history) instead of `delete()`.
 */
export function assertHardDeleteForbidden(collectionName: string, docLabel = 'Document'): void {
  if (isTransactionalCollection(collectionName)) {
    throw new Error(
      `${docLabel} lives in transactional collection "${collectionName}" and must never be physically deleted. Use the cancellation/reversal flow instead.`,
    );
  }
}
