import type { Product } from '../types/firebase/products';
import type { StockLot } from '../types/firebase/stock_lots';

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

export function productUnitKey(productId: string, unit: string): string {
  return JSON.stringify([productId, norm(unit)]);
}

/**
 * Units whose relationship to each other is a physical CONSTANT rather than a
 * per-product business fact, grouped by dimension. Each entry is expressed in
 * its family's own base unit, so a factor between any two units of ONE family is
 * a single division and the values stay exactly representable where it matters.
 *
 * The problem this exists to solve. The kg/gram case is not a business fact about
 * a product — it is the definition of the kilogram. Requiring every product
 * master to declare `جرام -> كجم, factor 1000` means a BOM author hits a refusal
 * for authoring "9 g of sugar per piece" against a kg-stocked sugar product, and
 * the only fix is a master-data edit to a product nobody asked to change. That is
 * a workflow defect dressed up as data integrity: the ratio was never ambiguous,
 * so refusing to scale it buys no safety.
 *
 *   mass   base = mg   mg 1,  جرام 1000, كجم 1e6, طن 1e9
 *   volume base = ml   ml 1,  لتر 1000
 *   length base = mm   mm 1,  سم 10, متر 1000, كم 1e6
 *
 * THE FAMILIES ARE DELIBERATELY SEPARATE MAPS, not one flat unit->size table.
 * A flat table would place mass, volume and length in a single coordinate space
 * and produce a factor between any of them: `جرام -> متر` would resolve to
 * 1000/1e6 = 0.001 and a BOM line in metres would be silently treated as a
 * weight. Looking a unit up within its own family is what makes "both units are
 * in the SAME family" checkable, and that check is the whole safety property:
 * a cross-dimension pair has no defined ratio and must be refused.
 *
 * COUNTING AND PACKAGING UNITS ARE DELIBERATELY ABSENT — `قطعة`, `علبة`,
 * `كرتونة`, `حزمة`, `أخرى`. "How many pieces are in a box" is genuinely
 * product-specific and is NOT derivable, so those still require a declared
 * `uomConversions` entry. The guard must keep refusing those; a guessed 12 would
 * be a real mis-scaling.
 *
 * Latin spellings are present because Firestore data predates the Arabic unit
 * vocabulary and both appear in the same collections.
 */
const CANONICAL_FAMILIES: Record<string, number>[] = [
  // Mass, in milligrams.
  { 'ملجم': 1, 'mg': 1, 'جم': 1000, 'جرام': 1000, 'غرام': 1000, 'gram': 1000, 'grams': 1000, 'g': 1000, 'كجم': 1_000_000, 'كيلوجرام': 1_000_000, 'kg': 1_000_000, 'طن': 1_000_000_000, 'ton': 1_000_000_000, 'tonne': 1_000_000_000 },
  // Volume, in millilitres.
  { 'مل': 1, 'مللتر': 1, 'ml': 1, 'سم3': 1, 'لتر': 1000, 'liter': 1000, 'litre': 1000, 'l': 1000 },
  // Length, in millimetres.
  { 'ملم': 1, 'ملميتر': 1, 'mm': 1, 'سم': 10, 'cm': 10, 'متر': 1000, 'm': 1000, 'كم': 1_000_000, 'km': 1_000_000 },
];

/**
 * Canonical factor for a `fromUnit` expressed in `toUnit`, or `null` when the
 * two units do not share a canonical family.
 *
 * `null` is the honest answer for every cross-family and non-canonical pair,
 * which is what keeps packaging conversions AND dimension changes on the
 * declared-only path.
 */
function canonicalFactor(fromUnit: string, toUnit: string): number | null {
  const from = norm(fromUnit);
  const to = norm(toUnit);
  for (const family of CANONICAL_FAMILIES) {
    const fromSize = family[from];
    const toSize = family[to];
    // `undefined` (unit absent from THIS family) must not pass a truthiness
    // guard — being explicit about absence is what stops the lookup from
    // leaking across families.
    if (fromSize === undefined || toSize === undefined) continue;
    if (fromSize === toSize) return 1;
    return fromSize / toSize;
  }
  return null;
}

/** Whether `fromUnit` -> `toUnit` has a canonical (unit-definition) ratio. */
export function hasCanonicalConversion(fromUnit: string, toUnit: string): boolean {
  return canonicalFactor(fromUnit, toUnit) !== null;
}

/**
 * Resolve a quantity conversion factor to the product's base unit.
 *
 * Returns `null` when no factor can be established. The DECLARED conversion on
 * the product master always wins over the canonical table: a product may
 * genuinely pack 12 per box, or may stock in a unit whose canonical reading is
 * deliberately overridden, and an explicit master-data fact must never lose to
 * a built-in table.
 */
export function tryFactorToBase(
  product: Pick<Product, 'unit' | 'baseUnit' | 'uomConversions'>,
  fromUnit: string,
): number | null {
  if (!fromUnit?.trim()) return null;
  const base = baseUnitOf(product);
  if (norm(fromUnit) === norm(base)) return 1;
  const conv = (product.uomConversions ?? []).find((c) => norm(c.fromUnit) === norm(fromUnit));
  if (conv && Number.isFinite(conv.factor) && conv.factor > 0) return conv.factor;
  // Declared-but-unusable (factor 0) must NOT silently fall through to a
  // canonical ratio: a master record that explicitly says "no conversion here"
  // is a statement, and overriding it with a built-in would hide a data problem.
  if (conv) return null;
  return canonicalFactor(fromUnit, base);
}

/** Factor to multiply a quantity in `fromUnit` to get base-unit quantity. Throws when unknown. */
export function factorToBase(
  product: Pick<Product, 'unit' | 'baseUnit' | 'uomConversions'>,
  fromUnit: string,
): number {
  const factor = tryFactorToBase(product, fromUnit);
  if (factor === null) {
    throw new Error(`No UOM conversion from '${fromUnit}' to base unit '${baseUnitOf(product)}' for product`);
  }
  return factor;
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

/**
 * Resolve a conversion factor honoring lot-specific overrides first.
 *
 * When a `StockLot` declares its own `uomConversions`, those take precedence
 * over product-level conversions for THIS lot (e.g. steel coil kg/m varies by
 * lot thickness). Falls back to product-level conversions, then canonical.
 */
export function tryFactorToBaseWithLot(
  product: Pick<Product, 'unit' | 'baseUnit' | 'uomConversions'>,
  lot: Pick<StockLot, 'uomConversions'> | null | undefined,
  fromUnit: string,
): number | null {
  if (!fromUnit?.trim()) return null;
  const base = baseUnitOf(product);
  if (norm(fromUnit) === norm(base)) return 1;

  // Lot-specific override wins first.
  if (lot?.uomConversions) {
    const conv = lot.uomConversions.find((c) => norm(c.fromUnit) === norm(fromUnit));
    if (conv && Number.isFinite(conv.factor) && conv.factor > 0) return conv.factor;
    if (conv) return null; // declared-but-unusable: statement, not fallback
  }

  return tryFactorToBase(product, fromUnit);
}

/** Factor honoring lot-specific overrides first. Throws when unknown. */
export function factorToBaseWithLot(
  product: Pick<Product, 'unit' | 'baseUnit' | 'uomConversions'>,
  lot: Pick<StockLot, 'uomConversions'> | null | undefined,
  fromUnit: string,
): number {
  const factor = tryFactorToBaseWithLot(product, lot, fromUnit);
  if (factor === null) {
    throw new Error(`No UOM conversion from '${fromUnit}' to base unit '${baseUnitOf(product)}' for product`);
  }
  return factor;
}