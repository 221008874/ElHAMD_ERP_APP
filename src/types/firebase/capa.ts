import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

/**
 * CAPA type — corrective addresses root cause, preventive prevents recurrence
 */
export type CapaType = 'corrective' | 'preventive' | 'corrective_and_preventive';

/**
 * CAPA status lifecycle
 */
export type CapaStatus = 'open' | 'investigating' | 'action_planned' | 'implementing' | 'verifying' | 'effective' | 'closed' | 'cancelled';

/**
 * Corrective and Preventive Action (CAPA).
 * Tracks root cause analysis and actions taken to address quality issues.
 */
export interface Capa extends Timestamps {
  id: string;
  /** Unique CAPA number, e.g. CAPA-20260723-001 */
  capaNumber: string;
  /** Title */
  title: string;
  /** Detailed description of the issue and required action */
  description: string;
  /** CAPA type */
  capaType: CapaType;
  /** Current status */
  status: CapaStatus;
  /** Source of the CAPA */
  source: 'ncr' | 'audit' | 'customer_feedback' | 'internal_review' | 'management_review' | 'other';
  /** Linked NCR ID (if originated from NCR) */
  ncrId?: string;
  /** Linked NCR number */
  ncrNumber?: string;
  /** Product affected (if applicable) */
  productId?: string;
  productCode?: string;
  productName?: string;
  /** Process affected */
  processName?: string;
  /** Root cause analysis */
  rootCause?: string;
  /** Root cause category */
  rootCauseCategory?: 'process' | 'material' | 'equipment' | 'human' | 'design' | 'supplier' | 'other';
  /** Root cause analysis method */
  rootCauseMethod?: 'fishbone' | 'five_why' | 'fault_tree' | 'pareto' | 'other';
  /** Planned actions */
  actions: CapaAction[];
  /** Effectiveness verification criteria */
  verificationCriteria?: string;
  /** Effectiveness verification result */
  verificationResult?: 'effective' | 'partially_effective' | 'ineffective' | 'pending';
  /** Verification date */
  verificationDate?: Timestamp;
  /** Who verified effectiveness */
  verifiedBy?: string;
  /** Target completion date */
  targetDate: Timestamp;
  /** Actual completion date */
  completedDate?: Timestamp;
  /** Assigned to user ID */
  assignedTo: string;
  /** Assigned to display name */
  assignedToName: string;
  /** Priority */
  priority: 'high' | 'medium' | 'low';
  /** Estimated cost */
  estimatedCost?: number;
  /** Actual cost */
  actualCost?: number;
  /** Attached document IDs */
  documentIds?: string[];
}

export interface CapaAction {
  /** Unique action ID */
  id: string;
  /** Action description */
  description: string;
  /** Responsible person */
  responsiblePerson: string;
  /** Responsible person name */
  responsiblePersonName: string;
  /** Due date */
  dueDate: Timestamp;
  /** Status */
  status: 'pending' | 'in_progress' | 'completed' | 'overdue';
  /** Completion notes */
  completedNotes?: string;
  /** Completion date */
  completedDate?: Timestamp;
  /** Evidence document IDs */
  evidenceDocumentIds?: string[];
}

export interface CapaCreate {
  title: string;
  description: string;
  capaType: CapaType;
  source: Capa['source'];
  ncrId?: string;
  ncrNumber?: string;
  productId?: string;
  productCode?: string;
  productName?: string;
  processName?: string;
  rootCause?: string;
  rootCauseCategory?: Capa['rootCauseCategory'];
  rootCauseMethod?: Capa['rootCauseMethod'];
  actions: Omit<CapaAction, 'id' | 'status' | 'completedNotes' | 'completedDate' | 'evidenceDocumentIds'>[];
  verificationCriteria?: string;
  targetDate: Date;
  assignedTo: string;
  assignedToName: string;
  priority: Capa['priority'];
  estimatedCost?: number;
}

export interface CapaUpdate {
  status?: CapaStatus;
  title?: string;
  description?: string;
  rootCause?: string;
  rootCauseCategory?: Capa['rootCauseCategory'];
  rootCauseMethod?: Capa['rootCauseMethod'];
  actions?: CapaAction[];
  verificationCriteria?: string;
  verificationResult?: Capa['verificationResult'];
  verificationDate?: Date;
  verifiedBy?: string;
  targetDate?: Date;
  completedDate?: Date;
  assignedTo?: string;
  assignedToName?: string;
  priority?: Capa['priority'];
  actualCost?: number;
  documentIds?: string[];
}

export interface CapaListParams {
  capaType?: CapaType;
  status?: CapaStatus;
  source?: Capa['source'];
  priority?: Capa['priority'];
  assignedTo?: string;
  productId?: string;
  fromDate?: string;
  toDate?: string;
  search?: string;
  limit?: number;
  cursor?: unknown;
}
