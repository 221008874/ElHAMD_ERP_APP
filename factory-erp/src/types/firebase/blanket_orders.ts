import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export type BlanketOrderStatus = 'draft' | 'active' | 'exhausted' | 'expired' | 'cancelled';

export interface BlanketOrderLine {
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  unitPrice: number;
  /** Total quantity committed under this blanket line. */
  committedQty: number;
  /** Quantity already released into purchase orders. */
  releasedQty: number;
}

export interface BlanketOrder extends Timestamps {
  id: string;
  blanketNumber: string;
  supplierId: string;
  status: BlanketOrderStatus;
  lines: BlanketOrderLine[];
  validFrom: Timestamp;
  validTo: Timestamp;
  totalCommitted: number;
  notes?: string;
  createdBy: string;
  approvedBy?: string;
  approvedAt?: Timestamp;
}

export interface BlanketOrderCreate {
  supplierId: string;
  lines: Array<Omit<BlanketOrderLine, 'releasedQty'> & { releasedQty?: number }>;
  validFrom: Date;
  validTo: Date;
  notes?: string;
}
