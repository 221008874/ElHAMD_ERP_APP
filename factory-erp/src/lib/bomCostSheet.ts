import type { BomItem } from '../types/firebase/boms';

/**
 * Formula cost-sheet math (mirrors the factory's mix sheet: الخلطة رقم ٣).
 *
 * Per line: quantity × unit price = line total; share % = line qty ÷ batch
 * qty; pack contribution = line total × pack size ÷ batch qty. Totals:
 * batch qty, batch cost, cost per batch unit, cost per finished pack.
 * Waste inflates an "effective" line/batch cost shown alongside the base.
 *
 * Pure + unit-agnostic: shares are quantity fractions exactly as entered
 * (the sheet assumes uniform units, e.g. all-kg). Full precision here;
 * callers round for display.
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
  sharePct: number;
  lineTotal: number;
  effectiveTotal: number;
  packShare: number | null;
  isTopShare: boolean;
}

export interface CostSheetTotals {
  totalQty: number;
  totalCost: number;
  effectiveTotalCost: number;
  costPerUnit: number | null;
  effectiveCostPerUnit: number | null;
  costPerPack: number | null;
  effectiveCostPerPack: number | null;
  packageSize: number | null;
}

export interface CostSheet {
  rows: CostSheetRow[];
  totals: CostSheetTotals;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Build the cost sheet for one set of formula lines (BOM or revision). */
export function computeCostSheet(
  items: CostSheetLineInput[],
  opts?: { packageSize?: number | null },
): CostSheet {
  const totalQty = items.reduce((s, i) => s + num(i.quantity), 0);
  const pack = opts?.packageSize != null && opts.packageSize > 0 ? opts.packageSize : null;

  let topIdx = -1;
  let topShare = -1;
  const rows: CostSheetRow[] = items.map((item, idx) => {
    const qty = num(item.quantity);
    const price = num(item.unitPrice);
    const waste = num(item.wastePercentage);
    const lineTotal = qty * price;
    const sharePct = totalQty > 0 ? (qty / totalQty) * 100 : 0;
    const effectiveTotal = lineTotal * (1 + waste / 100);
    const packShare = pack != null && totalQty > 0 ? (lineTotal * pack) / totalQty : null;
    if (sharePct > topShare) {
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
      costPerUnit: totalQty > 0 ? totalCost / totalQty : null,
      effectiveCostPerUnit: totalQty > 0 ? effectiveTotalCost / totalQty : null,
      costPerPack: pack != null && totalQty > 0 ? (totalCost * pack) / totalQty : null,
      effectiveCostPerPack: pack != null && totalQty > 0 ? (effectiveTotalCost * pack) / totalQty : null,
      packageSize: pack,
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
