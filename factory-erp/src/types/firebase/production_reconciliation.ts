/**
 * Production Cost Reconciliation — F1 through F5.
 *
 * Read-only reconciliation of actual production costs (F1 material + F2 labor +
 * F3 overhead + F4 finished goods receipt) against expected standard costs
 * snapshotted from the routing at order creation (F5 variance anchor).
 *
 * COST AUTHORITY (preserved exactly as existing policy):
 *   - BOM unitCost = production costing authority (via frozen bomSnapshot)
 *   - Frozen BOM snapshot = historical costing authority
 *   - Product.costPrice = master-data input only, NEVER read as actual cost
 *   - F1–F5 = accounting record (read from order document / journal entries)
 *
 * This service NEVER modifies posted entries or historical production costs.
 * It NEVER introduces automatic cost propagation. It is purely a read-only
 * report that surfaces discrepancies with traceable source references.
 */

export type ReconciliationStatus = 'reconciled' | 'discrepant' | 'no_expected_cost' | 'live_bom_fallback';

export interface ReconciledCostLine {
  /** Label shown in the report (e.g. "Material (F1)"). */
  label: string;
  /** Actual cost booked to the ledger. */
  actual: number;
  /** Expected standard cost snapshotted at order creation. */
  expected: number;
  /** actual − expected. Positive = actual above standard (unfavorable). */
  variance: number;
  /** Whether this line is within tolerance (|variance| <= tolerance). */
  withinTolerance: boolean;
  /** Traceable source reference for the actual figure. */
  actualSource: string;
  /** Traceable source reference for the expected figure. */
  expectedSource: string;
}

/**
 * Per-order reconciliation result. One row per production order in the report.
 */
export interface ProductionOrderReconciliation {
  orderId: string;
  orderNumber: string;
  productId: string;
  bomId: string;
  routingId?: string;
  status: ReconciliationStatus;
  /** True when the order's cost basis came from the live BOM (pre-migration fallback). */
  usesLiveBomFallback: boolean;
  /** BOM snapshot id when present; null for pre-migration orders. */
  bomSnapshotId?: string | null;
  /** Cost lines reconciled: F1 material, F2 labor, F3 overhead, F4 receipt, F5 variance. */
  lines: ReconciledCostLine[];
  /** Total actual production cost (F1+F2+F3 capitalized). */
  totalActualCost: number;
  /** Total expected production cost. */
  totalExpectedCost: number;
  /** Total variance = totalActual − totalExpected. */
  totalVariance: number;
  /** Number of lines outside tolerance. */
  discrepancyCount: number;
  /** Human-readable discrepancy description, empty when reconciled. */
  discrepancyNote?: string;
  /** Journal entry IDs referenced for traceability. */
  journalEntryIds: {
    materialIssue?: string;
    laborAbsorption?: string;
    overheadAbsorption?: string;
    finishedGoodsReceipt?: string;
    productionVariance?: string;
  };
}

/**
 * Aggregated reconciliation report across multiple orders.
 */
export interface ProductionCostReconciliationReport {
  generatedAt: Date;
  orderCount: number;
  reconciledCount: number;
  discrepantCount: number;
  noExpectedCostCount: number;
  liveBomFallbackCount: number;
  totalActualCost: number;
  totalExpectedCost: number;
  totalVariance: number;
  orders: ProductionOrderReconciliation[];
  /** Orders sorted by absolute variance descending, useful for review priority. */
  topDiscrepancies: ProductionOrderReconciliation[];
}

/**
 * Configuration for reconciliation tolerance and filtering.
 */
export interface ReconciliationConfig {
  /** Absolute variance tolerance per cost line (default 0.01). */
  tolerance?: number;
  /** Only include orders with at least one discrepant line. */
  discrepantOnly?: boolean;
  /** Only include completed orders (have actual costs). */
  completedOnly?: boolean;
  /** Maximum number of orders to return. */
  limit?: number;
}
