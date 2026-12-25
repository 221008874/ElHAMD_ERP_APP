import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, SalesOrderStatus, LineItem } from './common';
import type { BusinessDocumentAudit } from './business_document';

export interface SalesOrder extends Timestamps, BusinessDocumentAudit {
  id: string;
  soNumber: string;
  customerId: string;
  quotationId?: string;
  status: SalesOrderStatus;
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
  /**
   * Cumulative delivered quantity per product, maintained atomically with the
   * order status when a delivery completes. Persisting it makes concurrent
   * completions merge on the order document instead of each computing from a
   * stale snapshot.
   */
  deliveredByProduct?: Record<string, number>;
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
  status?: SalesOrderStatus;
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
