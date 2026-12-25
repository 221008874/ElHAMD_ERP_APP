import type { Timestamps, LineItem } from './common';
import type { BusinessDocumentAudit } from './business_document';
import type { Timestamp } from 'firebase/firestore';

/**
 * Customer Invoice status lifecycle:
 * - draft: created but not validated (can be edited)
 * - posted: validated and posted to AR (immutable, linked to journal entry)
 * - partially_paid: some payments applied
 * - paid: fully paid
 * - cancelled: voided
 * - overdue: past due date with balance > 0 (computed, not stored)
 */
export type CustomerInvoiceStatus =
  | 'draft'
  | 'posted'
  | 'partially_paid'
  | 'paid'
  | 'cancelled';

/**
 * A single line on a customer invoice.
 *
 * Extends the shared `LineItem` rather than re-declaring the same seven fields:
 * the invoice line had quietly diverged from every other document line (its own
 * copy of product/quantity/price fields), so a change to the shared shape never
 * reached it. Invoice-specific fields stay in the intersection.
 */
export type CustomerInvoiceLine = LineItem & {
  id: string;
  description?: string;
};

/**
 * Customer Invoice — the commercial document sent to customer requesting payment.
 * Mirrors SupplierInvoice but for AR (receivables).
 */
export interface CustomerInvoice extends Timestamps, BusinessDocumentAudit {
  id: string;
  /** Sequential invoice number (e.g., CIN-2026-0001) */
  invoiceNumber: string;
  /** Customer reference */
  customerId: string;
  customerName: string;
  customerTaxId?: string;
  /** Invoice date */
  invoiceDate: Timestamp;
  /** Due date based on payment terms */
  dueDate: Timestamp;
  /** Currency code */
  currency: string;
  /** Exchange rate to base currency */
  exchangeRate?: number;
  /** Payment terms (e.g., "Net 30") */
  paymentTerms?: string;
  /** Reference to Delivery */
  deliveryId?: string;
  deliveryNumber?: string;
  /** Reference to Sales Order */
  salesOrderId?: string;
  salesOrderNumber?: string;
  /** Invoice lines */
  lines: CustomerInvoiceLine[];
  /** Subtotal before tax/discount */
  subtotal: number;
  /** Total discount amount */
  discountTotal: number;
  /** Total tax amount */
  taxTotal: number;
  /** Invoice total (subtotal - discount + tax) */
  total: number;
  /** Amount paid so far */
  paidAmount: number;
  /** Remaining balance */
  balance: number;
  /** Status */
  status: CustomerInvoiceStatus;
  /** Posted journal entry reference */
  postedEntryId?: string;
  /** Notes */
  notes?: string;
  /** Cost-center dimension (from SO/delivery). */
  costCenterId?: string;
}

/** Data to create a new customer invoice (draft). */
export interface CustomerInvoiceCreate {
  customerId: string;
  invoiceDate: Date;
  dueDate: Date;
  currency?: string;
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
  paymentTerms?: string;
  deliveryId?: string;
  salesOrderId?: string;
  lines: Omit<CustomerInvoiceLine, 'id'>[];
  notes?: string;
  costCenterId?: string;
}

/** Data to update a draft customer invoice. */
export interface CustomerInvoiceUpdate {
  invoiceDate?: Date;
  dueDate?: Date;
  currency?: string;
  exchangeRate?: number;
  paymentTerms?: string;
  deliveryId?: string;
  salesOrderId?: string;
  lines?: Omit<CustomerInvoiceLine, 'id'>[];
  notes?: string;
  costCenterId?: string;
}

/** Customer Invoice list query params. */
export interface CustomerInvoiceListParams {
  cursor?: unknown;
  pageSize?: number;
  status?: CustomerInvoiceStatus;
  customerId?: string;
  deliveryId?: string;
  salesOrderId?: string;
  dateFrom?: Date;
  dateTo?: Date;
  search?: string;
}

/** AR Aging bucket. */
export interface ArAgingBucket {
  customerId: string;
  customerName: string;
  customerCode: string;
  current: number;       // Not yet due
  days1_30: number;      // 1-30 days overdue
  days31_60: number;     // 31-60 days overdue
  days61_90: number;     // 61-90 days overdue
  days90_plus: number;   // 90+ days overdue
  total: number;         // Total outstanding
}

/** Bucket key shared by the AR aging aggregate and its invoice-level detail. */
export type ArAgingBucketKey = 'current' | 'days1_30' | 'days31_60' | 'days61_90' | 'days90_plus';

/**
 * AR Aging invoice-level detail row (G05) — one posted/partially_paid
 * customer invoice with an outstanding balance, tagged with the same aging
 * bucket `getArAging` aggregates its balance into (same status filter,
 * same balance skip, same due-date banding).
 */
export interface ArAgingDetailRow {
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  dueDate: Date;
  /** ceil((asOf - due) / day); <= 0 means not yet due (current bucket). */
  daysOverdue: number;
  balance: number;
  currency: string;
  bucket: ArAgingBucketKey;
}

export interface CustomerCreditReservationEntry {
  amount: number;
  expiresAt: number;
}

export interface CustomerCreditReservation extends Omit<Timestamps, 'deletedAt'> {
  id: string;
  customerId: string;
  limit: number | null;
  reservedAmount: number;
  reservations: Record<string, CustomerCreditReservationEntry>;
  lastExposureAt: number;
  deletedAt: null;
}