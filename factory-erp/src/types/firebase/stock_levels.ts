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
