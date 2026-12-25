import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

/**
 * Types of quality inspections
 */
export type InspectionType =
  | 'incoming'       // Raw material / component inspection on receipt
  | 'in_process'     // During production
  | 'final'          // Finished product before release
  | 'periodic'       // Scheduled periodic inspection
  | 'customer_return'; // Customer return / complaint inspection

/**
 * Result of a quality inspection
 */
export type InspectionResult = 'pass' | 'fail' | 'conditional' | 'pending';

/**
 * A quality inspection record.
 * Links to a specific lot, serial number, or production order.
 */
export interface QualityInspection extends Timestamps {
  id: string;
  /** Unique inspection number, e.g. QI-20260723-001 */
  inspectionNumber: string;
  /** Type of inspection */
  inspectionType: InspectionType;
  /** What is being inspected */
  referenceType: 'stock_lot' | 'serial_number' | 'production_order' | 'purchase_receipt' | 'sales_return' | 'manual';
  /** ID of the referenced entity */
  referenceId: string;
  /** Product being inspected */
  productId: string;
  /** Product code for display */
  productCode: string;
  /** Product name for display */
  productName: string;
  /** Lot or serial number (if applicable) */
  lotNumber?: string;
  serialNumber?: string;
  /** Warehouse where inspection takes place */
  warehouseId?: string;
  warehouseName?: string;
  /** Inspector user ID */
  inspectorId: string;
  /** Inspector display name */
  inspectorName: string;
  /** When inspection was scheduled */
  scheduledDate: Timestamp;
  /** When inspection was actually performed */
  performedDate?: Timestamp;
  /** Current status of the inspection */
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
  /** Overall inspection result */
  result?: InspectionResult;
  /** Individual test/check results */
  checks: InspectionCheck[];
  /** Overall notes */
  notes?: string;
  /** Attached document IDs */
  documentIds?: string[];
  /** Quantity inspected */
  inspectedQuantity: number;
  /** Quantity that passed */
  passedQuantity: number;
  /** Quantity that failed */
  failedQuantity: number;
  /** Quantity on hold */
  holdQuantity: number;
  /** Disposition for failed quantity: scrap, rework, use_as_is, return_to_supplier */
  failedDisposition?: 'scrap' | 'rework' | 'use_as_is' | 'return_to_supplier';
  /** Reason code for failure */
  failureReasonCode?: string;
  /** Linked NCR (Non-Conformance Report) ID */
  ncrId?: string;
  /** Linked CAPA (Corrective and Preventive Action) ID */
  capaId?: string;
  /** Inspection point in the production flow */
  inspectionPoint?: 'receipt' | 'in_process' | 'final_output' | 'pre_dispatch';

export interface InspectionCheck {
  /** Check parameter name, e.g. "Dimensions", "Color", "pH Level" */
  parameter: string;
  /** Expected value or range */
  expectedValue: string;
  /** Actual measured value */
  actualValue?: string;
  /** Pass/fail/conditional */
  result?: 'pass' | 'fail' | 'conditional';
  /** Measurement unit */
  unit?: string;
  /** Lower tolerance (for numeric checks) */
  toleranceLower?: number;
  /** Upper tolerance (for numeric checks) */
  toleranceUpper?: number;
  /** Notes for this specific check */
  notes?: string;
}

export interface QualityInspectionCreate {
  inspectionType: InspectionType;
  referenceType: QualityInspection['referenceType'];
  referenceId: string;
  productId: string;
  productCode: string;
  productName: string;
  lotNumber?: string;
  serialNumber?: string;
  warehouseId?: string;
  warehouseName?: string;
  inspectorId: string;
  inspectorName: string;
  scheduledDate: Date;
  checks: InspectionCheck[];
  inspectedQuantity: number;
  qualityHoldQuantity?: number;
  notes?: string;
}

export interface QualityInspectionUpdate {
  status?: QualityInspection['status'];
  result?: InspectionResult;
  checks?: InspectionCheck[];
  performedDate?: Date;
  passedQuantity?: number;
  failedQuantity?: number;
  holdQuantity?: number;
  notes?: string;
  documentIds?: string[];
}

export interface QualityInspectionListParams {
  inspectionType?: InspectionType;
  status?: QualityInspection['status'];
  result?: InspectionResult;
  productId?: string;
  inspectorId?: string;
  fromDate?: string;
  toDate?: string;
  search?: string;
  limit?: number;
  cursor?: unknown;
}
