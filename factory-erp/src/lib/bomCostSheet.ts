import type { BomItem } from '../types/firebase/boms';

/**
 * Cost-sheet math for a BOM.
 *
 * ## What a BOM is
 *
 * `BomItem.quantity` is the recipe quantity for ONE unit of the parent product
 * (see `ProductionService`: consumption is `item.quantity × producedQty × (1 +
 * waste%)`). The BOM's output quantity is therefore one unit, and the material
 * cost of one production unit is simply the sum of the priced lines.
 *
 * ## What this sheet is NOT
 *
 * It is not a batch/mix sheet. It used to compute:
 *
 * - `share % = line qty ÷ Σ component quantities` — only meaningful when every
 *   line is in the SAME unit (a homogeneous mix). For a mixed-unit BOM
 *   (steel sheets + bolts + paint) the sum is dimensionally meaningless.
 * - `cost per unit = total cost ÷ Σ component quantities` — that is the average
 *   price of one input unit, NOT the cost of one finished unit.
 * - `pack cost = total cost × pack ÷ Σ component quantities` — valid only for
 *   the homogeneous-mix reading, where the package is a slice of the mix.
 *
 * Those figures are now either removed or only computed when they are
 * meaningful. A package is priced from the production unit it is made of:
 * `packageSize` is stored in the finished product's unit (ProductsPage shows
 * `${packageSize} ${unit}`), so `pack cost = cost per production unit ×
 * packageSize`. Without a production unit there is no relationship to price,
 * so no pack cost is produced.
 */

export interface CostSheetLineInput {
  productId: string;
  code: string;
  name: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  wastePercentage?: number;
}

export interface CostSheetRow extends Omit<CostSheetLineInput, 'wastePercentage'> {
  wastePercentage: number;
  /**
   * Quantity share of the mix (sums to 100), or `null` when the line units are
   * not uniform. A mixed-unit share is a number without a meaning, so it is
   * not produced at all rather than shown and misinterpreted.
   */
  sharePct: number | null;
  lineTotal: number;
  /** Waste-inclusive line cost — the quantity/cost the shop floor really uses. */
  effectiveTotal: number;
  /**
   * This line's contribution to the package cost, or `null` when no package
   * cost is computed. Sums to `totals.costPerPack`.
   */
  packShare: number | null;
  /** Largest quantity share; only set when shares are meaningful. */
  isTopShare: boolean;
}

export interface CostSheetTotals {
  /**
   * Σ component quantities. Only meaningful when `uniformUnits`; callers must
   * not present it as a batch/output quantity otherwise.
   */
  totalQty: number;
  /** Waste-exclusive material cost of the BOM. */
  totalCost: number;
  /** Waste-inclusive material cost of the BOM (what is consumed/booked). */
  effectiveTotalCost: number;
  /**
   * Material cost of ONE production unit, waste-inclusive.
   *
   * The BOM is the recipe for one output unit, so this equals
   * `effectiveTotalCost`; it exists as its own field so no caller ever derives
   * a per-unit cost by dividing by the sum of component quantities.
   */
  materialCostPerProductionUnit: number;
  /**
   * Cost of one package (`materialCostPerProductionUnit × packageSize`), or
   * `null` when no meaningful package cost exists (no package size, or no
   * production unit to interpret it in).
   */
  costPerPack: number | null;
  /** The package size used, in production units. */
  packageSize: number | null;
  /** True when every line carries the same non-empty unit. */
  uniformUnits: boolean;
  /** The shared unit when `uniformUnits`, else `null`. */
  commonUnit: string | null;
}

export interface CostSheetOptions {
  /** Package size, expressed in the finished product's unit. */
  packageSize?: number | null;
  /**
   * The unit one BOM output is measured in (the finished product's unit).
   * Required for a package cost: without it `packageSize` cannot be related to
   * the production unit.
   */
  productionUnit?: string | null;
}

export interface CostSheet {
  rows: CostSheetRow[];
  totals: CostSheetTotals;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

const unitOf = (line: Pick<CostSheetLineInput, 'unit'>): string => (line.unit ?? '').trim();

/**
 * Build the cost sheet for one set of formula lines (BOM or revision).
 *
 * `packageSize` is only priced when a production unit is supplied: the pack is
 * `perUnitCost × packageSize` and `packageSize` is in production units.
 */
export function computeCostSheet(
  items: CostSheetLineInput[],
  opts?: CostSheetOptions,
): CostSheet {
  // Shares compare quantities, which is only valid inside one unit.
  const firstUnit = items.length > 0 ? unitOf(items[0]!) : '';
  const uniformUnits =
    items.length > 0 && firstUnit !== '' && items.every((i) => unitOf(i) === firstUnit);
  const commonUnit = uniformUnits ? firstUnit : null;

  const totalQty = items.reduce((s, i) => s + num(i.quantity), 0);

  // A package is a number of PRODUCTION units. Without a production unit the
  // package size is just a number we cannot attach to anything.
  const productionUnit = (opts?.productionUnit ?? '').trim();
  const rawPack = opts?.packageSize;
  const pack =
    rawPack != null && Number.isFinite(rawPack) && rawPack > 0 && productionUnit !== ''
      ? rawPack
      : null;

  let topIdx = -1;
  let topShare = -1;
  const rows: CostSheetRow[] = items.map((item, idx) => {
    const qty = num(item.quantity);
    const price = num(item.unitPrice);
    const waste = num(item.wastePercentage);
    const lineTotal = qty * price;
    const effectiveTotal = lineTotal * (1 + waste / 100);
    const sharePct = uniformUnits && totalQty > 0 ? (qty / totalQty) * 100 : null;
    const packShare = pack != null ? effectiveTotal * pack : null;
    if (sharePct != null && sharePct > topShare) {
      topShare = sharePct;
      topIdx = idx;
    }
    return {
      productId: item.productId,
      code: item.code,
      name: item.name,
      quantity: qty,
      unit: item.unit,
      unitPrice: price,
      wastePercentage: waste,
      sharePct,
      lineTotal,
      effectiveTotal,
      packShare,
      isTopShare: false,
    };
  });
  if (topIdx >= 0 && rows[topIdx]) rows[topIdx]!.isTopShare = true;

  const totalCost = rows.reduce((s, r) => s + r.lineTotal, 0);
  const effectiveTotalCost = rows.reduce((s, r) => s + r.effectiveTotal, 0);
  return {
    rows,
    totals: {
      totalQty,
      totalCost,
      effectiveTotalCost,
      // One BOM output unit by definition — never `totalCost / totalQty`.
      materialCostPerProductionUnit: effectiveTotalCost,
      costPerPack: pack != null ? effectiveTotalCost * pack : null,
      packageSize: pack,
      uniformUnits,
      commonUnit,
    },
  };
}

/** Adapt stored BOM items to the cost-sheet input. */
export function bomItemsToCostInput(items: BomItem[]): CostSheetLineInput[] {
  return (items ?? []).map((i) => ({
    productId: i.productId,
    code: i.productCode ?? '',
    name: i.productName ?? '',
    quantity: num(i.quantity),
    unit: i.unit ?? '',
    unitPrice: num(i.unitCost),
    wastePercentage: num(i.wastePercentage),
  }));
}
