import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, LotStatus, QualityStatus } from './common';
import type { UomConversion } from './products';

export interface StockLot extends Timestamps {
  id: string;
  lotNumber: string;
  batchNumber?: string;
  productId: string;
  warehouseId: string;
  productName?: string;
  productCode?: string;
  quantity: number;
  reservedQuantity: number;
  quarantinedQuantity?: number;
  availableQuantity: number;
  unitOfMeasure?: string;
  /** Stored dates are Firestore Timestamps; the create/query DTOs take `Date`. */
  manufacturingDate?: Timestamp;
  expiryDate?: Timestamp;
  receivedDate?: Timestamp;
  supplierId?: string;
  status: LotStatus;
  qualityStatus: QualityStatus;
  qualityNotes?: string;
  certificateOfAnalysis?: string;
  storageConditions?: string;
  shelfLife?: number;
  locationZone?: string;
  locationBin?: string;
  /**
   * Lot-specific UOM conversions that override product-level conversions for
   * THIS lot only (e.g. steel coil kg/m varies by lot thickness). When consuming
   * from this lot, these take precedence over product.uomConversions.
   */
  uomConversions?: UomConversion[];
}

export interface StockLotCreate {
  lotNumber: string;
  batchNumber?: string;
  productId: string;
  warehouseId: string;
  quantity: number;
  unitOfMeasure?: string;
  manufacturingDate?: Date;
  expiryDate?: Date;
  receivedDate?: Date;
  supplierId?: string;
  status?: LotStatus;
  qualityStatus?: QualityStatus;
  qualityNotes?: string;
  certificateOfAnalysis?: string;
  storageConditions?: string;
  shelfLife?: number;
  locationZone?: string;
  locationBin?: string;
  uomConversions?: UomConversion[];
}

export interface StockLotUpdate {
  quantity?: number;
  reservedQuantity?: number;
  quarantinedQuantity?: number;
  availableQuantity?: number;
  status?: LotStatus;
  qualityStatus?: QualityStatus;
  qualityNotes?: string;
  certificateOfAnalysis?: string;
  locationZone?: string;
  locationBin?: string;
}

export interface StockLotListParams {
  productId?: string;
  warehouseId?: string;
  lotNumber?: string;
  status?: LotStatus;
  qualityStatus?: QualityStatus;
  expiryBefore?: Date;
  expiryAfter?: Date;
  limit?: number;
  startAfterId?: string;
  search?: string;
}
