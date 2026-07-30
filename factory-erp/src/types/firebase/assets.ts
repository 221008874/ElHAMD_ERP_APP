import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

/**
 * Operational status of an asset
 */
export type AssetStatus = 'active' | 'inactive' | 'maintenance' | 'breakdown' | 'retired';

/**
 * Category of asset
 */
export type AssetCategory = 'equipment' | 'tooling' | 'vehicle' | 'it' | 'facility' | 'other';

/**
 * Factory asset / equipment record
 */
export interface Asset extends Timestamps {
  id: string;
  /** Unique asset tag, e.g. ASSET-001 */
  assetTag: string;
  /** Human-readable name */
  name: string;
  /** Detailed description */
  description?: string;
  /** Asset category */
  category: AssetCategory;
  /** Current operational status */
  status: AssetStatus;
  /** Serial number */
  serialNumber?: string;
  /** Manufacturer */
  manufacturer?: string;
  /** Model */
  model?: string;
  /** Year of manufacture */
  yearManufactured?: number;
  /** Date of purchase */
  purchaseDate?: Timestamp;
  /** Original cost */
  purchaseCost?: number;
  /** Current book value */
  currentValue?: number;
  /** Expected useful life in years */
  usefulLifeYears?: number;
  /** Warranty expiration date */
  warrantyExpiry?: Timestamp;
  /** Where the asset is installed */
  location?: string;
  /** Warehouse/facility */
  warehouseId?: string;
  warehouseName?: string;
  /** Work center where asset is used */
  workCenterId?: string;
  workCenterName?: string;
  /** Criticality rating 1-5 */
  criticality: number;
  /** Total operating hours */
  operatingHours: number;
  /** Date of last preventive maintenance */
  lastPreventiveMaintenance?: Timestamp;
  /** Date of last corrective maintenance */
  lastCorrectiveMaintenance?: Timestamp;
  /** Date of next scheduled preventive maintenance */
  nextPreventiveMaintenance?: Timestamp;
  /** Attached document IDs */
  documentIds?: string[];
  /** Custom attributes */
  customAttributes?: Record<string, string>;
}

export interface AssetCreate {
  assetTag: string;
  name: string;
  description?: string;
  category: AssetCategory;
  serialNumber?: string;
  manufacturer?: string;
  model?: string;
  yearManufactured?: number;
  purchaseDate?: Date;
  purchaseCost?: number;
  currentValue?: number;
  usefulLifeYears?: number;
  warrantyExpiry?: Date;
  location?: string;
  warehouseId?: string;
  warehouseName?: string;
  workCenterId?: string;
  workCenterName?: string;
  criticality?: number;
}

export interface AssetUpdate {
  name?: string;
  description?: string;
  category?: AssetCategory;
  status?: AssetStatus;
  serialNumber?: string;
  manufacturer?: string;
  model?: string;
  location?: string;
  warehouseId?: string;
  warehouseName?: string;
  workCenterId?: string;
  workCenterName?: string;
  criticality?: number;
  operatingHours?: number;
  currentValue?: number;
  documentIds?: string[];
  customAttributes?: Record<string, string>;
}

export interface AssetListParams {
  status?: AssetStatus;
  category?: AssetCategory;
  warehouseId?: string;
  workCenterId?: string;
  criticality?: number;
  search?: string;
  limit?: number;
  cursor?: unknown;
}
