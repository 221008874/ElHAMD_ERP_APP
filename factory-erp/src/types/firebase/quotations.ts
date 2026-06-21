import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, DocumentStatus, LineItem } from './common';

export interface Quotation extends Timestamps {
  id: string;
  quoteNumber: string;
  customerId: string;
  validUntil: Timestamp;
  status: DocumentStatus;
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
  status?: DocumentStatus;
  items?: LineItem[];
  subtotal?: number;
  tax?: number;
  total?: number;
  notes?: string;
}
