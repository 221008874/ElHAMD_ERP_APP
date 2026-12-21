import { describe, test, expect } from 'vitest';
import { computeCostSheet, bomItemsToCostInput } from './bomCostSheet';

// Real factory fixture: mix sheet "الخلطة رقم ٣" (qty × price/kg,
// shares, batch + pack totals verified against the sheet).
const MIX_3 = [
  { productId: 'sugar', code: 'RM-SUG', name: 'سكر', quantity: 225, unit: 'kg', unitPrice: 25 },
  { productId: 'oil', code: 'RM-OIL', name: 'زيت اسبريد', quantity: 143, unit: 'kg', unitPrice: 105 },
  { productId: 'milk', code: 'RM-MLK', name: 'لبن كامل الدسم', quantity: 8, unit: 'kg', unitPrice: 248 },
  { productId: 'lec', code: 'RM-LEC', name: 'ليسيثين', quantity: 5, unit: 'kg', unitPrice: 40 },
  { productId: 'dmsh', code: 'RM-DMS', name: 'ضمش', quantity: 50, unit: 'kg', unitPrice: 94 },
  { productId: 'cacaod', code: 'RM-CCD', name: 'كاكاو غامق', quantity: 1, unit: 'kg', unitPrice: 490 },
  { productId: 'cacaor', code: 'RM-CCR', name: 'كاكاو احمر', quantity: 5, unit: 'kg', unitPrice: 490 },
  { productId: 'cacaol', code: 'RM-CCL', name: 'كاكاو فاتح', quantity: 4, unit: 'kg', unitPrice: 470 },
  { productId: 'mal', code: 'RM-MAL', name: 'مالينزي', quantity: 15, unit: 'kg', unitPrice: 130 },
  { productId: 'peanut', code: 'RM-PNT', name: 'فول سوداني', quantity: 0, unit: 'kg', unitPrice: 110 },
  { productId: 'pgpr', code: 'RM-PGP', name: 'بي جي ار', quantity: 0.3, unit: 'kg', unitPrice: 550 },
  { productId: 'salt', code: 'RM-SLT', name: 'ملح', quantity: 0, unit: 'kg', unitPrice: 10 },
  { productId: 'molto', code: 'RM-MLT', name: 'مولتو', quantity: 9, unit: 'kg', unitPrice: 43 },
  { productId: 'ayoil', code: 'RM-AYO', name: 'زيت عياد', quantity: 0, unit: 'kg', unitPrice: 80 },
  { productId: 'dimo', code: 'RM-DIM', name: 'ديمودان', quantity: 4.5, unit: 'kg', unitPrice: 115 },
  { productId: 'hazf', code: 'RM-HZF', name: 'طعم البندق', quantity: 0, unit: 'kg', unitPrice: 490 },
  { productId: 'haz', code: 'RM-HAZ', name: 'بندق', quantity: 0, unit: 'kg', unitPrice: 1200 },
  { productId: 'cmf', code: 'RM-CMF', name: 'طعم الحليب المكثف', quantity: 0, unit: 'kg', unitPrice: 490 },
  { productId: 'van', code: 'RM-VAN', name: 'فانيليا', quantity: 0, unit: 'kg', unitPrice: 350 },
];

const r2 = (n: number) => Math.round(n * 100) / 100;
// Sheet displays shares with 1 decimal.
const r1 = (n: number) => Math.round(n * 10) / 10;

describe('bomCostSheet: factory mix-sheet math', () => {
  test('line totals = qty x unit price (sheet column سعر الخلطة)', () => {
    const sheet = computeCostSheet(MIX_3);
    const byId = new Map(sheet.rows.map((r) => [r.productId, r]));
    expect(byId.get('sugar')!.lineTotal).toBe(5625);
    expect(byId.get('oil')!.lineTotal).toBe(15015);
    expect(byId.get('dimo')!.lineTotal).toBe(517.5);
    expect(byId.get('peanut')!.lineTotal).toBe(0);
  });

  test('shares = qty ÷ batch qty, summing to 100 (sheet column النسبة)', () => {
    const sheet = computeCostSheet(MIX_3);
    const byId = new Map(sheet.rows.map((r) => [r.productId, r]));
    expect(r1(byId.get('sugar')!.sharePct)).toBe(47.9);
    expect(r1(byId.get('oil')!.sharePct)).toBe(30.4);
    expect(r1(byId.get('mal')!.sharePct)).toBe(3.2);
    const sum = sheet.rows.reduce((s, r) => s + r.sharePct, 0);
    expect(sum).toBeCloseTo(100, 9);
  });

  test('batch totals match the sheet footer (469.8 / 35363.5)', () => {
    const { totals } = computeCostSheet(MIX_3);
    expect(r2(totals.totalQty)).toBe(469.8);
    expect(r2(totals.totalCost)).toBe(35363.5);
    expect(r2(totals.costPerUnit!)).toBe(75.27);
  });

  test('per-pack cost for a 0.2kg pack (sheet column سعر العبوة)', () => {
    // NOTE: the sheet's own footer cell (15.054074013) disagrees with its
    // column sum (15.0547) — a stale/manual cell. The column sum, i.e.
    // batchCost × pack ÷ batchQty, is authoritative and is asserted here.
    const sheet = computeCostSheet(MIX_3, { packageSize: 0.2 });
    expect(r2(sheet.totals.costPerPack!)).toBe(15.05);
    expect(sheet.totals.costPerPack!).toBeCloseTo((35363.5 * 0.2) / 469.8, 9);
    const byId = new Map(sheet.rows.map((r) => [r.productId, r]));
    expect(byId.get('sugar')!.packShare!).toBeCloseTo(2.394636015, 6);
    expect(byId.get('oil')!.packShare!).toBeCloseTo(6.392081737, 6);
    const packSum = sheet.rows.reduce((s, r) => s + (r.packShare ?? 0), 0);
    expect(packSum).toBeCloseTo(sheet.totals.costPerPack!, 9);
  });

  test('no pack readout without a package size', () => {
    const sheet = computeCostSheet(MIX_3);
    expect(sheet.totals.costPerPack).toBeNull();
    expect(sheet.rows.every((r) => r.packShare === null)).toBe(true);
  });

  test('largest share is flagged (sheet green highlight)', () => {
    const sheet = computeCostSheet(MIX_3);
    const tops = sheet.rows.filter((r) => r.isTopShare);
    expect(tops).toHaveLength(1);
    expect(tops[0]!.productId).toBe('sugar');
  });

  test('waste inflates the effective cost only', () => {
    const sheet = computeCostSheet([
      { productId: 'a', code: 'A', name: 'A', quantity: 100, unit: 'kg', unitPrice: 10, wastePercentage: 5 },
    ]);
    expect(sheet.rows[0]!.lineTotal).toBe(1000);
    expect(sheet.rows[0]!.effectiveTotal).toBe(1050);
    expect(sheet.totals.totalCost).toBe(1000);
    expect(sheet.totals.effectiveTotalCost).toBe(1050);
  });

  test('empty formula degrades to zeros, never NaN', () => {
    const sheet = computeCostSheet([]);
    expect(sheet.rows).toEqual([]);
    expect(sheet.totals.totalQty).toBe(0);
    expect(sheet.totals.totalCost).toBe(0);
    expect(sheet.totals.costPerUnit).toBeNull();
    expect(sheet.totals.costPerPack).toBeNull();
  });

  test('bomItemsToCostInput maps stored BOM items', () => {
    const rows = bomItemsToCostInput([
      { productId: 'p1', productCode: 'C1', productName: 'N1', quantity: 2, unit: 'kg', unitCost: 50, wastePercentage: 10 },
    ]);
    expect(rows[0]).toMatchObject({ productId: 'p1', code: 'C1', name: 'N1', quantity: 2, unit: 'kg', unitPrice: 50, wastePercentage: 10 });
  });
});
