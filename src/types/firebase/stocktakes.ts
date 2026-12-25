import type { Timestamp } from 'firebase/firestore';
import type { BusinessDocumentAudit } from './business_document';
import type { Timestamps } from './common';

export type StocktakeStatus = 'draft' | 'frozen' | 'counted' | 'approved' | 'cancelled';

export interface StocktakeLine {
  productId: string;
  productCode?: string;
  productName?: string;
  /** On-hand snapshot taken at freeze time. */
  frozenQty: number;
  /** Physical count entered by the counter. */
  countedQty?: number;
  /** countedQty − frozenQty (set when counts are recorded). */
  variance?: number;
}

export interface Stocktake extends Timestamps, BusinessDocumentAudit {
  id: string;
  takeNumber: string;
  warehouseId: string;
  status: StocktakeStatus;
  lines: StocktakeLine[];
  notes?: string;
  createdBy: string;
  frozenAt?: Timestamp;
  countedAt?: Timestamp;
}

export interface StocktakeCreate {
  warehouseId: string;
  /** Scope: explicit products, or all stocked products when omitted. */
  productIds?: string[];
  notes?: string;
}

export interface StocktakeCount {
  productId: string;
  countedQty: number;
}
