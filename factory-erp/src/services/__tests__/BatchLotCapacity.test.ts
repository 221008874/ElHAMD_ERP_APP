import { describe, expect, it } from 'vitest';
import { batchLineWeightKg, checkLotCapacity } from '../BatchLotCapacity';

const line = (
  productId: string,
  quantity: number,
  items: Array<{ productId: string; unit: string; quantity: number; wastePercentage?: number }>,
) => ({ productId, bomId: `bom-${productId}`, quantity, items });

describe('batchLotCapacity', () => {
  it('converts grams and kilograms to a common weight', () => {
    const measured = batchLineWeightKg(
      line('p1', 10, [
        { productId: 'm1', unit: 'كجم', quantity: 2 },
        { productId: 'm2', unit: 'جم', quantity: 500 },
      ]),
      10,
    );
    expect(measured?.kg).toBeCloseTo(25, 6);
    expect(measured?.complete).toBe(true);
  });

  it('allows a batch that fits the remaining lot weight', () => {
    const result = checkLotCapacity({
      lines: [
        line('p1', 100, [{ productId: 'm1', unit: 'كجم', quantity: 2 }]),
        line('p2', 50, [{ productId: 'm2', unit: 'كجم', quantity: 1 }]),
      ],
      lotWeightKg: 300,
    });
    expect(result.checked).toBe(true);
    expect(result.complete).toBe(true);
    expect(result.feasible).toBe(true);
    expect(result.requiredKg).toBeCloseTo(250, 6);
    expect(result.shortageKg).toBe(0);
    expect(result.suggestedQuantities).toEqual([100, 50]);
  });

  it('blocks and proposes proportional quantities when the lot is short', () => {
    const result = checkLotCapacity({
      lines: [
        line('p1', 100, [{ productId: 'm1', unit: 'كجم', quantity: 2 }]), // 200 kg
        line('p2', 50, [{ productId: 'm2', unit: 'كجم', quantity: 1 }]), // 50 kg
      ],
      lotWeightKg: 220,
    });
    expect(result.feasible).toBe(false);
    expect(result.shortageKg).toBeCloseTo(30, 6);
    expect(result.suggestedQuantities[0]).toBeLessThan(100);
    expect(result.suggestedQuantities[1]).toBeLessThan(50);
    const suggestedKg = result.suggestedQuantities[0] * 2 + result.suggestedQuantities[1] * 1;
    expect(suggestedKg).toBeLessThanOrEqual(220 + 1e-6);
  });

  it('accounts for weight already allocated to earlier lot members', () => {
    const result = checkLotCapacity({
      lines: [line('p1', 100, [{ productId: 'm1', unit: 'كجم', quantity: 2 }])],
      lotWeightKg: 300,
      allocatedWeightKg: 120,
    });
    expect(result.availableKg).toBe(180);
    expect(result.feasible).toBe(false);
    expect(result.shortageKg).toBeCloseTo(20, 6);
  });

  it('marks a result incomplete when a component has no mass unit', () => {
    const result = checkLotCapacity({
      lines: [line('p1', 10, [{ productId: 'm1', unit: 'قطعة', quantity: 4 }])],
      lotWeightKg: 100,
    });
    expect(result.complete).toBe(false);
    expect(result.feasible).toBe(false);
    expect(result.lines[0].excludedComponents).toBe(1);
  });

  it('skips the check when the lot has no weight cap', () => {
    const result = checkLotCapacity({
      lines: [line('p1', 10, [{ productId: 'm1', unit: 'كجم', quantity: 999 }])],
    });
    expect(result.checked).toBe(false);
    expect(result.feasible).toBe(true);
  });

  it('honours waste when measuring the load', () => {
    const measured = batchLineWeightKg(
      line('p1', 10, [{ productId: 'm1', unit: 'كجم', quantity: 1, wastePercentage: 10 }]),
      10,
    );
    expect(measured?.kg).toBeCloseTo(11, 6);
  });
});