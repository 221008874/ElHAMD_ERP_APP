/**
 * Labor Costing — F2 types.
 *
 * Per-stage labor cost breakdown for a production order's routing stages.
 * Used by LaborCostingService to compute, emit, and track labor costs.
 */

/** Time source audit trail — which time values were used for this stage. */
export type TimeSource = 'actual' | 'routing_fallback';

/** Single routing stage's labor cost in a production order. */
export interface LaborCostStageItem {
  stageId: string;
  stageName: string;
  stepNumber: number;
  workCenterId: string;
  workCenterName: string;
  /** Cost per hour at this work center. */
  costPerHour: number;
  /** Setup time used (minutes). */
  setupTimeMinutes: number;
  /** Run time used (minutes). */
  runTimeMinutes: number;
  /** Total time = setupTime + runTime (minutes). */
  totalTimeMinutes: number;
  /** Stage labor cost = (totalTimeMinutes / 60) × costPerHour. */
  totalCost: number;
  /** Which time source was used (for audit). */
  timeSource: TimeSource;
}

/** Complete labor cost result for a production order. */
export interface LaborCostResult {
  productionOrderId: string;
  orderNumber: string;
  routingId: string;
  routingName: string;
  /** Per-stage cost breakdown. */
  stages: LaborCostStageItem[];
  /** Sum of all stages' totalCost. */
  totalLaborCost: number;
  /** Journal entry ID for Dr WIP / Cr Manufacturing Overhead (populated after event posting). */
  journalEntryId?: string;
}
