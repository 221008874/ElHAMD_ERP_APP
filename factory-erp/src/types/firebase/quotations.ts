import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, LineItem } from './common';

export type QuotationStatus = 'draft' | 'approved';

export interface Quotation extends Timestamps {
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
