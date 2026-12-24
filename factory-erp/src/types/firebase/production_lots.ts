import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';
import type { BomItem } from './boms';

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
      const existing = byProduct.get(line.productId);
      if (existing) {
        existing.quantity += line.quantity;
      } else {
        byProduct.set(line.productId, { ...line });
      }
    }
  }
  return [...byProduct.values()];
}

export interface ProductionLotCreate {
  name: string;
  notes?: string;
  /** Optional operator-entered issued weights at creation time; more often set at start. */
  issuedQuantities?: ProductionLot['issuedQuantities'];
}
