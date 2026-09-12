import type { Timestamps } from './common';

/**
 * Quantity of one product in one bin. Doc id is `${productId}_${binId}`.
 * Bin capacity (`WarehouseBin.capacity`) is expressed in the same base units.
 */
export interface StockBinBalance extends Timestamps {
  id: string;
  productId: string;
  warehouseId: string;
  binId: string;
  zoneId: string;
  quantity: number;
}

export interface StockBinBalanceListParams {
  productId?: string;
  warehouseId?: string;
  binId?: string;
}
