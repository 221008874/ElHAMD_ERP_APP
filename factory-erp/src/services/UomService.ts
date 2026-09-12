import type { Product } from '../types/firebase/products';

/**
 * UOM conversions — pure functions over the product master.
 *
 * Each product stocks in its base unit (`baseUnit`, defaulting to `unit`).
 * Alternate units convert via `uomConversions`: quantityInBase = qty * factor.
 * Unit names compare case-insensitively after trimming.
 */
function norm(unit: string): string {
  return unit.trim().toLowerCase();
}

export function baseUnitOf(product: Pick<Product, 'unit' | 'baseUnit'>): string {
  return product.baseUnit?.trim() ? product.baseUnit : product.unit;
}

/** Factor to multiply a quantity in `fromUnit` to get base-unit quantity. Throws when unknown. */
export function factorToBase(
  product: Pick<Product, 'unit' | 'baseUnit' | 'uomConversions'>,
  fromUnit: string,
): number {
  const base = baseUnitOf(product);
  if (norm(fromUnit) === norm(base)) return 1;
  // Legacy `unit` is always the base unit even when baseUnit is set differently.
  if (norm(fromUnit) === norm(product.unit)) return 1;
  const conv = (product.uomConversions ?? []).find((c) => norm(c.fromUnit) === norm(fromUnit));
  if (!conv || !(conv.factor > 0)) {
    throw new Error(`No UOM conversion from '${fromUnit}' to base unit '${base}' for product`);
  }
  return conv.factor;
}

/** Convert quantity between any two units of the same product (via base). */
export function convertQuantity(
  product: Pick<Product, 'unit' | 'baseUnit' | 'uomConversions'>,
  quantity: number,
  fromUnit: string,
  toUnit: string,
): number {
  if (norm(fromUnit) === norm(toUnit)) return quantity;
  const inBase = quantity * factorToBase(product, fromUnit);
  return inBase / factorToBase(product, toUnit);
}

/** Quantity expressed in the product's base unit. */
export function toBaseQuantity(
  product: Pick<Product, 'unit' | 'baseUnit' | 'uomConversions'>,
  quantity: number,
  fromUnit: string,
): number {
  return quantity * factorToBase(product, fromUnit);
}
