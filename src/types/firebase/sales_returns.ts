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
  /**
   * Return credit (revenue + VAT reversed) that no open customer invoice could
   * absorb when the return was posted. The GL AR carries it as a credit, so it
   * must be settled by a refund or a credit note.
   */
  unappliedCredit?: number;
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

export type DeliveryReturnEntryStatus = 'reserved' | 'returned' | 'released';

export interface DeliveryReturnProductBalance {
  productId: string;
  originalQuantity: number;
  returnableQuantity: number;
  reservedQuantity: number;
  returnedQuantity: number;
}

export interface DeliveryReturnLotBalance {
  lotId: string;
  lotNumber: string;
  productId: string;
  originalQuantity: number;
  returnableQuantity: number;
  reservedQuantity: number;
  returnedQuantity: number;
}

export interface DeliveryReturnSerialBalance {
  serialNumberId: string;
  serialNumber: string;
  productId: string;
  originalQuantity: number;
  returnableQuantity: number;
  reservedQuantity: number;
  returnedQuantity: number;
}

export interface DeliveryReturnEntryItem {
  lineIndex: number;
  productId: string;
  quantity: number;
  lotAllocations: Array<{ lotId: string; quantity: number }>;
  serialNumberIds: string[];
}

export interface DeliveryReturnLedgerEntry {
  returnId: string;
  returnNumber: string;
  status: DeliveryReturnEntryStatus;
  items: DeliveryReturnEntryItem[];
}

export interface DeliveryReturnLedger extends Timestamps {
  id: string;
  deliveryId: string;
  warehouseId: string;
  productBalances: DeliveryReturnProductBalance[];
  lotBalances: DeliveryReturnLotBalance[];
  serialBalances: DeliveryReturnSerialBalance[];
  entries: DeliveryReturnLedgerEntry[];
}

export type DeliveryReturnLedgerState = Omit<DeliveryReturnLedger, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'>;
