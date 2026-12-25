import type { Timestamps } from './common';

/**
 * What a product IS in the material flow.
 *
 * The app used to have a single flat product list, so every dropdown offered
 * raw materials, sub-assemblies and finished goods together even when the field
 * only made sense for one of them (a production order's finished product, a BOM
 * component). The type is what lets each picker offer only what it can use.
 *
 * - `raw_material`     purchased and consumed (steel, sugar, packaging)
 * - `semi_finished`    produced AND consumed (a sub-assembly)
 * - `finished_product` produced and sold
 */
export type ProductItemType = 'raw_material' | 'semi_finished' | 'finished_product';

export const PRODUCT_ITEM_TYPES: readonly ProductItemType[] = ['raw_material', 'semi_finished', 'finished_product'];

export const PRODUCT_ITEM_TYPE_LABELS: Record<ProductItemType, string> = {
  raw_material: 'مادة خام',
  semi_finished: 'نصف مصنّع',
  finished_product: 'منتج نهائي',
};

/** What a use means for the type filter. */
export type ProductUse = 'producible' | 'consumable' | 'sellable' | 'purchasable';

/**
 * The types each context may offer.
 *
 * `producible` includes sub-assemblies: a semi-finished item is made by a
 * production order too. `consumable` includes them on the other side because a
 * sub-assembly is a legitimate BOM component.
 */
const ITEM_TYPES_BY_USE: Record<ProductUse, readonly ProductItemType[]> = {
  producible: ['semi_finished', 'finished_product'],
  consumable: ['raw_material', 'semi_finished'],
  sellable: ['finished_product'],
  purchasable: ['raw_material'],
};

/**
 * Filter rows for a use, keeping UNCLASSIFIED rows everywhere.
 *
 * An unclassified row is legacy data: no existing product carries a type yet,
 * and hiding all of them from every picker until someone classifies them would
 * break the app. They stay selectable and the products screen flags them, so
 * classification can be done deliberately rather than under pressure.
 */
export function filterProductsForUse<T extends { itemType?: ProductItemType | null }>(
  rows: T[],
  use: ProductUse,
): T[] {
  const allowed = ITEM_TYPES_BY_USE[use];
  return rows.filter((row) => !row.itemType || allowed.includes(row.itemType));
}

/** The types a use offers, for a hint or a schema. */
export function itemTypesForUse(use: ProductUse): readonly ProductItemType[] {
  return ITEM_TYPES_BY_USE[use];
}

/** Conversion from an alternate unit into the product's base unit:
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
  /**
   * Default supplier, for items the factory BUYS.
   *
   * Only meaningful for `itemType: 'raw_material'` (or an unclassified legacy
   * row): a produced item (semi-finished or finished product) comes out of the
   * factory's own lines and has no supplier. The product form hides the picker
   * for produced items and clears any leftover value on save.
   */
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
  /**
   * Material consumption timing for production orders using this product:
   *  - 'backward'   consume at completion (current default, unchanged)
   *  - 'forward'    consume at order start/release
   *  - 'manual'     no automatic consumption; explicit material issue required
   */
  flushingMethod?: 'manual' | 'forward' | 'backward';
  /**
   * Manufacturing batch unit: when set, production output is measured in this
   * unit while stock is tracked in `unit`/`baseUnit`. Conversion between the
   * two uses the product's declared `uomConversions`. Absent = production and
   * stock units are identical (current behavior).
   */
  batchUnit?: string;
  /**
   * What the item is in the material flow. Absent on records created before
   * the classification existed (they stay selectable everywhere; see
   * `filterProductsForUse`).
   */
  itemType?: ProductItemType;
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
  itemType?: ProductItemType;
  barcode?: string;
  notes?: string;
  packageSize?: number;
  packageUnit?: string;
  /** Material consumption timing for production orders using this product. */
  flushingMethod?: 'manual' | 'forward' | 'backward';
  /** Manufacturing batch unit: production output unit, separate from stock unit. */
  batchUnit?: string;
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
  itemType?: ProductItemType;
  isActive?: boolean;
  imageURL?: string;
  barcode?: string;
  notes?: string;
  packageSize?: number;
  packageUnit?: string;
  /** Material consumption timing for production orders using this product. */
  flushingMethod?: 'manual' | 'forward' | 'backward';
  /** Manufacturing batch unit: production output unit, separate from stock unit. */
  batchUnit?: string;
}
