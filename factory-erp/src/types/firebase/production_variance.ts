/**
 * Production Variance — F5 types.
 *
 * Compares actual production costs (F1+F2+F3) against expected costs
 * (standard costs snapshotted from the routing at order creation).
 * Variance = actualProductionCost − expectedProductionCost.
 */

/** Direction of the variance. */
export type VarianceDirection = 'favorable' | 'unfavorable';

/** Complete variance result for a production order. */
export interface ProductionVarianceResult {
  productionOrderId: string;
  orderNumber: string;
  /** Actual material cost from F1. */
  actualMaterialCost: number;
  /** Actual labor cost from F2. */
  actualLaborCost: number;
  /** Actual overhead cost from F3. */
  actualOverheadCost: number;
  /** Sum of actual costs. */
  actualTotalCost: number;
  /** Expected material cost (snapshot from routing). */
  expectedMaterialCost: number;
  /** Expected labor cost (snapshot from routing). */
  expectedLaborCost: number;
  /** Expected overhead cost (snapshot from routing). */
  expectedOverheadCost: number;
  /** Sum of expected costs. */
  expectedTotalCost: number;
  /** Variance = actual − expected. Positive = unfavorable, negative = favorable. */
  variance: number;
  /** Absolute variance amount. */
  absVariance: number;
  /** Direction of the variance. */
  direction: VarianceDirection;
  /** Journal entry ID (populated after event posting). */
  journalEntryId?: string;
}
