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
}

export interface StockLevelUpdate {
  quantity?: number;
  reservedQuantity?: number;
  availableQuantity?: number;
  minimumStockLevel?: number;
}
