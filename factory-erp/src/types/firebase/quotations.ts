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
  notes?: string;
}

export interface QuotationUpdate {
  status?: QuotationStatus;
  items?: LineItem[];
  subtotal?: number;
  tax?: number;
  total?: number;
  notes?: string;
}
