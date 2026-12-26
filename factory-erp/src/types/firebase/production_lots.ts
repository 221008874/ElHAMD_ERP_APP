import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';
import type { BomItem } from './boms';
import { productUnitKey } from '../../services/UomService';

/**
 * تشغيلة (production lot / batch) — ONE material load charged into the machine.
 *
 * A spread-chocolate line is the canonical case: the mixer is charged once with
 * the full material requirement (say 300 kg across every component), and that
 * single load is then packed into DIFFERENT finished SKUs — 200 g jars, 500 g
 * tubs, … — in the same run. One order per SKU would issue materials per order
 * and physically lie about the machine; the lot is the truth the ledger had
 * been missing.
 *
 * A lot is therefore:
 *  - `plannedQuantities` — the AGGREGATED component requirement of every member
 *    order (BOM line × order quantity × waste%), computed by
 *    `computeLotPlannedQuantities` and re-derived at start. For a same-BOM lot
 *    it equals what a single bulk order would have consumed.
 *  - `issuedQuantities` — what the machine actually took, entered by the
 *    operator at start. Ledger bookkeeping is UNCHANGED: each order's completion
 *    still consumes `basis.items × (produced + scrap)` and posts its own F1-F5,
 *    so stock levels, WIP and inventory valuation stay exactly as they were.
 *    The lot records the load as the shop floor ran it (per-component variance
 *    and a weights reference) WITHOUT a second, competing accounting path.
 *
 * Deliberately NOT here: stock decrements, journal entries, per-order costs.
 * `stock_lots` is a different concept — inventory batch traceability
 * (lotNumber/expiry/FEFO); this is the shop-floor grouping of orders sharing
 * one machine load.
 */

export type ProductionLotStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled';

/** One component line on a lot's planned/issued lists. */
export type LotComponentLine = Pick<BomItem, 'productId' | 'productName' | 'unit'> & { quantity: number };

/** One member order's share of the lot, derived from its own BOM + quantity. */
export interface ProductionLotAllocation {
  productionOrderId: string;
  orderNumber: string;
  productId: string;
  productName: string;
  bomId: string;
  quantity: number;
  /** AGGREGATED component requirement across the whole lot (waste-adjusted). */
  plannedQuantities: LotComponentLine[];
  /** Component requirement this member order contributes to the lot total. */
  allocatedQuantities: LotComponentLine[];
}

export interface ProductionLot extends Timestamps {
  id: string;
  /** Document number from the `PLOT` counter (`documentNumberService.next`). */
  lotNumber: string;
  name: string;
  status: ProductionLotStatus;
  /** Component requirement of the machine load (Σ member allocations). */
  plannedQuantities: LotComponentLine[];
  /**
   * What the machine actually took, entered at start. Kept as a separate
   * additive record so the operator's real charge is never conflated with the
   * recipe estimate; variance = issued − planned per component.
   */
  issuedQuantities?: LotComponentLine[];
  issuedAt?: Timestamp;
  issuedBy?: string | null;
  /** Σ member order.quantity. Display/progress denominator. */
  totalOrderQuantity: number;
  orderCount: number;
  /**
   * Total machine-load weight in kilograms, entered when the lot is created
   * (e.g. 300 kg of chocolate batter). When set, every member order's BOM
   * requirement is checked against the remaining weight before it is attached.
   */
  weightKg?: number;
  /** Weight already committed to attached member orders, in kilograms. */
  allocatedWeightKg?: number;
  /** member order ids, maintained on create/cancel for cheap display. */
  productionOrderIds: string[];
  /** Free reference (e.g. machine no., shift, mix-sheet page). */
  notes?: string;
  startedBy?: string | null;
  startedAt?: Timestamp;
  completedAt?: Timestamp;
  cancelledAt?: Timestamp;
  cancelReason?: string;
}

/**
 * Aggregate one member's BOM lines into the lot's component dimension.
 * Mirrors the completion-consumption formula exactly:
 * `item.quantity × orderQuantity × (1 + waste%)` — NOT rounded, because the
 * same numbers reconcile against what `completeProduction` consumes.
 */
export function lotAllocatedQuantities(
  items: BomItem[],
  orderQuantity: number,
): LotComponentLine[] {
  return items.map((item) => ({
    productId: item.productId,
    productName: item.productName,
    unit: item.unit,
    quantity: item.quantity * orderQuantity * (1 + (item.wastePercentage ?? 0) / 100),
  }));
}

/**
 * Sum per-member component lists into the lot total, collapsing duplicate
 * components by productId (same aggregation shape as
 * `InventoryTransactionService.aggregateByProduct`). No rounding: the lot total
 * must stay the exact sum of what the members will consume.
 */
export function aggregateLotQuantities(
  parts: LotComponentLine[][],
): LotComponentLine[] {
  const byProduct = new Map<string, LotComponentLine>();
  for (const part of parts) {
    for (const line of part ?? []) {
      if (!line?.productId) continue;
      const key = productUnitKey(line.productId, line.unit ?? '');
      const existing = byProduct.get(key);
      if (existing) {
        existing.quantity += line.quantity;
      } else {
        byProduct.set(key, { ...line });
      }
    }
  }
  return [...byProduct.values()];
}

export interface ProductionLotCreate {
  name: string;
  notes?: string;
  /** Total machine-load weight in kilograms, when the lot is weighed. */
  weightKg?: number;
  /** Optional operator-entered issued weights at creation time; more often set at start. */
  issuedQuantities?: ProductionLot['issuedQuantities'];
}

/* ── Planned vs issued weight reconciliation ────────────────────────────────
 *
 * The lot's whole point is comparing the recipe with the real machine load.
 * These helpers are pure so the detail table, the exception counts and the
 * list badge all read the SAME comparison, with the union-by-product rule
 * stated once: a component present on only one side is still shown, never
 * silently dropped.
 */

/** One component's planned-vs-issued (vs consumed) comparison. */
export interface LotWeightVarianceRow {
  productId: string;
  productName: string;
  unit: string;
  planned: number | null;
  issued: number | null;
  /** Material consumed by the member orders' completions; `null` if none. */
  consumed: number | null;
  /** issued − planned; `null` when either side is missing. */
  difference: number | null;
}

export interface LotWeightVarianceSummary {
  /** Rows with both sides where issued is meaningfully above planned. */
  overIssued: number;
  /** Rows with both sides where issued is meaningfully below planned. */
  underIssued: number;
  /** Rows with both sides and no meaningful difference. */
  matched: number;
  /** Planned components with no issued weight recorded. */
  missingIssued: number;
  /** Issued materials with no planned component (extra material). */
  missingPlanned: number;
}

/** Float noise from accumulated BOM line quantities. */
const WEIGHT_EPSILON = 1e-9;

/** Sum duplicate component lines by productId (defensive: lists are normally aggregated). */
function byProduct(lines: LotComponentLine[] | undefined): Map<string, LotComponentLine> {
  const map = new Map<string, LotComponentLine>();
  for (const line of lines ?? []) {
    if (!line?.productId) continue;
    const key = productUnitKey(line.productId, line.unit ?? '');
    const existing = map.get(key);
    if (existing) existing.quantity += line.quantity;
    else map.set(key, { ...line });
  }
  return map;
}

/**
 * Union of the given component lists, in planned order then issued-only then
 * consumed-only. A component present on only one side is still shown, never
 * silently dropped.
 *
 * `consumed` is optional so the list badge can compare planned vs issued
 * without loading member orders.
 */
export function lotWeightVariance(
  planned: LotComponentLine[] | undefined,
  issued: LotComponentLine[] | undefined,
  consumed: LotComponentLine[] | undefined = [],
): LotWeightVarianceRow[] {
  const plannedMap = byProduct(planned);
  const issuedMap = byProduct(issued);
  const consumedMap = byProduct(consumed);
  const rows: LotWeightVarianceRow[] = [];

  const push = (key: string): void => {
    const p = plannedMap.get(key);
    const i = issuedMap.get(key);
    const c = consumedMap.get(key);
    const productId = (p ?? i ?? c)!.productId;
    rows.push({
      productId,
      productName: p?.productName || i?.productName || c?.productName || productId,
      unit: p?.unit || i?.unit || c?.unit || '',
      planned: p ? p.quantity : null,
      issued: i ? i.quantity : null,
      consumed: c ? c.quantity : null,
      difference: p && i ? i.quantity - p.quantity : null,
    });
  };

  for (const productId of plannedMap.keys()) push(productId);
  for (const productId of issuedMap.keys()) if (!plannedMap.has(productId)) push(productId);
  for (const productId of consumedMap.keys()) {
    if (!plannedMap.has(productId) && !issuedMap.has(productId)) push(productId);
  }
  return rows;
}

/** Count what the variance rows say, without summing across units. */
export function summarizeLotWeightVariance(rows: LotWeightVarianceRow[]): LotWeightVarianceSummary {
  const summary: LotWeightVarianceSummary = {
    overIssued: 0,
    underIssued: 0,
    matched: 0,
    missingIssued: 0,
    missingPlanned: 0,
  };
  for (const row of rows) {
    if (row.planned == null) summary.missingPlanned += 1;
    else if (row.issued == null) summary.missingIssued += 1;
    else if (row.difference != null && row.difference > WEIGHT_EPSILON) summary.overIssued += 1;
    else if (row.difference != null && row.difference < -WEIGHT_EPSILON) summary.underIssued += 1;
    else summary.matched += 1;
  }
  return summary;
}

