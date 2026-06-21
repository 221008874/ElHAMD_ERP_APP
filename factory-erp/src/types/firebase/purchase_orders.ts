import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, LineItem, PurchaseOrderStatus } from './common';

export interface PurchaseOrder extends Timestamps {
  id: string;
  poNumber: string;
  supplierId: string;
  requisitionId?: string;
  status: PurchaseOrderStatus;
  items: LineItem[];
  subtotal: number;
  tax: number;
  total: number;
  orderedBy: string;
  approvedBy?: string;
  approvedAt?: Timestamp;
  sentAt?: Timestamp;
  expectedDelivery?: Timestamp;
  notes?: string;
}

export interface PurchaseOrderCreate {
  supplierId: string;
  requisitionId?: string;
  items: LineItem[];
  subtotal: number;
  tax: number;
  total: number;
  expectedDelivery?: Date;
  notes?: string;
}

export interface PurchaseOrderUpdate {
  status?: PurchaseOrderStatus;
  items?: LineItem[];
  subtotal?: number;
  tax?: number;
  total?: number;
  approvedBy?: string;
  approvedAt?: Timestamp;
  sentAt?: Timestamp;
  expectedDelivery?: Timestamp;
  notes?: string;
}
