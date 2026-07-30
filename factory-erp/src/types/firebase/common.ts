import type { Timestamp } from 'firebase/firestore';

export interface Timestamps {
  createdAt: Timestamp;
  updatedAt: Timestamp;
  deletedAt?: Timestamp;
  createdBy?: string | null;
}

export type Status = 'active' | 'inactive' | 'draft' | 'archived';

export type DocumentStatus = 'draft' | 'pending' | 'approved' | 'rejected' | 'cancelled';

export type OrderStatus = 'draft' | 'pending' | 'approved' | 'processing' | 'completed' | 'cancelled' | 'partial';

export type TransferStatus = 'draft' | 'approved' | 'completed' | 'cancelled';

export type RequisitionStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled';

export type PurchaseOrderStatus = 'draft' | 'approved' | 'sent' | 'partially_received' | 'completed' | 'cancelled';

export type GoodsReceiptStatus = 'draft' | 'received' | 'posted' | 'cancelled';

export type InventoryMovementType = 'in' | 'out' | 'adjustment' | 'transfer_in' | 'transfer_out';

export type LotStatus = 'active' | 'quarantine' | 'expired' | 'recalled';
export type SerialStatus = 'in_stock' | 'shipped' | 'returned' | 'scrapped' | 'lost';
export type QualityStatus = 'pending' | 'passed' | 'failed' | 'conditional';
export type ZoneType = 'receiving' | 'storage' | 'picking' | 'shipping' | 'quarantine' | 'staging';

export interface LineItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
  notes?: string;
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
