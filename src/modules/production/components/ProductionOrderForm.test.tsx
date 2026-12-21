import { describe, test, expect, vi } from 'vitest';
import { computeMaterialAvailability, filterBomOptionsForProduct } from './ProductionOrderForm';

// `./ProductionOrderForm` reaches `src/services/CostCenterService.ts` ->
// `src/services/BaseService.ts` -> `src/lib/firebase.ts`, which calls
// `initializeApp()` + `initializeFirestore()` at IMPORT time. Stub it so
// importing the module under test cannot construct a live Firestore client.
// See audit/static/firebase-reachability.mjs.
vi.mock('../../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const items = [
  { productId: 'rm-a', productName: 'خامة أ', unit: 'kg', quantity: 2, unitCost: 10 },
  { productId: 'rm-b', productName: 'خامة ب', unit: 'pcs', quantity: 1, unitCost: 5, wastePercentage: 10 },
];

describe('filterBomOptionsForProduct', () => {
  const bomOptions = [
    { value: 'bom-a', label: 'قائمة أ' },
    { value: 'bom-b', label: 'قائمة ب' },
  ];
  const boms = [
    { id: 'bom-a', productId: 'prod-1' },
    { id: 'bom-b', productId: 'prod-2' },
  ];

  test('keeps only the BOMs that belong to the selected product', () => {
    const filtered = filterBomOptionsForProduct(bomOptions, boms, 'prod-1');
    expect(filtered.map((o) => o.value)).toEqual(['bom-a']);
  });

  test('returns nothing (never the full list) when the product has no active BOM', () => {
    const filtered = filterBomOptionsForProduct(bomOptions, boms, 'prod-3');
    expect(filtered).toEqual([]);
  });

  test('shows every option before a product is chosen', () => {
    expect(filterBomOptionsForProduct(bomOptions, boms, '')).toEqual(bomOptions);
  });
});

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
