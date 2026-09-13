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
  costCenterId?: string;
  /** Blanket order this PO was released from, if any. */
  blanketOrderId?: string;
  /** RFQ this PO was awarded from, if any. Awarded prices are frozen on the PO. */
  rfqId?: string;
  /** Allowed over-receipt percent (0 = exact). Cumulative received may reach ordered * (1 + pct/100). */
  overReceiptTolerancePct?: number;
  /** True when the PO was closed with remaining backorder quantities (short-close). */
  shortClosed?: boolean;
  shortCloseReason?: string;
  shortClosedAt?: Timestamp;
  shortClosedBy?: string;
}

export interface PurchaseOrderCreate {
  supplierId: string;
  requisitionId?: string;
  blanketOrderId?: string;
  items: LineItem[];
  subtotal: number;
  tax: number;
  total: number;
  expectedDelivery?: Date;
  notes?: string;
  costCenterId?: string;
  overReceiptTolerancePct?: number;
}

/** Per-product backorder snapshot: ordered vs received vs remaining. */
export interface BackorderLine {
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  orderedQty: number;
  receivedQty: number;
  remainingQty: number;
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
  costCenterId?: string;
  overReceiptTolerancePct?: number;
  shortClosed?: boolean;
  shortCloseReason?: string;
  shortClosedAt?: Timestamp;
  shortClosedBy?: string;
}
