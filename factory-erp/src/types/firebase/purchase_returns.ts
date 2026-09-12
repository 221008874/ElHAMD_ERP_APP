import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, LineItem } from './common';

export type PurchaseReturnStatus = 'draft' | 'posted' | 'cancelled';

export interface PurchaseReturn extends Timestamps {
  id: string;
  returnNumber: string;
  purchaseOrderId: string;
  /** Posted GR this return is taken from (quantity guard source). */
  goodsReceiptId: string;
  warehouseId: string;
  supplierId: string;
  status: PurchaseReturnStatus;
  items: LineItem[];
  reason: string;
  returnedBy: string;
  postedAt?: Timestamp;
  postedEntryId?: string;
}

export interface PurchaseReturnCreate {
  purchaseOrderId: string;
  goodsReceiptId: string;
  warehouseId: string;
  items: LineItem[];
  reason: string;
}

export interface PurchaseReturnUpdate {
  status?: PurchaseReturnStatus;
  items?: LineItem[];
  reason?: string;
  postedAt?: Timestamp;
  postedEntryId?: string;
}
