import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, OrderStatus, LineItem } from './common';
import type { BusinessDocumentAudit } from './business_document';

export interface SalesOrder extends Timestamps, BusinessDocumentAudit {
  id: string;
  soNumber: string;
  customerId: string;
  quotationId?: string;
  status: OrderStatus;
  items: LineItem[];
  subtotal: number;
  discountTotal?: number;
  tax: number;
  total: number;
  orderedBy: string;
  approvedBy?: string;
  approvedAt?: Timestamp;
  warehouseId?: string;
  deliveryDate?: Timestamp;
  notes?: string;
  costCenterId?: string;
  /** True when the order was closed with undelivered remainders (short-close). */
  shortClosed?: boolean;
  shortCloseReason?: string;
  shortClosedAt?: Timestamp;
  shortClosedBy?: string;
}

/** Per-line delivery snapshot: ordered vs delivered vs remaining. */
export interface SalesOrderBackorder {
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  orderedQty: number;
  deliveredQty: number;
  remainingQty: number;
}

export interface SalesOrderCreate {
  customerId: string;
  quotationId?: string;
  items: LineItem[];
  subtotal: number;
  discountTotal?: number;
  tax: number;
  total: number;
  warehouseId?: string;
  deliveryDate?: Date;
  notes?: string;
  costCenterId?: string;
}

export interface SalesOrderUpdate {
  status?: OrderStatus;
  items?: LineItem[];
  subtotal?: number;
  discountTotal?: number;
  tax?: number;
  total?: number;
  approvedBy?: string;
  approvedAt?: Timestamp;
  deliveryDate?: Timestamp;
  notes?: string;
  costCenterId?: string;
}
