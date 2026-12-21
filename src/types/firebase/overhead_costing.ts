/**
 * Manufacturing Overhead Allocation — F3 types.
 *
 * Per-stage overhead cost breakdown for a production order's routing stages.
 * Overhead = actualTime × workCenter.overheadRate (rent, utilities, depreciation, indirect labor).
 */

/** Single routing stage's overhead cost in a production order. */
export interface OverheadCostStageItem {
  stageId: string;
  stageName: string;
  stepNumber: number;
  workCenterId: string;
  workCenterName: string;
  /** Overhead rate per hour at this work center. */
  overheadRate: number;
  /** Setup time used (minutes). */
  setupTimeMinutes: number;
  /** Run time used (minutes). */
  runTimeMinutes: number;
  /** Total time = setupTime + runTime (minutes). */
  totalTimeMinutes: number;
  /** Stage overhead cost = (totalTimeMinutes / 60) × overheadRate. */
  totalCost: number;
}

/** Complete overhead cost result for a production order. */
export interface OverheadCostResult {
  productionOrderId: string;
  orderNumber: string;
  routingId: string;
  routingName: string;
  /** Per-stage cost breakdown. */
  stages: OverheadCostStageItem[];
  /** Sum of all stages' totalCost. */
  totalOverheadCost: number;
  /** Journal entry ID for Dr WIP / Cr Manufacturing Overhead (populated after event posting). */
  journalEntryId?: string;
}
