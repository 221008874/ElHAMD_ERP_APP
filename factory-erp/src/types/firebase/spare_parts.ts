import type { Timestamps } from './common';

/**
 * Spare part / consumable inventory item
 */
export interface SparePart extends Timestamps {
  id: string;
  /** Unique part code */
  code: string;
  /** Part name */
  name: string;
  /** Description */
  description?: string;
  /** Category */
  category: 'mechanical' | 'electrical' | 'hydraulic' | 'pneumatic' | 'electronic' | 'consumable' | 'other';
  /** Current stock quantity */
  stockQuantity: number;
  /** Minimum stock level */
  minimumStock: number;
  /** Reorder quantity */
  reorderQuantity: number;
  /** Unit of measure */
  unit: string;
  /** Unit cost */
  unitCost: number;
  /** Preferred supplier ID */
  supplierId?: string;
  /** Supplier name */
  supplierName?: string;
  /** Lead time in days */
  leadTimeDays?: number;
  /** Compatible asset IDs */
  compatibleAssetIds: string[];
  /** Compatible asset names for display */
  compatibleAssetNames: string[];
  /** Warehouse location */
  warehouseId?: string;
  warehouseName?: string;
  /** Storage location (bin/shelf) */
  storageLocation?: string;
  /** Minimum operating temperature */
  minTemperature?: number;
  /** Maximum operating temperature */
  maxTemperature?: number;
  /** Shelf life in days (for consumables) */
  shelfLifeDays?: number;
  /** Linked product ID (for inventory sync) */
  linkedProductId?: string;
}

export interface SparePartCreate {
  code: string;
  name: string;
  description?: string;
  category: SparePart['category'];
  stockQuantity: number;
  minimumStock: number;
  reorderQuantity: number;
  unit: string;
  unitCost: number;
  supplierId?: string;
  supplierName?: string;
  leadTimeDays?: number;
  compatibleAssetIds?: string[];
  compatibleAssetNames?: string[];
  warehouseId?: string;
  warehouseName?: string;
  storageLocation?: string;
  shelfLifeDays?: number;
  linkedProductId?: string;
}

export interface SparePartUpdate {
  name?: string;
  description?: string;
  category?: SparePart['category'];
  stockQuantity?: number;
  minimumStock?: number;
  reorderQuantity?: number;
  unit?: string;
  unitCost?: number;
  supplierId?: string;
  supplierName?: string;
  leadTimeDays?: number;
  compatibleAssetIds?: string[];
  compatibleAssetNames?: string[];
  warehouseId?: string;
  warehouseName?: string;
  storageLocation?: string;
}

export interface SparePartListParams {
  category?: string;
  search?: string;
  lowStock?: boolean;
  linkedToAsset?: string;
  limit?: number;
  cursor?: unknown;
}

/**
 * Usage record for spare parts
 */
export interface SparePartUsage extends Timestamps {
  id: string;
  /** Part ID */
  sparePartId: string;
  /** Part code */
  sparePartCode: string;
  /** Part name */
  sparePartName: string;
  /** Work order ID */
  workOrderId: string;
  /** Work order number */
  workOrderNumber: string;
  /** Asset ID */
  assetId: string;
  /** Asset name */
  assetName: string;
  /** Quantity used */
  quantityUsed: number;
  /** Unit cost at time of usage */
  unitCost: number;
  /** Total cost */
  totalCost: number;
  /** Used by user */
  usedBy: string;
  /** Used by name */
  usedByName: string;
}
