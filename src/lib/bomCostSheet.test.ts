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

  test('shares = qty ÷ Σ quantities, only because every line is in the same unit', () => {
    const sheet = computeCostSheet(MIX_3);
    expect(sheet.totals.uniformUnits).toBe(true);
    expect(sheet.totals.commonUnit).toBe('kg');
    const byId = new Map(sheet.rows.map((r) => [r.productId, r]));
    expect(r1(byId.get('sugar')!.sharePct!)).toBe(47.9);
    expect(r1(byId.get('oil')!.sharePct!)).toBe(30.4);
    expect(r1(byId.get('mal')!.sharePct!)).toBe(3.2);
    const sum = sheet.rows.reduce((s, r) => s + (r.sharePct ?? 0), 0);
    expect(sum).toBeCloseTo(100, 9);
  });

  test('unit-cost totals: material cost and the cost of ONE production unit', () => {
    const { totals } = computeCostSheet(MIX_3);
    expect(r2(totals.totalQty)).toBe(469.8);
    expect(r2(totals.totalCost)).toBe(35363.5);
    // The BOM is the recipe for one output unit, so the per-unit figure is the
    // BOM total itself - never totalCost ÷ Σ component quantities.
    expect(totals.materialCostPerProductionUnit).toBe(totals.effectiveTotalCost);
    expect(r2(totals.materialCostPerProductionUnit)).toBe(35363.5);
  });

  test('per-pack cost = per-production-unit cost × package size (in product units)', () => {
    // packageSize is stored in the finished product's unit (0.2 kg per pack),
    // so a pack costs 0.2 of one production unit.
    const sheet = computeCostSheet(MIX_3, { packageSize: 0.2, productionUnit: 'kg' });
    expect(r2(sheet.totals.costPerPack!)).toBe(7072.7);
    expect(sheet.totals.costPerPack!).toBeCloseTo(sheet.totals.materialCostPerProductionUnit * 0.2, 9);
    const byId = new Map(sheet.rows.map((r) => [r.productId, r]));
    expect(byId.get('sugar')!.packShare!).toBeCloseTo(5625 * 0.2, 9);
    expect(byId.get('oil')!.packShare!).toBeCloseTo(15015 * 0.2, 9);
    const packSum = sheet.rows.reduce((s, r) => s + (r.packShare ?? 0), 0);
    expect(packSum).toBeCloseTo(sheet.totals.costPerPack!, 9);
  });

  test('no pack readout without a package size', () => {
    const sheet = computeCostSheet(MIX_3);
    expect(sheet.totals.costPerPack).toBeNull();
    expect(sheet.rows.every((r) => r.packShare === null)).toBe(true);
  });

  test('no pack cost without a production unit to interpret the package size', () => {
    // A package size alone is a number with no unit relationship.
    const sheet = computeCostSheet(MIX_3, { packageSize: 0.2 });
    expect(sheet.totals.costPerPack).toBeNull();
    expect(sheet.totals.packageSize).toBeNull();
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
    // The material really issued for one unit includes the waste.
    expect(sheet.totals.materialCostPerProductionUnit).toBe(1050);
  });

  test('empty formula degrades to zeros, never NaN', () => {
    const sheet = computeCostSheet([]);
    expect(sheet.rows).toEqual([]);
    expect(sheet.totals.totalQty).toBe(0);
    expect(sheet.totals.totalCost).toBe(0);
    expect(sheet.totals.materialCostPerProductionUnit).toBe(0);
    expect(sheet.totals.costPerPack).toBeNull();
    expect(sheet.totals.uniformUnits).toBe(false);
    expect(sheet.totals.commonUnit).toBeNull();
  });

  test('mixed units: no share percentage and no top-share highlight', () => {
    const sheet = computeCostSheet([
      { productId: 'steel', code: 'S', name: 'صاج', quantity: 2, unit: 'قطعة', unitPrice: 100 },
      { productId: 'bolt', code: 'B', name: 'مسمار', quantity: 8, unit: 'قطعة', unitPrice: 1 },
      { productId: 'paint', code: 'P', name: 'دهان', quantity: 0.5, unit: 'كجم', unitPrice: 40 },
    ]);
    expect(sheet.totals.uniformUnits).toBe(false);
    expect(sheet.totals.commonUnit).toBeNull();
    expect(sheet.rows.every((r) => r.sharePct === null)).toBe(true);
    expect(sheet.rows.every((r) => !r.isTopShare)).toBe(true);
    // The per-unit material cost still comes from the priced lines.
    expect(sheet.totals.materialCostPerProductionUnit).toBe(2 * 100 + 8 * 1 + 0.5 * 40);
  });

  test('convertible-looking but different unit strings are treated as incompatible', () => {
    // kg and g are convertible in reality, but this pure function has no
    // conversion table: equal strings are the only safe test.
    const sheet = computeCostSheet([
      { productId: 'a', code: 'A', name: 'A', quantity: 1, unit: 'kg', unitPrice: 10 },
      { productId: 'b', code: 'B', name: 'B', quantity: 500, unit: 'g', unitPrice: 0.02 },
    ]);
    expect(sheet.totals.uniformUnits).toBe(false);
    expect(sheet.rows.every((r) => r.sharePct === null)).toBe(true);
  });

  test('pack cost is independent of component-unit uniformity', () => {
    // The package is measured in PRODUCTION units, so a mixed-unit BOM can
    // still be packaged meaningfully.
    const sheet = computeCostSheet(
      [
        { productId: 'steel', code: 'S', name: 'صاج', quantity: 2, unit: 'قطعة', unitPrice: 100 },
        { productId: 'paint', code: 'P', name: 'دهان', quantity: 0.5, unit: 'كجم', unitPrice: 40 },
      ],
      { packageSize: 10, productionUnit: 'قطعة' },
    );
    expect(sheet.totals.costPerPack).toBe(sheet.totals.materialCostPerProductionUnit * 10);
  });

  test('bomItemsToCostInput maps stored BOM items', () => {
    const rows = bomItemsToCostInput([
      { productId: 'p1', productCode: 'C1', productName: 'N1', quantity: 2, unit: 'kg', unitCost: 50, wastePercentage: 10 },
    ]);
    expect(rows[0]).toMatchObject({ productId: 'p1', code: 'C1', name: 'N1', quantity: 2, unit: 'kg', unitPrice: 50, wastePercentage: 10 });
  });
});
