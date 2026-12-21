import type { Timestamps } from './common';
import type { BusinessDocumentAudit } from './business_document';
import type { Timestamp } from 'firebase/firestore';

/**
 * Payment method types.
 */
export type PaymentMethod =
  | 'cash'
  | 'bank_transfer'
  | 'check'
  | 'credit_card'
  | 'online'
  | 'other';

/**
 * Payment status lifecycle.
 */
export type PaymentStatus =
  | 'draft'
  | 'pending'
  | 'posted'
  | 'cleared'
  | 'bounced'
  | 'cancelled'
  | 'reversed';

/**
 * Payment direction.
 */
export type PaymentDirection = 'payable' | 'receivable';

/**
 * A payment allocation to a specific invoice/bill.
 */
export interface PaymentAllocation {
  invoiceId: string;
  invoiceNumber: string;
  counterpartyId: string;
  counterpartyName: string;
  amountAllocated: number;
  /** Currency of the invoice */
  invoiceCurrency: string;
  /** Exchange rate at time of allocation */
  exchangeRate?: number;
}

/**
 * Payment - outgoing (to supplier) or incoming (from customer).
 * Can allocate to multiple invoices.
 */
export interface Payment extends Timestamps, BusinessDocumentAudit {
  id: string;
  /** Sequential payment number (e.g., PY-2026-0001) */
  paymentNumber: string;
  /** Direction: payable (outgoing to supplier) or receivable (incoming from customer) */
  direction: PaymentDirection;
  /** Counterparty */
  counterpartyId: string;
  counterpartyName: string;
  counterpartyType: 'supplier' | 'customer';
  /** Payment date */
  paymentDate: Timestamp;
  /** Value date (when funds move) */
  valueDate?: Timestamp;
  /** Payment method */
  method: PaymentMethod;
  /** Bank/Cash account used */
  accountId: string;
  accountCode: string;
  accountName: string;
  /** Currency */
  currency: string;
  /** Exchange rate to base currency */
  exchangeRate?: number;
  /** Payment amount in payment currency */
  amount: number;
  /** Payment amount in base currency */
  baseAmount: number;
  /** Reference number (check #, transfer ref, etc.) */
  reference?: string;
  /** Description / memo */
  description?: string;
  /** Allocations to invoices */
  allocations: PaymentAllocation[];
  /** Total allocated amount (in payment currency) */
  totalAllocated: number;
  /** Unallocated amount */
  unallocatedAmount: number;
  /** Status */
  status: PaymentStatus;
  /** Posted journal entry reference */
  postedEntryId?: string;
  /** Cleared date (bank reconciliation) */
  clearedAt?: Timestamp;
  /** Cleared by */
  clearedBy?: string;
}

/** Data to create a new payment (draft). */
export interface PaymentCreate {
  direction: PaymentDirection;
  counterpartyId: string;
  paymentDate: Date;
  valueDate?: Date;
  method: PaymentMethod;
  accountId: string;
  currency: string;
  exchangeRate?: number;
  amount: number;
  reference?: string;
  description?: string;
  allocations: Omit<PaymentAllocation, 'invoiceCurrency'>[];
}

/** Data to update a draft payment. */
export interface PaymentUpdate {
  paymentDate?: Date;
  valueDate?: Date;
  method?: PaymentMethod;
  accountId?: string;
  currency?: string;
  exchangeRate?: number;
  amount?: number;
  reference?: string;
  description?: string;
  allocations?: Omit<PaymentAllocation, 'invoiceCurrency'>[];
}

/** Payment list query params. */
export interface PaymentListParams {
  cursor?: unknown;
  pageSize?: number;
  direction?: PaymentDirection;
  status?: PaymentStatus;
  counterpartyId?: string;
  method?: PaymentMethod;
  dateFrom?: Date;
  dateTo?: Date;
  search?: string;
}

/** Payment run / batch for bulk processing. */
export interface PaymentRun {
  id: string;
  runNumber: string;
  direction: PaymentDirection;
  paymentDate: Date;
  method: PaymentMethod;
  accountId: string;
  payments: string[]; // Payment IDs
  totalAmount: number;
  currency: string;
  status: 'draft' | 'submitted' | 'posted' | 'cancelled';
  createdBy: string;
  createdAt: Timestamp;
  postedAt?: Timestamp;
  postedBy?: string;
}