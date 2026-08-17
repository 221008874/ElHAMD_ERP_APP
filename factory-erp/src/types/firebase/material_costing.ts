/**
 * Material Costing — F1 types.
 *
 * Per-component cost breakdown for a production order's material consumption.
 * Used by MaterialCostingService to compute, emit, and track material costs.
 */

/** Cost source audit trail — which price was used for this component. */
export type MaterialCostSource = 'product' | 'bom_snapshot';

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
  /** Unit cost used for this component. */
  unitCost: number;
  /** Total cost: requiredQuantity × unitCost. */
  totalCost: number;
  /** Which price source was used (for audit). */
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
