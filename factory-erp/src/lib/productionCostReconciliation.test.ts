import { describe, test, expect } from 'vitest';
import { reconcileMaterialCosts } from './productionCostReconciliation';

describe('reconcileMaterialCosts', () => {
  test('agreeing figures are within tolerance', () => {
    const r = reconcileMaterialCosts(100, 100, 10)!;
    expect(r.difference).toBe(0);
    expect(r.differencePct).toBe(0);
    expect(r.exceedsTolerance).toBe(false);
  });

  test('a gap above the tolerance is flagged, in either direction', () => {
    const routingHigher = reconcileMaterialCosts(120, 100, 10)!;
    expect(routingHigher.difference).toBe(20);
    expect(routingHigher.differencePct).toBeCloseTo((20 / 120) * 100, 9);
    expect(routingHigher.exceedsTolerance).toBe(true);

    const bomHigher = reconcileMaterialCosts(100, 120, 10)!;
    expect(bomHigher.difference).toBe(-20);
    expect(bomHigher.differencePct).toBeCloseTo((20 / 120) * 100, 9);
    expect(bomHigher.exceedsTolerance).toBe(true);
  });

  test('exactly at the tolerance does not warn (strictly greater)', () => {
    // 100 vs 110 → 9.09% of 110, under 10
    expect(reconcileMaterialCosts(100, 110, 10)!.exceedsTolerance).toBe(false);
    // 200 vs 100 → 50% of 200
    const fifty = reconcileMaterialCosts(200, 100, 50)!;
    expect(fifty.differencePct).toBe(50);
    expect(fifty.exceedsTolerance).toBe(false);
  });

  test('tolerance 0 warns on any non-zero difference', () => {
    expect(reconcileMaterialCosts(100, 100, 0)!.exceedsTolerance).toBe(false);
    expect(reconcileMaterialCosts(100, 100.01, 0)!.exceedsTolerance).toBe(true);
  });

  test('a missing or invalid figure yields no reconciliation at all', () => {
    expect(reconcileMaterialCosts(undefined, 100, 10)).toBeNull();
    expect(reconcileMaterialCosts(100, null, 10)).toBeNull();
    expect(reconcileMaterialCosts(NaN, 100, 10)).toBeNull();
    expect(reconcileMaterialCosts(-1, 100, 10)).toBeNull();
  });

  test('zero-cost sides are handled without dividing by zero', () => {
    // A free BOM against a positive standard is a 100% gap.
    const free = reconcileMaterialCosts(100, 0, 10)!;
    expect(free.differencePct).toBe(100);
    expect(free.exceedsTolerance).toBe(true);
    // Both zero: nothing to warn about.
    const bothZero = reconcileMaterialCosts(0, 0, 10)!;
    expect(bothZero.differencePct).toBe(0);
    expect(bothZero.exceedsTolerance).toBe(false);
  });

  test('a negative tolerance is treated as 0 rather than suppressing every warning', () => {
    expect(reconcileMaterialCosts(100, 120, -5)!.exceedsTolerance).toBe(true);
  });
});
