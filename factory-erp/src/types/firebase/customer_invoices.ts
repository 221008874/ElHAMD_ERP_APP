import type { Timestamps } from './common';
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
 */
export interface CustomerInvoiceLine {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;        // quantity × unitPrice
  taxAmount?: number;
  taxRate?: number;
  discountAmount?: number;
  discountRate?: number;
  description?: string;
}

/**
 * Customer Invoice — the commercial document sent to customer requesting payment.
 * Mirrors SupplierInvoice but for AR (receivables).
 */
export interface CustomerInvoice extends Timestamps {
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