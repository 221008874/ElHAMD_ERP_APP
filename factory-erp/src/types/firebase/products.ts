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
}

export interface ProductUpdate {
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
}
