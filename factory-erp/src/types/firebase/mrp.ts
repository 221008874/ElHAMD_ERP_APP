import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

/**
 * Action message attached to a planned row (standard MRP exception output).
 *
 * - `shortage`          net requirement > 0: an order is proposed.
 * - `past_due`          the order should already have been released: expedite.
 * - `below_safety_stock` on hand is under the item's minimum: risk, not yet a shortage.
 * - `late_receipt`      an existing receipt arrives after the first need date.
 */
export type MrpException = 'shortage' | 'past_due' | 'below_safety_stock' | 'late_receipt';

export const MRP_EXCEPTION_LABELS: Record<MrpException, string> = {
  shortage: 'نقص',
  past_due: 'متأخر',
  below_safety_stock: 'دون حد الأمان',
  late_receipt: 'توريد متأخر',
};

/** Whether a planned order is a buy or a make proposal. */
export type MrpPlannedOrderType = 'purchase' | 'manufacturing';

export const MRP_PLANNED_ORDER_TYPE_LABELS: Record<MrpPlannedOrderType, string> = {
  purchase: 'شراء',
  manufacturing: 'تصنيع',
};

/** Planning parameters a run was executed with, kept for reproducibility. */
export interface MrpPlanningOptions {
  leadTimeDays: number;
  lotSizing: 'lot_for_lot' | 'fixed_lot';
  fixedLotSize?: number;
  minimumOrderQuantity?: number;
  orderMultiple?: number;
  /** Open purchase orders were netted as scheduled receipts. */
  scheduledReceipts: boolean;
  /** Forecasts were included and consumed by confirmed sales. */
  forecastConsumed: boolean;
}

/**
 * Represents a single MRP calculation run.
 * Tracks when it ran, what it found, and what actions it generated.
 */
export interface MrpRun extends Timestamps {
  id: string;
  /** Human-readable run ID, e.g. MRP-20260723-001 */
  runNumber: string;
  /** When the run was triggered */
  startedAt: Timestamp;
  /** When the run completed */
  completedAt?: Timestamp;
  /** 'running' | 'completed' | 'failed' */
  status: 'running' | 'completed' | 'failed';
  /** Number of production orders processed */
  productionOrdersProcessed: number;
  /** Number of confirmed sales orders feeding demand */
  salesOrdersProcessed: number;
  /** Number of active forecasts feeding demand */
  forecastsProcessed: number;
  /** Number of unique components analyzed */
  componentsAnalyzed: number;
  /** Number of planned purchase orders generated */
  plannedOrdersGenerated: number;
  /** Number of stock shortages detected */
  shortagesFound: number;
  /** Number of items at or below safety stock */
  lowStockItems: number;
  /** Error message if the run failed */
  errorMessage?: string;
  /** Rows that raised at least one action message (see `MrpException`). */
  exceptionsFound?: number;
  /** The planning parameters this run used. Absent on runs from before they existed. */
  planningOptions?: MrpPlanningOptions;
  /**
   * Optional warehouse scope: when set, availability was netted against
   * that warehouse's stock only. Absent = global run across all warehouses
   * (all runs created before scoping existed).
   */
  warehouseId?: string;
  /** Warehouse display-name snapshot for the scope (preserved history). */
  warehouseName?: string;
  /** Summary snapshot at the time of the run */
  summary: MrpRunSummary;
}

export interface MrpRunSummary {
  totalGrossRequirements: number;
  totalNetRequirements: number;
  totalPlannedOrderReleases: number;
  totalShortageCost: number;
}

/**
 * Per-component result of an MRP run.
 * One record per (productionOrder × BOM item) combination.
 */
export interface MrpResult extends Timestamps {
  id: string;
  /** Reference to the MRP run */
  mrpRunId: string;
  /** The production order that created this demand */
  productionOrderId: string;
  /** Order number for display */
  orderNumber: string;
  /** BOM ID used */
  bomId: string;
  /** The component (raw material) product ID */
  productId: string;
  /** Component product code for display */
  productCode: string;
  /** Component product name for display */
  productName: string;
  /** Gross requirement = orderQty × bomQty × (1 + waste%) */
  grossRequirement: number;
  /** Current available stock for this component */
  availableStock: number;
  /** Stock already reserved for other orders */
  reservedStock: number;
  /** The item's minimum stock (safety stock) the netting planned around. */
  safetyStock?: number;
  /** Dated receipts (open POs, released production orders, prior planned orders) consumed by this run. */
  scheduledReceipts?: number;
  /** Projected available balance after all demand was netted. */
  projectedBalance?: number;
  /** Earliest date the component is actually needed. */
  needDate?: Timestamp;
  /** Action messages for the planner (see `MrpException`). */
  exceptions?: MrpException[];
  /**
   * Net requirement = max(0, grossRequirement - availableStock - committed),
   * where `committed` is the quantity already on open planned orders for the
   * same component.
   * `availableStock` already excludes reserved/quarantined/blocked units
   * (stock-level invariant), so reserved must NOT be added back.
   */
  netRequirement: number;
  /** Unit of measure */
  unit: string;
  /** Unit cost from BOM */
  unitCost: number;
  /** Total shortage cost = netRequirement × unitCost */
  shortageCost: number;
  /** Suggested order quantity (netRequirement rounded up to lot size) */
  suggestedOrderQuantity: number;
  /** Supplier lead time in days (from product or default) */
  leadTimeDays: number;
  /** Date when the order should be placed to meet production start */
  orderDueDate?: Timestamp;
  /** Date the order should be released */
  orderReleaseDate?: Timestamp;
  /** 'planned' | 'ordered' | 'fulfilled' | 'ignored' */
  disposition: 'planned' | 'ordered' | 'fulfilled' | 'ignored';
  /**
   * Warehouse scope copied from the run: availability on this row was netted
   * against this warehouse only. Absent = global (all warehouses).
   */
  warehouseId?: string;
  /** Warehouse display-name snapshot for the scope (preserved history). */
  warehouseName?: string;
  /** Distinct demand sources behind this component (production_order | sales_order | forecast) */
  demandSources: Array<'production_order' | 'sales_order' | 'forecast'>;
  /** Notes or special instructions */
  notes?: string;
}

/**
 * A planned order generated by MRP.
 * Groups net requirements by product into actionable orders.
 *
 * A component that is MANUFACTURED (it has an effective BOM) gets one too: the
 * multi-level explosion plans the sub-assembly and explodes its own components
 * further, so its planned order is a production proposal rather than something
 * to buy. The document shape is shared because both are "a quantity of this
 * product the plan says is needed".
 */
export interface MrpPlannedOrder extends Timestamps {
  id: string;
  /** Reference to the MRP run */
  mrpRunId: string;
  /** Unique planned order number */
  orderNumber: string;
  /** Product to order */
  productId: string;
  /** Product code for display */
  productCode: string;
  /** Product name for display */
  productName: string;
  /** Quantity to order */
  quantity: number;
  /** Unit of measure */
  unit: string;
  /** Estimated unit cost */
  unitCost: number;
  /** Total estimated cost */
  totalCost: number;
  /** Supplier ID (if known) */
  supplierId?: string;
  /** Supplier name for display */
  supplierName?: string;
  /** Lead time in days */
  leadTimeDays: number;
  /** When the order needs to be placed */
  requiredByDate: Timestamp;
  /** Suggested order release date */
  suggestedOrderDate: Timestamp;
  /** 'pending' | 'approved' | 'converted_to_pr' | 'converted_to_production' | 'cancelled' */
  status: 'pending' | 'approved' | 'converted_to_pr' | 'converted_to_production' | 'cancelled';
  /** Buy or make proposal (a manufactured component is not purchased). */
  orderType?: MrpPlannedOrderType;
  /** Action messages carried from the driving result (see `MrpException`). */
  exceptions?: MrpException[];
  /** If converted to a purchase requisition, reference to it. */
  purchaseRequisitionId?: string;
  /** PR number if converted */
  prNumber?: string;
  /**
   * If converted to a PRODUCTION order, reference to it. Written in the same
   * transaction that creates the order (see `ProductionService.createProductionOrder`),
   * so a planned order and its released order can never both exist or both be missing.
   */
  productionOrderId?: string;
  /** Which production orders contributed to this planned order */
  sourceOrderIds: string[];
  /** Distinct demand sources behind this planned order */
  demandSources: Array<'production_order' | 'sales_order' | 'forecast'>;
  /**
   * Warehouse scope copied from the run: the shortage was computed against
   * this warehouse's stock only. Absent = global run (old runs render '—';
   * never backfilled — that would invent attribution).
   */
  warehouseId?: string;
  /** Warehouse display-name snapshot for the scope (preserved history). */
  warehouseName?: string;
  /** Notes */
  notes?: string;
}

export type MrpRunCreate = Omit<MrpRun, 'id' | 'runNumber' | 'startedAt' | 'completedAt' | 'status' | 'productionOrdersProcessed' | 'componentsAnalyzed' | 'plannedOrdersGenerated' | 'shortagesFound' | 'lowStockItems' | 'errorMessage' | 'summary' | 'createdAt' | 'updatedAt' | 'createdBy'>;

/** Configured forecast demand: finished-good quantities needed by date. */
export interface DemandForecast extends Timestamps {
  id: string;
  productId: string;
  productCode?: string;
  productName?: string;
  quantity: number;
  unit?: string;
  unitCost?: number;
  requiredByDate?: Timestamp;
  notes?: string;
  isActive: boolean;
  createdBy: string;
}

export interface DemandForecastCreate {
  productId: string;
  productCode?: string;
  productName?: string;
  quantity: number;
  unit?: string;
  unitCost?: number;
  requiredByDate?: Date;
  notes?: string;
}

export type MrpResultUpdate = Partial<Pick<MrpResult, 'disposition' | 'notes'>>;

export type MrpPlannedOrderUpdate = Partial<Pick<MrpPlannedOrder, 'status' | 'supplierId' | 'supplierName' | 'purchaseRequisitionId' | 'prNumber' | 'productionOrderId' | 'notes'>>;

/**
 * Display label for an MRP row/run warehouse scope.
 * Prefers the stored `warehouseName` snapshot (preserved history, immune to
 * renames); falls back to a live `lookupWarehouse` for docs that carry an id
 * without a snapshot; returns null when nothing is known — callers render
 * their own fallback ('—' on rows, 'كل المستودعات' for run scope).
 * Never returns raw ids.
 */
export function getMrpWarehouseLabel(
  scope: Pick<MrpRun, 'warehouseId' | 'warehouseName'>,
  lookupWarehouse?: (id: string) => string | undefined,
): string | null {
  if (scope.warehouseName) return scope.warehouseName;
  if (scope.warehouseId && lookupWarehouse) {
    return lookupWarehouse(scope.warehouseId) ?? null;
  }
  return null;
}
