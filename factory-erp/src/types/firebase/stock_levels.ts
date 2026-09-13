import type { Timestamps } from './common';

export interface StockLevel extends Timestamps {
  id: string;
  productId: string;
  warehouseId: string;
  productName?: string;
  productCode?: string;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  /** Units held in quarantine (QA/NCR) — excluded from available. Optional for legacy docs (read as 0). */
  quarantinedQuantity?: number;
  /** Units blocked for other reasons (damage, audit freeze) — excluded from available. Optional for legacy docs (read as 0). */
  blockedQuantity?: number;
  /** Reason for the current hold (quarantine or block), if any. */
  holdReason?: string;
  /** Last blind-count timestamp (stocktake approval stamps this). */
  lastCountedAt?: import('firebase/firestore').Timestamp;
  minimumStockLevel: number;
  batchNumber?: string;
  lotNumber?: string;
  serialNumber?: string;
  expiryDate?: Date;
  unitOfMeasure?: string;
  locationZone?: string;
  locationBin?: string;
  qualityStatus?: string;
  uom?: string;
}

export interface StockLevelUpdate {
  quantity?: number;
  reservedQuantity?: number;
  availableQuantity?: number;
  quarantinedQuantity?: number;
  blockedQuantity?: number;
  holdReason?: string;
  minimumStockLevel?: number;
  batchNumber?: string;
  lotNumber?: string;
  serialNumber?: string;
  expiryDate?: Date;
  unitOfMeasure?: string;
  locationZone?: string;
  locationBin?: string;
  qualityStatus?: string;
}
