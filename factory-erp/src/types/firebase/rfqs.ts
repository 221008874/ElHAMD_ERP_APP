import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export type RfqStatus = 'draft' | 'sent' | 'awarded' | 'cancelled';

export interface RfqLine {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unit: string;
}

export interface RfqQuoteLine {
  productId: string;
  unitPrice: number;
}

export interface RfqQuote {
  supplierId: string;
  supplierName?: string;
  lines: RfqQuoteLine[];
  validTo?: Timestamp;
  notes?: string;
  submittedAt?: Timestamp;
}

export interface Rfq extends Timestamps {
  id: string;
  rfqNumber: string;
  lines: RfqLine[];
  supplierIds: string[];
  quotes: RfqQuote[];
  status: RfqStatus;
  deadline?: Timestamp;
  notes?: string;
  createdBy: string;
  awardedSupplierId?: string;
  awardedAt?: Timestamp;
  awardedPurchaseOrderId?: string;
}

export interface RfqCreate {
  lines: RfqLine[];
  supplierIds: string[];
  deadline?: Date;
  notes?: string;
}

export interface RfqQuoteInput {
  supplierId: string;
  lines: RfqQuoteLine[];
  validTo?: Date;
  notes?: string;
}
