import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, LineItem } from './common';

export type SalesReturnStatus = 'draft' | 'posted' | 'cancelled';

export interface SalesReturn extends Timestamps {
  id: string;
  returnNumber: string;
  salesOrderId?: string;
  /** Completed delivery this return is taken from (quantity guard source). */
  deliveryId: string;
  warehouseId: string;
  customerId: string;
  status: SalesReturnStatus;
  items: LineItem[];
  reason: string;
  returnedBy: string;
  /** VAT share of this return (pro-rata of the delivery VAT by returned value). */
  taxTotal?: number;
  /** Linked customer NCR (optional, traceability only — disposition stays manual). */
  ncrId?: string;
  ncrNumber?: string;
  postedAt?: Timestamp;
  postedEntryId?: string;
}

export interface SalesReturnCreate {
  salesOrderId?: string;
  deliveryId: string;
  warehouseId: string;
  items: LineItem[];
  reason: string;
  ncrId?: string;
}

export interface SalesReturnUpdate {
  status?: SalesReturnStatus;
  items?: LineItem[];
  reason?: string;
  postedAt?: Timestamp;
  postedEntryId?: string;
}
