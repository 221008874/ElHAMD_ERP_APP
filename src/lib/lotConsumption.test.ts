import { describe, test, expect } from 'vitest';
import { lotConsumedQuantities } from './lotConsumption';

const snapshot = (items: Array<Record<string, unknown>>) =>
  ({ bomId: 'bom-1', bomName: 'B', bomVersion: '1', items, totalCost: 0 }) as never;

describe('lotConsumedQuantities', () => {
  test('consumes recipe quantity × units produced, waste-adjusted', () => {
    const result = lotConsumedQuantities([
      {
        producedQuantity: 8,
        scrappedQuantity: 2,
        bomSnapshot: snapshot([
          { productId: 'p1', productName: 'كاكاو', unit: 'kg', quantity: 2, unitCost: 10, wastePercentage: 0 },
          { productId: 'p2', productName: 'بندق', unit: 'kg', quantity: 1, unitCost: 20, wastePercentage: 10 },
        ]),
      },
    ]);
    expect(result.lines.find((l) => l.productId === 'p1')!.quantity).toBe(20); // 2 × 10
    expect(result.lines.find((l) => l.productId === 'p2')!.quantity).toBeCloseTo(11, 9); // 1 × 10 × 1.1
    expect(result.ordersWithoutBasis).toBe(0);
  });

  test('aggregates the same component across member orders', () => {
    const result = lotConsumedQuantities([
      { producedQuantity: 5, bomSnapshot: snapshot([{ productId: 'p1', productName: 'A', unit: 'kg', quantity: 2 }]) },
      { producedQuantity: 5, bomSnapshot: snapshot([{ productId: 'p1', productName: 'A', unit: 'kg', quantity: 2 }]) },
    ]);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]!.quantity).toBe(20);
  });

  test('ignores orders that produced nothing', () => {
    const result = lotConsumedQuantities([
      { producedQuantity: 0, scrappedQuantity: 0, bomSnapshot: snapshot([{ productId: 'p1', productName: 'A', unit: 'kg', quantity: 2 }]) },
    ]);
    expect(result.lines).toEqual([]);
    expect(result.ordersWithoutBasis).toBe(0);
  });

  test('reports orders that consumed stock but carry no frozen basis', () => {
    const result = lotConsumedQuantities([
      { producedQuantity: 3, bomSnapshot: undefined },
      // No output: not counted, even without a basis.
      { producedQuantity: 0, bomSnapshot: undefined },
    ]);
    expect(result.ordersWithoutBasis).toBe(1);
    expect(result.lines).toEqual([]);
  });

  test('flags a product consumed in more than one unit instead of summing silently', () => {
    const result = lotConsumedQuantities([
      { producedQuantity: 1, bomSnapshot: snapshot([{ productId: 'p1', productName: 'A', unit: 'kg', quantity: 1 }]) },
      { producedQuantity: 1, bomSnapshot: snapshot([{ productId: 'p1', productName: 'A', unit: 'g', quantity: 500 }]) },
    ]);
    expect(result.mixedUnitProductIds).toEqual(['p1']);
    expect(result.lines).toMatchObject([{ unit: 'kg', quantity: 1 }, { unit: 'g', quantity: 500 }]);
  });
});
