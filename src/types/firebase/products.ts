import type { Timestamps } from './common';

/**
 * Conversion from an alternate unit into the product's base unit:
 * quantityInBase = quantityInFromUnit * factor (factor > 0).
 * Example: { fromUnit: 'box', factor: 12 } with baseUnit 'pcs'.
 */
export interface UomConversion {
  fromUnit: string;
  factor: number;
}

export interface Product extends Timestamps {
  id: string;
  code: string;
  name: string;
  description?: string;
  categoryId: string;
  supplierId?: string;
  unitPrice: number;
  costPrice: number;
  unit: string;
  /** Base (stock) unit. Defaults to `unit` when absent (legacy products). */
  baseUnit?: string;
  /** Alternate-unit → base-unit conversions. */
  uomConversions?: UomConversion[];
  /** ABC cycle-count class (defaults to C when absent). */
  abcClass?: 'A' | 'B' | 'C';
  isActive: boolean;
  imageURL?: string;
  barcode?: string;
  notes?: string;
  /**
   * Finished-pack size expressed in the product's `unit` (e.g. 0.2 for a
   * 200g pack when unit is kg). Powers the per-pack cost on the BOM
   * formula cost sheet. Absent = no per-pack readout.
   */
  packageSize?: number;
  /** Label for the pack (e.g. 'عبوة ٢٠٠ جرام'). Informational only. */
  packageUnit?: string;
}

export interface ProductCreate {
  code: string;
  name: string;
  description?: string;
  categoryId: string;
  supplierId?: string;
  unitPrice: number;
  costPrice: number;
  unit: string;
  baseUnit?: string;
  uomConversions?: UomConversion[];
  abcClass?: 'A' | 'B' | 'C';
  barcode?: string;
  notes?: string;
  packageSize?: number;
  packageUnit?: string;
}

export interface ProductUpdate {
  code?: never;
  name?: string;
  description?: string;
  categoryId?: string;
  supplierId?: string;
  unitPrice?: number;
  costPrice?: number;
  unit?: string;
  baseUnit?: string;
  uomConversions?: UomConversion[];
  abcClass?: 'A' | 'B' | 'C';
  isActive?: boolean;
  imageURL?: string;
  barcode?: string;
  notes?: string;
  packageSize?: number;
  packageUnit?: string;
}
