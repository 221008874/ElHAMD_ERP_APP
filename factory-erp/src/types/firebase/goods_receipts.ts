import type { Timestamps, LineItem, GoodsReceiptStatus } from './common';
import type { BusinessDocumentAudit } from './business_document';
import type { Timestamp } from 'firebase/firestore';

export type LandedCostChargeType = 'freight' | 'customs' | 'insurance' | 'other';

export interface LandedCostCharge {
  type: LandedCostChargeType;
  amount: number;
  notes?: string;
}

export type LandedCostAllocation = 'by_value' | 'by_quantity';

export interface GoodsReceipt extends Timestamps, BusinessDocumentAudit {
  id: string;
  grNumber: string;
  purchaseOrderId: string;
  warehouseId: string;
  receivedBy: string;
  status: GoodsReceiptStatus;
  items: LineItem[];
  notes?: string;
  costCenterId?: string;
  /** Server-side put-away progress: productId → quantity already binned. Shared across users/devices. */
  putAway?: Record<string, number>;
  postedAt?: Timestamp;
  /** Extra landed-cost charges captured at receipt (allocated into inventory value at posting). */
  landedCosts?: LandedCostCharge[];
  landedCostAllocation?: LandedCostAllocation;
  /** Frozen per-product allocation computed once at posting (immutable thereafter). */
  landedAllocation?: Array<{ productId: string; amount: number }>;
}

export interface GoodsReceiptCreate {
  purchaseOrderId: string;
  warehouseId: string;
  receivedBy: string;
  items: LineItem[];
  notes?: string;
  costCenterId?: string;
  landedCosts?: LandedCostCharge[];
  landedCostAllocation?: LandedCostAllocation;
}

export interface GoodsReceiptUpdate {
  status?: GoodsReceiptStatus;
  items?: LineItem[];
  notes?: string;
  costCenterId?: string;
  putAway?: Record<string, number>;
  postedAt?: Timestamp;
}
