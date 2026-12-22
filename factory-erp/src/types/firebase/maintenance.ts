import type { FieldValue, Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

/**
 * Type of maintenance
 */
export type MaintenanceType = 'preventive' | 'corrective' | 'emergency' | 'predictive';

/**
 * Priority of maintenance work order
 */
export type MaintenancePriority = 'low' | 'medium' | 'high' | 'critical';

/**
 * Status of maintenance work order
 */
export type MaintenanceStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

/**
 * Preventive maintenance plan — defines recurring schedule for an asset
 */
export interface MaintenancePlan extends Timestamps {
  id: string;
  /** Unique plan number */
  planNumber: string;
  /** Plan name */
  name: string;
  /** Which asset this plan is for */
  assetId: string;
  /** Asset tag for display */
  assetTag: string;
  /** Asset name for display */
  assetName: string;
  /** Maintenance type */
  maintenanceType: MaintenanceType;
  /** How often to perform maintenance */
  frequency: 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'annual' | 'hours_based';
  /** For hours_based frequency: perform every N operating hours */
  hoursInterval?: number;
  /** Meter reading (operatingHours) the last hours_based work order was generated at */
  lastGeneratedHours?: number;
  /** Estimated duration in minutes */
  estimatedDurationMinutes: number;
  /** Standard tasks / checklist */
  tasks: MaintenanceTask[];
  /** Estimated cost per maintenance cycle */
  estimatedCost?: number;
  /** Assigned technician user ID */
  assignedTo?: string;
  /** Assigned technician name */
  assignedToName?: string;
  /** When the plan was activated */
  activatedDate?: Timestamp;
  /** Is the plan currently active */
  isActive: boolean;
  /** Next scheduled date */
  nextScheduledDate?: Timestamp;
  /** Last generated work order date */
  lastGeneratedDate?: Timestamp;
  /** Number of work orders generated */
  workOrdersGenerated: number;
}

export interface MaintenanceTask {
  id: string;
  /** Task description */
  description: string;
  /** Step number */
  stepNumber: number;
  /** Estimated minutes */
  estimatedMinutes?: number;
  /** Required spare part IDs */
  requiredSparePartIds?: string[];
  /** Notes */
  notes?: string;
}

export interface MaintenancePlanCreate {
  name: string;
  assetId: string;
  assetTag: string;
  assetName: string;
  maintenanceType: MaintenanceType;
  frequency: MaintenancePlan['frequency'];
  hoursInterval?: number;
  estimatedDurationMinutes: number;
  tasks: Omit<MaintenanceTask, 'id'>[];
  estimatedCost?: number;
  assignedTo?: string;
  assignedToName?: string;
}

export interface MaintenancePlanUpdate {
  name?: string;
  frequency?: MaintenancePlan['frequency'];
  hoursInterval?: number;
  estimatedDurationMinutes?: number;
  tasks?: MaintenanceTask[];
  estimatedCost?: number;
  assignedTo?: string;
  assignedToName?: string;
  nextScheduledDate?: Date;
  lastGeneratedHours?: number;
}

/**
 * A specific maintenance work order (generated from a plan or ad-hoc)
 */
export interface MaintenanceWorkOrder extends Timestamps {
  id: string;
  /** Unique work order number */
  workOrderNumber: string;
  /** Title */
  title: string;
  /** Description */
  description?: string;
  /** Maintenance type */
  maintenanceType: MaintenanceType;
  /** Priority */
  priority: MaintenancePriority;
  /** Current status */
  status: MaintenanceStatus;
  /** Which asset is being maintained */
  assetId: string;
  /** Asset tag for display */
  assetTag: string;
  /** Asset name for display */
  assetName: string;
  /** Work center */
  workCenterId?: string;
  workCenterName?: string;
  /** Source plan ID (if generated from plan) */
  maintenancePlanId?: string;
  /**
   * Recurrence anchor the plan was at when this order was generated — the
   * scheduled date for calendar plans, the meter reading for hours_based plans.
   * Read back by cancelWorkOrder to roll the plan's cycle back so the same
   * cycle is not silently skipped.
   */
  planCycleAnchor?: number;
  /** lastGeneratedDate the plan carried before this order was generated; restored on cancel */
  planPreviousLastGeneratedDate?: Timestamp;
  /** Scheduled date */
  scheduledDate: Timestamp;
  /** When work actually started */
  startedDate?: Timestamp;
  /** When work was completed */
  completedDate?: Timestamp;
  /** Estimated duration in minutes */
  estimatedDurationMinutes: number;
  /** Actual duration in minutes */
  actualDurationMinutes?: number;
  /** Tasks to complete */
  tasks: MaintenanceWorkOrderTask[];
  /** Assigned technician */
  assignedTo?: string;
  assignedToName?: string;
  /** Downtime in hours */
  downtimeHours?: number;
  /** Actual cost */
  actualCost?: number;
  /** Parts used */
  partsUsed: PartsUsed[];
  /** Completion notes */
  completionNotes?: string;
  /** Failure reason (for corrective/emergency) */
  failureReason?: string;
  /** Attached document IDs */
  documentIds?: string[];
}

export interface MaintenanceWorkOrderTask {
  id: string;
  description: string;
  stepNumber: number;
  isCompleted: boolean;
  completedBy?: string;
  completedAt?: Timestamp;
  notes?: string;
}

export interface PartsUsed {
  sparePartId: string;
  sparePartCode: string;
  sparePartName: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
}

export interface MaintenanceWorkOrderCreate {
  title: string;
  description?: string;
  maintenanceType: MaintenanceType;
  priority: MaintenancePriority;
  assetId: string;
  assetTag: string;
  assetName: string;
  workCenterId?: string;
  workCenterName?: string;
  maintenancePlanId?: string;
  scheduledDate: Date;
  estimatedDurationMinutes: number;
  tasks: Omit<MaintenanceWorkOrderTask, 'id' | 'isCompleted' | 'completedBy' | 'completedAt'>[];
  assignedTo?: string;
  assignedToName?: string;
}

/**
 * The editable fields of a work order that has not started yet. A work order
 * may only be rescheduled, reassigned or re-edited while it is still
 * `scheduled` — once work starts the order is the record of what happened.
 */
export interface MaintenanceWorkOrderScheduledEdit {
  title?: string;
  description?: string;
  priority?: MaintenancePriority;
  scheduledDate?: Date;
  estimatedDurationMinutes?: number;
  tasks?: Array<Pick<MaintenanceWorkOrderTask, 'description' | 'stepNumber'>>;
  /**
   * A user id, or `deleteField()` to CLEAR the assignment.
   *
   * `firestore.rules` validates these with `validOptionalNonEmptyString`, so an
   * empty string is rejected: the only way to unassign is to delete the field.
   */
  assignedTo?: string | FieldValue;
  assignedToName?: string | FieldValue;
}

/**
 * Maintenance metrics / KPIs
 */
export interface MaintenanceMetrics {
  totalAssets: number;
  activeAssets: number;
  assetsInMaintenance: number;
  assetsDown: number;
  openWorkOrders: number;
  overdueWorkOrders: number;
  completedThisMonth: number;
  /** Mean Time Between Failures (in hours) — mean interval between consecutive corrective/emergency failures per asset; 0 when fewer than two failures exist for an asset */
  mtbf: number;
  /** Number of failure intervals behind mtbf */
  mtbfSampleSize: number;
  /** Mean Time To Repair (in hours) — mean recorded downtime of this month's corrective/emergency work orders */
  mttr: number;
  /** Asset availability % — recorded downtime for the period subtracted from the operable fleet's elapsed hours; 0 when there is no fleet or no elapsed time */
  availability: number;
  /** Total recorded downtime hours in the period (the numerator behind availability) */
  downtimeHours: number;
  /** Total maintenance cost this month */
  monthlyCost: number;
  /** Preventive vs corrective ratio */
  preventiveRatio: number;
  // ── Additive identity detail (read-only projections; counts above unchanged) ──
  /** Which assets are down (status = breakdown): tag + name per asset */
  downAssets: DownAssetIdentity[];
  /** Which work orders are open (scheduled/in_progress): number + title per order */
  openWorkOrderItems: MaintenanceWorkOrderIdentity[];
  /** Whether openWorkOrderItems is a truncated slice of openWorkOrders */
  openWorkOrdersTruncated: boolean;
  /** Which work orders are overdue (scheduled + past scheduledDate, or in_progress + past startedDate) */
  overdueWorkOrderItems: MaintenanceWorkOrderIdentity[];
  /** Whether overdueWorkOrderItems is a truncated slice of overdueWorkOrders */
  overdueWorkOrdersTruncated: boolean;
  /** Currency code for monthlyCost (from accounting settings, fallback 'SAR') */
  costCurrency: string;
  /** Cost period of monthlyCost as YYYY-MM (evaluation month) */
  costPeriod: string;
}

/**
 * Identity of a down asset — answers "which asset" behind assetsDown.
 */
export interface DownAssetIdentity {
  id: string;
  assetTag: string;
  name: string;
}

/**
 * Identity of an open/overdue work order — answers "which order" behind
 * openWorkOrders / overdueWorkOrders. scheduledDate is passed through for display.
 */
export interface MaintenanceWorkOrderIdentity {
  id: string;
  workOrderNumber: string;
  title: string;
  assetTag: string;
  assetName: string;
  status: MaintenanceStatus;
  scheduledDate: Timestamp;
}

/**
 * Outcome of a due-plan sweep — per-plan failures are reported, never swallowed.
 */
export interface MaintenanceGenerationResult {
  /** Work orders actually created by this sweep */
  created: MaintenanceWorkOrder[];
  /** How many active plans the sweep evaluated */
  evaluatedPlans: number;
  /** Plan numbers that were not due, or already had an open work order */
  skippedPlans: string[];
  /** Plans whose generation failed, with the reason */
  failures: MaintenanceGenerationFailure[];
}

export interface MaintenanceGenerationFailure {
  planId: string;
  planNumber: string;
  message: string;
}
