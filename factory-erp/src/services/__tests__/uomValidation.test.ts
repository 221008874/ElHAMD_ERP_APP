/**
 * Unit-of-measure coherence for a product master record.
 *
 * Pure and dependency-free, so the boundary that stores the data and the test
 * that proves the refusal share one implementation.
 */
import { describe, it, expect } from 'vitest';
import { assertUomCoherent } from '../uomValidation';

describe('assertUomCoherent', () => {
  it('accepts a coherent unit model', () => {
    expect(() => assertUomCoherent({
      unit: 'كجم',
      baseUnit: 'كجم',
      uomConversions: [{ fromUnit: 'جرام', factor: 0.001 }, { fromUnit: 'علبة', factor: 12 }],
    })).not.toThrow();
  });

  it('accepts a conversion from a display unit that differs from the stock unit', () => {
    expect(() => assertUomCoherent({
      unit: 'box', baseUnit: 'pcs', uomConversions: [{ fromUnit: 'box', factor: 12 }],
    })).not.toThrow();
  });

  it('accepts a product with no conversions', () => {
    expect(() => assertUomCoherent({ unit: 'قطعة' })).not.toThrow();
  });

  it('refuses a conversion from the product\'s own unit', () => {
    expect(() => assertUomCoherent({
      unit: 'كجم',
      uomConversions: [{ fromUnit: 'كجم', factor: 1000 }],
    })).toThrow(/هي وحدة المخزون نفسها/);
  });

  it('refuses a conversion from the BASE unit even when it differs from unit', () => {
    expect(() => assertUomCoherent({
      unit: 'علبة',
      baseUnit: 'قطعة',
      uomConversions: [{ fromUnit: ' قطعة ', factor: 1 }],
    })).toThrow(/هي وحدة المخزون نفسها/);
  });

  it('refuses a duplicated source unit (the second would be silently shadowed)', () => {
    expect(() => assertUomCoherent({
      unit: 'كجم',
      uomConversions: [{ fromUnit: 'جرام', factor: 0.001 }, { fromUnit: 'جرام', factor: 0.01 }],
    })).toThrow(/تحويل مكرر/);
  });

  it('refuses a zero, negative or non-finite factor', () => {
    for (const factor of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '12' as unknown as number]) {
      expect(() => assertUomCoherent({ unit: 'كجم', uomConversions: [{ fromUnit: 'جرام', factor }] }))
        .toThrow(/معامل التحويل/);
    }
  });

  it('refuses an empty source unit', () => {
    expect(() => assertUomCoherent({ unit: 'كجم', uomConversions: [{ fromUnit: ' ', factor: 1 }] }))
      .toThrow(/الوحدة المصدر مطلوبة/);
  });
});
