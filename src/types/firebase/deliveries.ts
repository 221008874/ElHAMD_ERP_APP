import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, DeliveryStatus, LineItem } from './common';
import type { BusinessDocumentAudit } from './business_document';

export interface Delivery extends Timestamps, BusinessDocumentAudit {
  id: string;
  deliveryNumber: string;
  salesOrderId: string;
  customerId: string;
  status: DeliveryStatus;
  items: LineItem[];
  deliveredBy: string;
  recipient?: string;
  deliveryAddress?: string;
  notes?: string;
  warehouseId: string;
  /** VAT share of this delivery (pro-rata of the order header tax by value). */
  taxTotal?: number;
  /** Shipment/dispatch info (set when the delivery ships). */
  carrier?: string;
  trackingNumber?: string;
  shippedBy?: string;
  shippedAt?: Timestamp;
  // -- Delivery Tracking (best practice: pick, pack, ship events) --
  /** Pick list ID associated with this delivery. */
  pickListId?: string;
  /** Picked by (user ID). */
  pickedBy?: string;
  pickedAt?: Timestamp;
  /** Packed by (user ID). */
  packedBy?: string;
  packedAt?: Timestamp;
  /** Lot numbers shipped in this delivery (for traceability). */
  shippedLotNumbers?: string[];
  /** Delivery attempt number (for re-delivery tracking). */
  attemptNumber?: number;
  /** Delivery confirmation signature/receipt reference. */
  receiptReference?: string;
}

export interface DeliveryCreate {
  salesOrderId: string;
  customerId: string;
  items: LineItem[];
  deliveredBy: string;
  recipient?: string;
  deliveryAddress?: string;
  notes?: string;
  warehouseId: string;
  carrier?: string;
  trackingNumber?: string;
}

export interface DeliveryUpdate {
  status?: DeliveryStatus;
  items?: LineItem[];
  deliveredBy?: string;
  recipient?: string;
  deliveryAddress?: string;
  notes?: string;
  carrier?: string;
  trackingNumber?: string;
  shippedBy?: string;
  shippedAt?: Timestamp;
}
