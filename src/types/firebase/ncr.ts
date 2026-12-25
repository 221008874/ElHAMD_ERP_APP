import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

/**
 * Severity levels for non-conformances
 */
export type NcrSeverity = 'critical' | 'major' | 'minor';

/**
 * Source of the non-conformance
 */
export type NcrSource =
  | 'inspection'      // Found during quality inspection
  | 'production'      // Found during production
  | 'customer'        // Customer complaint / return
  | 'audit'           // Found during internal/external audit
  | 'supplier'        // Supplier quality issue
  | 'other';

/**
 * Non-Conformance Report (NCR).
 * Documents a quality issue that deviates from specifications or requirements.
 */
export interface Ncr extends Timestamps {
  id: string;
  /** Unique NCR number, e.g. NCR-20260723-001 */
  ncrNumber: string;
  /** Title / short description */
  title: string;
  /** Detailed description of the non-conformance */
  description: string;
  /** Severity level */
  severity: NcrSeverity;
  /** Where/how the issue was discovered */
  source: NcrSource;
  /** Product affected */
  productId?: string;
  productCode?: string;
  productName?: string;
  /** Lot or serial number affected */
  lotNumber?: string;
  serialNumber?: string;
  /** Production order (if found during production) */
  productionOrderId?: string;
  /** Purchase receipt (if found during incoming inspection) */
  goodsReceiptId?: string;
  /** Customer (if customer complaint) */
  customerId?: string;
  customerName?: string;
  /** Quantity affected */
  affectedQuantity: number;
  /** Unit of measure */
  unit?: string;
  /** Warehouse / location where issue was found */
  warehouseId?: string;
  warehouseName?: string;
  /** Who reported the issue */
  reportedBy: string;
  /** Reporter display name */
  reportedByName: string;
  /** When the issue was reported */
  reportedDate: Timestamp;
  /** Current status */
  status: 'open' | 'investigating' | 'containment' | 'corrective_action' | 'verified' | 'closed' | 'cancelled';
  /** Root cause description (filled during investigation) */
  rootCause?: string;
  /** Root cause category */
  rootCauseCategory?: 'process' | 'material' | 'equipment' | 'human' | 'design' | 'supplier' | 'other';
  /** Investigation owner (display name, G04). Optional so old NCRs keep working. */
  assignee?: string;
  /** Investigation target/due date (G04). Optional so old NCRs keep working. */
  targetDate?: Timestamp;
  /** Disposition decision */
  disposition?: 'use_as_is' | 'rework' | 'scrap' | 'return_to_supplier' | 'concession';
  /** Disposition notes */
  dispositionNotes?: string;
  /** Who made the disposition decision */
  dispositionBy?: string;
  /** When disposition was decided */
  dispositionDate?: Timestamp;
  /** Attached document IDs */
  documentIds?: string[];
  /** Estimated cost of the non-conformance */
  estimatedCost?: number;
  /** Actual cost after resolution */
  actualCost?: number;
}

export interface NcrCreate {
  title: string;
  description: string;
  severity: NcrSeverity;
  source: NcrSource;
  productId?: string;
  productCode?: string;
  productName?: string;
  lotNumber?: string;
  serialNumber?: string;
  productionOrderId?: string;
  goodsReceiptId?: string;
  customerId?: string;
  customerName?: string;
  affectedQuantity: number;
  unit?: string;
  warehouseId?: string;
  warehouseName?: string;
  reportedBy: string;
  reportedByName: string;
}

export interface NcrUpdate {
  status?: Ncr['status'];
  severity?: NcrSeverity;
  rootCause?: string;
  rootCauseCategory?: Ncr['rootCauseCategory'];
  assignee?: string;
  targetDate?: Date;
  disposition?: Ncr['disposition'];
  dispositionNotes?: string;
  dispositionBy?: string;
  dispositionDate?: Date;
  actualCost?: number;
  documentIds?: string[];
}

export interface NcrListParams {
  severity?: NcrSeverity;
  status?: Ncr['status'];
  source?: NcrSource;
  productId?: string;
  customerId?: string;
  fromDate?: string;
  toDate?: string;
  search?: string;
  limit?: number;
  cursor?: unknown;
}
