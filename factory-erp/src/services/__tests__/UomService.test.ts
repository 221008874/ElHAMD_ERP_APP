import { describe, it, expect } from 'vitest';
import { baseUnitOf, factorToBase, convertQuantity, toBaseQuantity } from '../UomService';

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

  it('throws on unknown units', () => {
    expect(() => factorToBase(widget, 'crate')).toThrow(/No UOM conversion/);
    expect(() => convertQuantity(widget, 1, 'crate', 'pcs')).toThrow(/No UOM conversion/);
  });

  it('throws on non-positive factors', () => {
    const bad = { unit: 'pcs', uomConversions: [{ fromUnit: 'box', factor: 0 }] };
    expect(() => factorToBase(bad, 'box')).toThrow(/No UOM conversion/);
  });
});
