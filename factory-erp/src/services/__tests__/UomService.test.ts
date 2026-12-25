import { describe, it, expect } from 'vitest';
import { baseUnitOf, factorToBase, convertQuantity, toBaseQuantity, tryFactorToBase, hasCanonicalConversion } from '../UomService';

const widget = {
  unit: 'pcs',
  baseUnit: 'pcs',
  uomConversions: [{ fromUnit: 'box', factor: 12 }],
};

describe('UomService', () => {
  it('resolves the base unit, defaulting to unit for legacy products', () => {
    expect(baseUnitOf(widget)).toBe('pcs');
    expect(baseUnitOf({ unit: 'kg' })).toBe('kg');
  });

  it('passes through base-unit quantities (case-insensitive)', () => {
    expect(factorToBase(widget, 'pcs')).toBe(1);
    expect(factorToBase(widget, 'PCS')).toBe(1);
    expect(toBaseQuantity(widget, 5, 'pcs')).toBe(5);
  });

  it('converts alternate units via the product master', () => {
    expect(factorToBase(widget, 'box')).toBe(12);
    expect(toBaseQuantity(widget, 10, 'box')).toBe(120);
    expect(convertQuantity(widget, 10, 'box', 'pcs')).toBe(120);
    expect(convertQuantity(widget, 120, 'pcs', 'box')).toBe(10);
    expect(convertQuantity(widget, 7, 'pcs', 'pcs')).toBe(7);
  });

  it('converts the display unit when it differs from the stock unit', () => {
    expect(factorToBase({ unit: 'g', baseUnit: 'kg' }, 'g')).toBe(0.001);
    expect(factorToBase({ unit: 'box', baseUnit: 'pcs', uomConversions: [{ fromUnit: 'box', factor: 12 }] }, 'box')).toBe(12);
    expect(tryFactorToBase({ unit: 'box', baseUnit: 'pcs' }, 'box')).toBeNull();
  });

  it('throws on unknown units', () => {
    expect(() => factorToBase(widget, 'crate')).toThrow(/No UOM conversion/);
    expect(() => convertQuantity(widget, 1, 'crate', 'pcs')).toThrow(/No UOM conversion/);
  });

  it('refuses non-finite declared factors', () => {
    for (const factor of [Infinity, NaN]) {
      expect(tryFactorToBase({ unit: 'kg', uomConversions: [{ fromUnit: 'g', factor }] }, 'g')).toBeNull();
    }
  });

  it('throws on non-positive factors', () => {
    const bad = { unit: 'pcs', uomConversions: [{ fromUnit: 'box', factor: 0 }] };
    expect(() => factorToBase(bad, 'box')).toThrow(/No UOM conversion/);
  });

  /**
   * A declared conversion of 0 is a STATEMENT ("these units are not
   * interchangeable here"), not an absence. Falling through to the canonical
   * table would override it — and for a kg-stocked product a declared
   * `جرام -> كجم, factor: 0` would then silently become 1e-6, turning an
   * explicit refusal into a 1,000,000x mis-scaling.
   */
  it('a declared zero factor is respected, not overridden by the canonical table', () => {
    const declaredZero = { unit: 'كجم', uomConversions: [{ fromUnit: 'جرام', factor: 0 }] };
    expect(tryFactorToBase(declaredZero, 'جرام')).toBeNull();
    expect(() => factorToBase(declaredZero, 'جرام')).toThrow(/No UOM conversion/);
  });
});

/**
 * CANONICAL UNIT FAMILIES.
 *
 * Kilogram-to-gram is not a business fact about a product — it is the
 * definition of the kilogram. Requiring it to be declared on every product
 * master meant a recipe line like "9 g of sugar per piece" against a kg-stocked
 * sugar was refused, with the only fix being an edit to a product the user never
 * asked to change. These tests pin the built-in ratios, and — just as
 * importantly — pin the pairs that must STILL require a declaration.
 */
describe('UomService canonical unit families', () => {
  const sugar = { unit: 'كجم', baseUnit: 'كجم' };

  it('resolves grams into a kg-stocked product with no declared conversion', () => {
    expect(tryFactorToBase(sugar, 'جرام')).toBe(0.001);
    expect(factorToBase(sugar, 'جرام')).toBe(0.001);
    // The defect this removes: a completion aborting on a kg-stocked component
    // authored in grams.
    expect(toBaseQuantity(sugar, 9, 'جرام')).toBeCloseTo(0.009, 12);
  });

  it('resolves the same ratio from kg down to grams', () => {
    const gramStocked = { unit: 'جرام', baseUnit: 'جرام' };
    expect(factorToBase(gramStocked, 'كجم')).toBe(1000);
    expect(toBaseQuantity(gramStocked, 2, 'كجم')).toBe(2000);
  });

  it('covers the mass family across mg, g, kg and tonne', () => {
    // Factors are "multiply a quantity in the FROM unit to get BASE units":
    //   1 mg  -> kg = 1/1e6      1 tonne -> kg = 1000
    expect(factorToBase(sugar, 'ملجم')).toBeCloseTo(1e-6, 15);
    expect(factorToBase(sugar, 'طن')).toBe(1000);
  });

  it('covers the volume family (ml <-> litre)', () => {
    const litreStocked = { unit: 'لتر' };
    expect(factorToBase(litreStocked, 'مل')).toBe(0.001);
    expect(factorToBase(litreStocked, 'مللتر')).toBe(0.001);
  });

  it('covers the length family (mm <-> cm <-> m <-> km)', () => {
    const metreStocked = { unit: 'متر' };
    expect(factorToBase(metreStocked, 'ملم')).toBe(0.001);
    expect(factorToBase(metreStocked, 'سم')).toBe(0.01);
    // 1 km -> m base is 1000 (an UP-scale).
    expect(factorToBase({ unit: 'متر' }, 'كم')).toBe(1000);
  });

  it('accepts Latin spellings, because Firestore holds both vocabularies', () => {
    expect(factorToBase(sugar, 'g')).toBe(0.001);
    expect(factorToBase(sugar, 'kg')).toBe(1);
    // 1 gram -> kg base is 0.001 (a DOWN-scale, the same direction as جرام -> كجم).
    expect(factorToBase({ unit: 'kg' }, 'gram')).toBe(0.001);
  });

  it('matches unit names case- and whitespace-insensitively', () => {
    expect(factorToBase(sugar, '  GRAM ')).toBe(0.001);
  });

  /**
   * The guard must KEEP refusing these. How many pieces are in a box is a fact
   * about one product's packaging, not a unit definition — a guessed 12 would be
   * a real mis-scaling, which is precisely what this resolver exists to prevent.
   */
  it('still refuses counting and packaging units, which are not derivable', () => {
    for (const packaging of ['قطعة', 'علبة', 'كرتونة', 'حزمة', 'أخرى']) {
      expect(tryFactorToBase(sugar, packaging)).toBeNull();
      expect(() => factorToBase(sugar, packaging)).toThrow(/No UOM conversion/);
    }
  });

  it('still refuses a pair from two DIFFERENT families', () => {
    // Grams and metres are both in the table, but there is no mass/length ratio.
    expect(tryFactorToBase(sugar, 'متر')).toBeNull();
    expect(tryFactorToBase({ unit: 'لتر' }, 'جرام')).toBeNull();
  });

  /**
   * An explicit master-data fact must outrank the built-in table. A product may
   * legitimately be stocked such that a declared ratio differs from the naive
   * unit reading (bulk density, a rounded pack factor), and the master record is
   * the authority.
   */
  it('a declared conversion WINS over the canonical ratio', () => {
    const declared = { unit: 'كجم', uomConversions: [{ fromUnit: 'جرام', factor: 0.5 }] };
    expect(tryFactorToBase(declared, 'جرام')).toBe(0.5);
  });

  it('reports which pairs have a canonical ratio', () => {
    expect(hasCanonicalConversion('جرام', 'كجم')).toBe(true);
    expect(hasCanonicalConversion('قطعة', 'كجم')).toBe(false);
    expect(hasCanonicalConversion('', 'كجم')).toBe(false);
  });

  it('an identical unit is always factor 1, canonical table or not', () => {
    expect(factorToBase(sugar, 'كجم')).toBe(1);
    expect(factorToBase({ unit: 'قطعة' }, 'قطعة')).toBe(1);
  });
});
