/**
 * The BOM FORM boundary — I1: a fresh component line must not be a valid
 * zero-cost line.
 *
 * `unitCost` was a required `z.number().min(0)`, which meant the form had to
 * pre-seed `0` — and `0` passes `.min(0)`, so a component nobody priced produced
 * a valid zero-cost BOM. These tests pin the distinction the schema now makes:
 * "not entered yet" is representable in the input and refused at the boundary,
 * while an explicit `0` is accepted as the real business value it is.
 */
import { describe, test, expect } from 'vitest';
import { bomFormSchema } from './bomSchema';

const base = {
  productId: 'fg-1',
  name: 'Assembly',
  version: '1.0',
};

const line = (over: Record<string, unknown> = {}) => ({
  productId: 'comp-1',
  productCode: 'C1',
  productName: 'Component',
  quantity: 2,
  unit: 'pcs',
  ...over,
});

function parse(items: unknown[]) {
  return bomFormSchema.safeParse({ ...base, items });
}

describe('bomFormSchema — line unit cost', () => {
  test('refuses a line whose cost was never entered', () => {
    const result = parse([line()]);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toMatch(/تكلفة الوحدة مطلوبة/);
    }
  });

  test('refuses a line whose cost is null', () => {
    expect(parse([line({ unitCost: null })]).success).toBe(false);
  });

  test('refuses a non-finite cost', () => {
    expect(parse([line({ unitCost: Number.NaN })]).success).toBe(false);
    expect(parse([line({ unitCost: Number.POSITIVE_INFINITY })]).success).toBe(false);
  });

  test('refuses a negative cost', () => {
    expect(parse([line({ unitCost: -1 })]).success).toBe(false);
  });

  test('ACCEPTS an explicit zero — a free component is a real value', () => {
    expect(parse([line({ unitCost: 0 })]).success).toBe(true);
  });

  test('accepts a positive cost', () => {
    expect(parse([line({ unitCost: 42.5 })]).success).toBe(true);
  });

  test('refuses the WHOLE BOM when only one of several lines is unpriced', () => {
    // Zeroing the unpriced line would produce a BOM that looks fully priced
    // while costing that component at zero.
    const result = parse([
      line({ productId: 'comp-1', unitCost: 5 }),
      line({ productId: 'comp-2' }),
    ]);
    expect(result.success).toBe(false);
  });

  test('still enforces the other line invariants (not weakened by the cost change)', () => {
    expect(parse([line({ unitCost: 5, quantity: 0 })]).success).toBe(false);
    expect(parse([line({ unitCost: 5, productId: '' })]).success).toBe(false);
    expect(parse([line({ unitCost: 5, unit: '' })]).success).toBe(false);
    expect(parse([]).success).toBe(false);
  });

  test('still enforces the effective-date ordering rule', () => {
    const bad = bomFormSchema.safeParse({
      ...base,
      items: [line({ unitCost: 5 })],
      effectiveFrom: '2026-05-01',
      effectiveTo: '2026-04-01',
    });
    expect(bad.success).toBe(false);
  });
});
