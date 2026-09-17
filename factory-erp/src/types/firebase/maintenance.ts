import type { Timestamp } from 'firebase/firestore';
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
  isActive?: boolean;
  nextScheduledDate?: Date;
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

export interface MaintenanceWorkOrderUpdate {
  status?: MaintenanceStatus;
  priority?: MaintenancePriority;
  scheduledDate?: Date;
  startedDate?: Date;
  completedDate?: Date;
  actualDurationMinutes?: number;
  tasks?: MaintenanceWorkOrderTask[];
  assignedTo?: string;
  assignedToName?: string;
  downtimeHours?: number;
  actualCost?: number;
  partsUsed?: PartsUsed[];
  completionNotes?: string;
  failureReason?: string;
  documentIds?: string[];
}

export interface MaintenanceWorkOrderListParams {
  status?: MaintenanceStatus;
  maintenanceType?: MaintenanceType;
  priority?: MaintenancePriority;
  assetId?: string;
  assignedTo?: string;
  fromDate?: string;
  toDate?: string;
  search?: string;
  limit?: number;
  cursor?: unknown;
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
  /** Mean Time Between Failures (in hours) */
  mtbf: number;
  /** Mean Time To Repair (in hours) */
  mttr: number;
  /** Asset availability % */
  availability: number;
  /** Total maintenance cost this month */
  monthlyCost: number;
  /** Preventive vs corrective ratio */
  preventiveRatio: number;
  // ── Additive identity detail (read-only projections; counts above unchanged) ──
  /** Which assets are down (status = breakdown): tag + name per asset */
  downAssets: DownAssetIdentity[];
  /** Which work orders are open (scheduled/in_progress): number + title per order */
  openWorkOrderItems: MaintenanceWorkOrderIdentity[];
  /** Which work orders are overdue (scheduled + past scheduledDate) */
  overdueWorkOrderItems: MaintenanceWorkOrderIdentity[];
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
