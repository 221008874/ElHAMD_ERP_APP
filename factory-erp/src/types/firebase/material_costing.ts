/**
 * Material Costing — F1 types.
 *
 * Per-component cost breakdown for a production order's material consumption.
 * Used by MaterialCostingService to compute, emit, and track material costs.
 */

/**
 * Cost source audit trail — which price was used for this component.
 *
 * Now ALWAYS `'bom_snapshot'`. `'product'` is retained in the union so documents
 * already written by the previous master-cost-precedence policy still deserialize
 * and still render truthfully in any historical breakdown; no code path emits it
 * any more. It is deliberately NOT removed from the type: dropping it would make
 * every archived `MaterialCostResult.items[].costSource === 'product'` unreadable
 * rather than merely historical.
 *
 * See `MaterialCostingService` for why the master cost is no longer consulted.
 */
export type MaterialCostSource = 'bom_snapshot' | 'product';

/** Single component's material cost in a production order. */
export interface MaterialCostItem {
  productId: string;
  productCode: string;
  productName: string;
  /** Planned quantity per 1 unit of finished good (from BOM). */
  bomQuantity: number;
  /** Actual quantity of finished goods produced. */
  producedQuantity: number;
  /** Waste percentage applied (e.g. 5 = consume 5% extra). */
  wastePercentage: number;
  /** Actual quantity consumed: bomQuantity × producedQuantity × (1 + waste%). */
  requiredQuantity: number;
  /**
   * Unit cost used for this component — ALWAYS the BOM's own `unitCost` snapshot,
   * including an explicit `0`. Never re-sourced from `Product.costPrice`.
   */
  unitCost: number;
  /** Total cost: requiredQuantity × unitCost. */
  totalCost: number;
  /**
   * Which price source was used (for audit). Always `'bom_snapshot'` on current
   * postings; `'product'` only ever appears in results written before the
   * snapshot-authoritative policy.
   */
  costSource: MaterialCostSource;
}

/** Complete material cost result for a production order. */
export interface MaterialCostResult {
  productionOrderId: string;
  orderNumber: string;
  bomId: string;
  bomName: string;
  producedQuantity: number;
  items: MaterialCostItem[];
  /** Sum of all items' totalCost. */
  totalMaterialCost: number;
  /** Journal entry ID for Dr WIP / Cr Inventory (populated after event posting). */
  journalEntryId?: string;
}
