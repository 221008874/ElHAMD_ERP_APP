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
