import type { Timestamp } from 'firebase/firestore';

export interface Timestamps {
  createdAt: Timestamp;
  updatedAt: Timestamp;
  deletedAt?: Timestamp;
  createdBy?: string | null;
  /**
   * S1b — last editor (user id). Stamped by `updateWithAudit` on every
   * audited edit so the Audit Trail answers "who" without joining audit
   * logs. Optional so pre-S1b documents keep working.
   */
  updatedBy?: string | null;
}

export type Status = 'active' | 'inactive' | 'draft' | 'archived';

export type OrderStatus = 'draft' | 'pending' | 'approved' | 'processing' | 'partially_delivered' | 'partially_completed' | 'shipped' | 'completed' | 'cancelled';

export type TransferStatus = 'draft' | 'approved' | 'completed' | 'cancelled';

export type RequisitionStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled';

export type PurchaseOrderStatus = 'draft' | 'approved' | 'sent' | 'partially_received' | 'completed' | 'cancelled';

export type GoodsReceiptStatus = 'draft' | 'received' | 'posted' | 'cancelled';

export type InventoryMovementType = 'in' | 'out' | 'adjustment' | 'transfer_in' | 'transfer_out';

export type LotStatus = 'active' | 'quarantine' | 'expired' | 'recalled';
export type SerialStatus = 'in_stock' | 'shipped' | 'returned' | 'scrapped' | 'lost';
export type QualityStatus = 'pending' | 'passed' | 'failed' | 'conditional';
export type ZoneType = 'receiving' | 'storage' | 'picking' | 'shipping' | 'quarantine' | 'staging';

export interface LineItemLotAllocation {
  lotId: string;
  quantity: number;
}

export interface LineItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
  unitCost?: number;
  notes?: string;
  lotAllocations?: LineItemLotAllocation[];
  serialNumberIds?: string[];
  /** Supplier-assigned lot/batch number captured at goods receipt (G01/G02). Optional. */
  lotNumber?: string;
  /** Unit serial number captured at goods receipt (G01/G02). Optional. */
  serialNumber?: string;
  /** Expiry date captured at goods receipt. Same type as StockLot.expiryDate (G01/G02). Optional. */
  expiryDate?: Date;
  /** Per-line discount % (0-100). Mirrors CustomerInvoiceLine; absent = 0. */
  discountRate?: number;
  /** Per-line discount amount (takes precedence over discountRate when set). */
  discountAmount?: number;
  /** Per-line tax % (0-100) applied on the net (gross − discount). Absent = 0. */
  taxRate?: number;
  /** Per-line tax amount (takes precedence over taxRate when set). */
  taxAmount?: number;
}

export interface Address {
  line1: string;
  line2?: string;
  city: string;
  state?: string;
  postalCode?: string;
  country: string;
}

export interface ContactInfo {
  email: string;
  phone: string;
  mobile?: string;
}
