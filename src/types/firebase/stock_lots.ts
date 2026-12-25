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
  // -- Lot Genealogy -------------------------------------------------------
  parentLotIds?: string[];
  childLotIds?: string[];
  productionOrderId?: string;
  lastInspectionPoint?: 'receipt' | 'in_process' | 'final_output' | 'pre_dispatch';
  inspectionResult?: 'pass' | 'fail' | 'conditional' | 'pending';
  /** Supplier's lot/batch number (separate from internal lot number). */
  supplierLotNumber?: string;
  /** Manufacturer name or code. */
  manufacturer?: string;
  /** Country/region of origin. */
  origin?: string;
  /** Quality grade (e.g. A, B, Premium, Industrial). */
  grade?: string;
  /** Color descriptor. */
  color?: string;
  /** Heat number (for metals/metallurgy). */
  heatNumber?: string;
  /** Physical dimensions / size. */
  size?: string;
  /** Length (numeric, in base UOM). */
  length?: number;
  /** Width (numeric, in base UOM). */
  width?: number;
  /** Thickness (numeric, in base UOM). */
  thickness?: number;
  /** Weight per unit (numeric). */
  weightPerUnit?: number;
  /** Volume per unit (numeric). */
  volumePerUnit?: number;
  /** Flexible key-value specifications (sector-specific attributes). */
  specifications?: Record<string, string | number>;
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
  parentLotIds?: string[];
  childLotIds?: string[];
  productionOrderId?: string;
  // Lot specifications
  supplierLotNumber?: string;
  manufacturer?: string;
  origin?: string;
  grade?: string;
  color?: string;
  heatNumber?: string;
  size?: string;
  length?: number;
  width?: number;
  thickness?: number;
  weightPerUnit?: number;
  volumePerUnit?: number;
  specifications?: Record<string, string | number>;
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
  supplierLotNumber?: string;
  manufacturer?: string;
  origin?: string;
  grade?: string;
  color?: string;
  heatNumber?: string;
  size?: string;
  length?: number;
  width?: number;
  thickness?: number;
  weightPerUnit?: number;
  volumePerUnit?: number;
  specifications?: Record<string, string | number>;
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
