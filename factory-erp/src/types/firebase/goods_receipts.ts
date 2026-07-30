import type { Timestamps, LineItem, GoodsReceiptStatus } from './common';
import type { Timestamp } from 'firebase/firestore';

export interface GoodsReceipt extends Timestamps {
  id: string;
  grNumber: string;
  purchaseOrderId: string;
  warehouseId: string;
  receivedBy: string;
  status: GoodsReceiptStatus;
  items: LineItem[];
  notes?: string;
  postedAt?: Timestamp;
}

export interface GoodsReceiptCreate {
  purchaseOrderId: string;
  warehouseId: string;
  receivedBy: string;
  items: LineItem[];
  notes?: string;
}

export interface GoodsReceiptUpdate {
  status?: GoodsReceiptStatus;
  items?: LineItem[];
  notes?: string;
  postedAt?: Timestamp;
}
