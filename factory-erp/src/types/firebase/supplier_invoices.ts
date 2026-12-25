import type { Timestamps, LineItem } from './common';
import type { BusinessDocumentAudit } from './business_document';
import type { Timestamp } from 'firebase/firestore';

/**
 * Supplier Invoice status lifecycle:
 * - draft: created but not validated
 * - matched: three-way match passed (PO ↔ GR ↔ Invoice)
 * - posted: journal entry created, liability recorded
 * - partially_paid: some payments applied
 * - paid: fully paid
 * - cancelled: voided
 */
export type SupplierInvoiceStatus =
  | 'draft'
  | 'matched'
  | 'posted'
  | 'partially_paid'
  | 'paid'
  | 'cancelled';

/**
 * Three-way match result for each line.
 */
export type MatchResult = 'matched' | 'price_variance' | 'qty_variance' | 'missing_gr' | 'mismatch' | 'pending';

/**
 * A single line on a supplier invoice.
 * Links to PO line (via productId + PO reference) and GR line.
 *
 * Extends the shared `LineItem` instead of re-declaring its fields; the
 * invoice-specific matching/reference fields live in the intersection.
 */
export type SupplierInvoiceLine = LineItem & {
  id: string;
  /** Tax amount for this line */
  taxAmount?: number;
  /**
   * Tax rate applied, PERCENT (0-100) — e.g. `15` for 15%, NOT `0.15`.
   *
   * The percent unit is fixed by three existing contracts, not by this comment:
   * `supplierInvoiceSchema` bounds it with `.max(100)`, the line form labels it
   * `الضريبة %` and stores the raw number, and the sales-side sibling
   * `common.ts` `LineItem.taxRate` is documented `(0-100)` and consumed as
   * `net * taxRate / 100` in `SalesService.getSalesLineAmounts`.
   *
   * KNOWN GAP: nothing reads this field. `InvoiceService` and
   * `AccountingEventHandler` both derive the tax from `taxAmount` only, so the
   * line form's tax input currently has no effect on the invoice total or the
   * VAT posting. Deriving `taxAmount` from this rate is a domain decision
   * (it would start booking VAT-input on invoices that post net today), so it is
   * deliberately not done here.
   */
  taxRate?: number;
  /** Reference to Purchase Order line (by productId + PO) */
  purchaseOrderId?: string;
  /** Reference to Goods Receipt line */
  goodsReceiptId?: string;
  /** Three-way match result */
  matchResult?: MatchResult;
  /** Variance details if not matched */
  varianceNotes?: string;
  /** Optional description */
  description?: string;
};

/**
 * Supplier Invoice - the financial document from supplier requesting payment.
 * Links to PO (commercial terms) and GR (physical receipt).
 */
export interface SupplierInvoice extends Timestamps, BusinessDocumentAudit {
  id: string;
  /** Sequential invoice number (e.g., SI-2026-0001) */
  invoiceNumber: string;
  /** Supplier's own invoice number */
  supplierInvoiceNumber: string;
  /** Supplier reference */
  supplierId: string;
  supplierName: string;
  /** Supplier's tax ID (denormalized) */
  supplierTaxId?: string;
  /** Invoice date (from supplier) */
  invoiceDate: Timestamp;
  /** Due date based on payment terms */
  dueDate: Timestamp;
  /** Currency code */
  currency: string;
  /** Exchange rate to base currency (if foreign currency) */
  exchangeRate?: number;
  /**
   * Base-currency amount this invoice's carrying value has ALREADY been
   * adjusted to by FX revaluation runs (cumulative, signed). The ledger holds
   * `balance x exchangeRate + revaluedBaseAmount`, so a later revaluation can
   * book only the movement since the previous run instead of re-translating
   * the original transaction. Maintained by FxRevaluationService in the same
   * transaction as the revaluation journal entry. Absent == 0.
   */
  revaluedBaseAmount?: number;
  /**
   * The `balance` the stored `revaluedBaseAmount` was computed for.
   *
   * The uplift is scaled by `balance / revaluedBalance` once the invoice is
   * partly settled, so the carrying value never credits an uplift on units
   * that no longer exist. Absent on invoices revalued before this field.
   */
  revaluedBalance?: number;
  /** Payment terms (e.g., "Net 30", "2/10 Net 30") */
  paymentTerms?: string;
  /** Reference Purchase Order */
  purchaseOrderId?: string;
  purchaseOrderNumber?: string;
  /** Reference Goods Receipts (can be multiple GRs per invoice) */
  goodsReceiptIds: string[];
  /** Invoice lines */
  lines: SupplierInvoiceLine[];
  /** Subtotal before tax */
  subtotal: number;
  /** Total tax amount */
  taxTotal: number;
  /** Invoice total (subtotal + tax) */
  total: number;
  /** Amount paid so far */
  paidAmount: number;
  /** Remaining balance */
  balance: number;
  /** Status */
  status: SupplierInvoiceStatus;
  /** Overall three-way match status */
  matchStatus?: 'fully_matched' | 'partial_match' | 'mismatch' | 'pending';
  /** Matching tolerance config used */
  matchTolerance?: {
    priceTolerancePct: number;
    qtyTolerancePct: number;
  };
  /** Notes */
  notes?: string;
  /** Posted journal entry reference */
  postedEntryId?: string;
  /** Cost-center dimension for reporting (from PO/GR). */
  costCenterId?: string;
}

/** Data to create a new supplier invoice (draft). */
export interface SupplierInvoiceCreate {
  supplierId: string;
  supplierInvoiceNumber: string;
  invoiceDate: Date;
  dueDate: Date;
  currency?: string;
  exchangeRate?: number;
  paymentTerms?: string;
  purchaseOrderId?: string;
  goodsReceiptIds: string[];
  lines: Omit<SupplierInvoiceLine, 'id'>[];
  notes?: string;
  costCenterId?: string;
}

/** Data to update a draft supplier invoice. */
export interface SupplierInvoiceUpdate {
  supplierInvoiceNumber?: string;
  invoiceDate?: Date;
  dueDate?: Date;
  currency?: string;
  exchangeRate?: number;
  paymentTerms?: string;
  purchaseOrderId?: string;
  goodsReceiptIds?: string[];
  lines?: Omit<SupplierInvoiceLine, 'id'>[];
  notes?: string;
  costCenterId?: string;
}

/** Three-way match result summary. */
export interface ThreeWayMatchResult {
  invoiceId: string;
  purchaseOrderId: string;
  goodsReceiptIds: string[];
  overallStatus: 'fully_matched' | 'partial_match' | 'mismatch' | 'pending';
  lineResults: Array<{
    lineId: string;
    productId: string;
    productCode: string;
    productName: string;
    poQty: number;
    grQty: number;
    invQty: number;
    poPrice: number;
    invPrice: number;
    matchResult: MatchResult;
    priceVariance?: number;
    qtyVariance?: number;
    notes?: string;
  }>;
  totalPriceVariance: number;
  totalQtyVariance: number;
  matchedAt: Timestamp;
  matchedBy: string;
}

/** Supplier Invoice list query params. */
export interface SupplierInvoiceListParams {
  cursor?: unknown;
  pageSize?: number;
  status?: SupplierInvoiceStatus;
  supplierId?: string;
  purchaseOrderId?: string;
  dateFrom?: Date;
  dateTo?: Date;
  search?: string;
}

/**
 * AP (Accounts Payable) aging bucket — outstanding supplier-invoice balance
 * for a single supplier, bucketed by how many days past the invoice due date
 * the balance is, evaluated against an as-of date (mirrors AR aging).
 */
export interface ApAgingBucket {
  supplierId: string;
  supplierName: string;
  /** Not yet due (as-of date on/before due date) */
  current: number;
  days1_30: number;
  days31_60: number;
  days61_90: number;
  days90_plus: number;
  /** Total outstanding balance */
  total: number;
}

/** Bucket key shared by the AP aging aggregate and its invoice-level detail. */
export type ApAgingBucketKey = 'current' | 'days1_30' | 'days31_60' | 'days61_90' | 'days90_plus';

/**
 * AP Aging invoice-level detail row (G05) — one posted/partially_paid
 * supplier invoice with an outstanding balance, tagged with the same aging
 * bucket `getApAging` aggregates its balance into (same status filter,
 * same balance skip, same due-date banding). Mirrors ArAgingDetailRow.
 */
export interface ApAgingDetailRow {
  invoiceId: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  dueDate: Date;
  /** ceil((asOf - due) / day); <= 0 means not yet due (current bucket). */
  daysOverdue: number;
  balance: number;
  currency: string;
  bucket: ApAgingBucketKey;
}