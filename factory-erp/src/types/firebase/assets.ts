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
 * Depreciation method
 */
export type DepreciationMethod = 'straight_line' | 'declining_balance';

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
  /** Attached document IDs */
  documentIds?: string[];
  /** Custom attributes */
  customAttributes?: Record<string, string>;

  // ── Phase F: Accounting fields ──────────────────────────────────
  /** Salvage/residual value at end of useful life */
  salvageValue?: number;
  /** Depreciation method (default: straight_line) */
  depreciationMethod?: DepreciationMethod;
  /** Accumulated depreciation total */
  accumulatedDepreciation?: number;
  /** When depreciation starts (may differ from purchaseDate) */
  depreciationStartDate?: Timestamp;
  /** Fixed-asset CoA account this asset posts to (e.g. 1220 Machinery) */
  linkedAccountId?: string;
  linkedAccountCode?: string;
  linkedAccountName?: string;
  /** Disposal date (set when retired) */
  disposalDate?: Timestamp;
  /** Proceeds from disposal */
  disposalProceeds?: number;
  /** Gain/loss on disposal */
  disposalGainLoss?: number;
  /** Journal entry ID for acquisition */
  acquisitionEntryId?: string;
  /** Journal entry ID for disposal */
  disposalEntryId?: string;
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
  // Phase F
  salvageValue?: number;
  depreciationMethod?: DepreciationMethod;
  depreciationStartDate?: Date;
  linkedAccountId?: string;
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
  // Phase F
  salvageValue?: number;
  depreciationMethod?: DepreciationMethod;
  linkedAccountId?: string;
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

// ── Phase F: Depreciation Run ──────────────────────────────────────

/**
 * A single depreciation run — represents one period's depreciation
 * for one or more assets.
 */
export interface DepreciationRun extends Timestamps {
  id: string;
  /** Sequential run number, e.g. DR-2026-0001 */
  runNumber: string;
  /** Run date */
  runDate: Timestamp;
  /** Fiscal period (YYYY-MM) */
  period: string;
  /** Status */
  status: 'draft' | 'posted' | 'reversed';
  /** Individual asset line items */
  lines: DepreciationRunLine[];
  /** Total depreciation amount for this run */
  totalAmount: number;
  /** Journal entry ID after posting */
  journalEntryId?: string;
  /** Notes */
  notes?: string;
}

/**
 * A single line in a depreciation run — one asset's depreciation.
 */
export interface DepreciationRunLine {
  assetId: string;
  assetTag: string;
  assetName: string;
  /** Asset cost */
  cost: number;
  /** Salvage value */
  salvageValue: number;
  /** Useful life in years */
  usefulLifeYears: number;
  /** Accumulated depreciation BEFORE this run */
  accumulatedBefore: number;
  /** Depreciation amount for this period */
  depreciationAmount: number;
  /** Accumulated depreciation AFTER this run */
  accumulatedAfter: number;
  /** Book value after this run */
  bookValueAfter: number;
  /** Whether the asset is fully depreciated */
  fullyDepreciated: boolean;
}

export interface DepreciationRunCreate {
  period: string;
  runDate: Date;
  notes?: string;
  /** Optional: only depreciate these asset IDs (default: all active assets) */
  assetIds?: string[];
}
