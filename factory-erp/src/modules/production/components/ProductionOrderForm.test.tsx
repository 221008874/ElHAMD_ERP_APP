import { describe, test, expect } from 'vitest';
import { computeMaterialAvailability } from './ProductionOrderForm';

const items = [
  { productId: 'rm-a', productName: 'خامة أ', unit: 'kg', quantity: 2, unitCost: 10 },
  { productId: 'rm-b', productName: 'خامة ب', unit: 'pcs', quantity: 1, unitCost: 5, wastePercentage: 10 },
];

describe('computeMaterialAvailability', () => {
  test('sufficient stock is not short', () => {
    const rows = computeMaterialAvailability(items, 10, new Map([['rm-a', 25], ['rm-b', 50]]));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ required: 20, onHand: 25, short: false, shortage: 0 });
    // waste-adjusted: 1 × 10 × 1.1 = 11
    expect(rows[1]).toMatchObject({ required: 11, onHand: 50, short: false, shortage: 0 });
  });

  test('short stock reports the shortage amount', () => {
    const rows = computeMaterialAvailability(items, 10, new Map([['rm-a', 5]]));
    expect(rows[0]).toMatchObject({ required: 20, onHand: 5, short: true, shortage: 15 });
    // missing entry counts as zero on-hand
    expect(rows[1]).toMatchObject({ required: 11, onHand: 0, short: true, shortage: 11 });
  });

  test('accepts a plain record lookup and rounds float math', () => {
    const rows = computeMaterialAvailability(
      [{ productId: 'rm-c', productName: 'خامة ج', unit: 'kg', quantity: 0.1, unitCost: 1 }],
      3,
      { 'rm-c': 0.3 },
    );
    expect(rows[0]!.required).toBe(0.3);
    expect(rows[0]!.short).toBe(false);
  });

  test('empty BOM yields no rows (preview stays hidden)', () => {
    expect(computeMaterialAvailability([], 10, new Map())).toEqual([]);
  });
});
