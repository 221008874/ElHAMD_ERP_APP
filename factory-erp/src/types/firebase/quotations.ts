import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, LineItem } from './common';
import type { BusinessDocumentAudit } from './business_document';

export type QuotationStatus = 'draft' | 'approved' | 'converted' | 'expired' | 'cancelled';

export interface Quotation extends Timestamps, BusinessDocumentAudit {
  id: string;
  quoteNumber: string;
  customerId: string;
  validUntil: Timestamp;
  status: QuotationStatus;
  items: LineItem[];
  subtotal: number;
  /** Sum of per-line discounts (0 for pre-G03 documents). */
  discountTotal?: number;
  tax: number;
  total: number;
  createdBy: string;
  salesOrderId?: string;
  salesOrderNumber?: string;
  convertedBy?: string;
  convertedAt?: Timestamp;
  notes?: string;
}

export interface QuotationCreate {
  customerId: string;
  validUntil: Date;
  items: LineItem[];
  subtotal: number;
  tax: number;
  total: number;
  /** Accepted but recomputed by the service; pass-through for SO conversion. */
  discountTotal?: number;
  notes?: string;
}

export interface QuotationUpdate {
  status?: QuotationStatus;
  items?: LineItem[];
  subtotal?: number;
  discountTotal?: number;
  tax?: number;
  total?: number;
  notes?: string;
}
