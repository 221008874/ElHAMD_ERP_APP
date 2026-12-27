import { describe, test, expect, vi } from 'vitest';
import { computeMaterialAvailability, filterBomOptionsForProduct, resolveStockUnitFactors } from './ProductionOrderForm';
import type { Product } from '../../../types/firebase/products';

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

describe('resolveStockUnitFactors', () => {
  const product = (over: Partial<Product> & { id: string }): Product => ({
    code: 'P',
    name: 'P',
    unit: 'kg',
    isActive: true,
    ...over,
  } as Product);

  test('resolves a canonical metric ratio (gram line, kg-stocked product)', () => {
    // The completion guard accepts this via UomService, so the preview must too.
    const factors = resolveStockUnitFactors(
      [{ productId: 'rm', unit: 'g' }],
      [product({ id: 'rm', unit: 'kg' })],
    );
    expect(factors.get('rm')).toBeCloseTo(0.001, 12);
  });

  test('a conversion declared on the product master wins', () => {
    const factors = resolveStockUnitFactors(
      [{ productId: 'rm', unit: 'box' }],
      [product({ id: 'rm', unit: 'pcs', uomConversions: [{ fromUnit: 'box', factor: 12 }] })],
    );
    expect(factors.get('rm')).toBe(12);
  });

  test('an unresolvable line is absent (the completion guard still refuses it)', () => {
    const factors = resolveStockUnitFactors(
      [{ productId: 'rm', unit: 'box' }],
      [product({ id: 'rm', unit: 'pcs' })],
    );
    expect(factors.has('rm')).toBe(false);
  });

  test('a line whose product is not loaded is absent', () => {
    expect(resolveStockUnitFactors([{ productId: 'ghost', unit: 'kg' }], []).size).toBe(0);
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

  test('mixed availability: one sufficient, one short (multi-component order)', () => {
    const rows = computeMaterialAvailability(items, 10, new Map([['rm-a', 25], ['rm-b', 5]]));
    expect(rows).toHaveLength(2);
    // rm-a: sufficient
    expect(rows[0]).toMatchObject({ required: 20, onHand: 25, short: false, shortage: 0 });
    // rm-b: short (waste-adjusted required 11, on-hand 5)
    expect(rows[1]).toMatchObject({ required: 11, onHand: 5, short: true, shortage: 6 });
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

  test('converts on-hand stock from base unit to recipe unit (gram line, kg stock)', () => {
    // Product stocked in kg; BOM line authored in g; factor = 0.001 (g→kg).
    // 2 kg stock = 2000 g on-hand; 500 g × 10 pieces = 5000 g required → short 3000 g.
    const factors = new Map([['rm-a', 0.001]]);
    const rows = computeMaterialAvailability(
      [{ productId: 'rm-a', productName: 'سكر', unit: 'g', quantity: 500 }],
      10,
      new Map([['rm-a', 2]]),
      factors,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.required).toBe(5000);
    expect(rows[0]!.onHand).toBe(2000);
    expect(rows[0]!.short).toBe(true);
    expect(rows[0]!.shortage).toBe(3000);
  });

  test('no conversion when recipe unit equals stock unit (factor 1)', () => {
    const factors = new Map([['rm-a', 1]]);
    const rows = computeMaterialAvailability(
      [{ productId: 'rm-a', productName: 'صلب', unit: 'kg', quantity: 2 }],
      10,
      new Map([['rm-a', 25]]),
      factors,
    );
    expect(rows[0]!.required).toBe(20);
    expect(rows[0]!.onHand).toBe(25);
    expect(rows[0]!.short).toBe(false);
  });

  test('missing factor falls back to 1 and compares unscaled', () => {
    const rows = computeMaterialAvailability(
      [{ productId: 'rm-a', productName: 'سكر', unit: 'g', quantity: 500 }],
      10,
      new Map([['rm-a', 2]]),
    );
    expect(rows[0]!.required).toBe(5000);
    expect(rows[0]!.onHand).toBe(2);
    expect(rows[0]!.short).toBe(true);
  });
});
