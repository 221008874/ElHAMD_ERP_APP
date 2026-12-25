import type { Timestamp } from 'firebase/firestore';

/**
 * A calendar instant on a document that is both WRITTEN and READ.
 *
 * The Firestore SDK accepts a `Date` on write and always returns a
 * `Timestamp` on read, so a shared document/line type (one shape used by both
 * the form DTO and the stored record) has to admit both. Consumers must narrow
 * through `dateCompatibility.tryToMillis` rather than assume one.
 */
export type StoredDate = Date | Timestamp;

export interface Timestamps {
  createdAt: Timestamp;
  updatedAt: Timestamp;
  deletedAt?: Timestamp;
  createdBy?: string | null;
  /**
   * S1b — last editor (user id). Stamped by `updateWithAudit` on every
   * audited edit so the Audit Trail answers "who" without joining audit
   * logs. Optional so pre-S1b documents keep working.
   */
  updatedBy?: string | null;
}

export type Status = 'active' | 'inactive' | 'draft' | 'archived';

/**
 * Per-domain order lifecycles.
 *
 * These used to be ONE shared `OrderStatus` union, so TypeScript happily
 * allowed a production order in `shipped` or a delivery in
 * `partially_completed`. Each document type now names only the states its own
 * state machine (service + firestore.rules) can produce.
 */
/** Production order lifecycle (production_orders rules). */
export type ProductionOrderStatus = 'pending' | 'approved' | 'processing' | 'partially_completed' | 'reported_finished' | 'completed' | 'cancelled';
/** Sales order lifecycle (sales_orders rules). */
export type SalesOrderStatus = 'draft' | 'pending' | 'approved' | 'partially_delivered' | 'completed' | 'cancelled';
/** Delivery lifecycle (deliveries rules). */
export type DeliveryStatus = 'pending' | 'shipped' | 'completed';

/**
 * Legacy cross-module union, kept for code that genuinely accepts any order
 * (document-chain helpers, generic badges). New code should use the
 * domain-specific alias.
 */
export type OrderStatus = ProductionOrderStatus | SalesOrderStatus | DeliveryStatus;

export type TransferStatus = 'draft' | 'approved' | 'completed' | 'cancelled';

export type RequisitionStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled';

export type PurchaseOrderStatus = 'draft' | 'approved' | 'sent' | 'partially_received' | 'completed' | 'cancelled';

export type GoodsReceiptStatus = 'draft' | 'posted' | 'cancelled';

export type InventoryMovementType = 'in' | 'out' | 'adjustment' | 'transfer_in' | 'transfer_out';

export type LotStatus = 'active' | 'quarantine' | 'expired' | 'recalled';
export type SerialStatus = 'in_stock' | 'shipped' | 'returned' | 'scrapped' | 'lost';
export type QualityStatus = 'pending' | 'passed' | 'failed' | 'conditional';
export type ZoneType = 'receiving' | 'storage' | 'picking' | 'shipping' | 'quarantine' | 'staging';

export interface LineItemLotAllocation {
  lotId: string;
  quantity: number;
}

export interface LineItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
  unitCost?: number;
  notes?: string;
  lotAllocations?: LineItemLotAllocation[];
  serialNumberIds?: string[];
  /** Supplier-assigned lot/batch number captured at goods receipt (G01/G02). Optional. */
  lotNumber?: string;
  /** Unit serial number captured at goods receipt (G01/G02). Optional. */
  serialNumber?: string;
  /** Expiry date captured at goods receipt (written as Date, read as Timestamp). Optional. */
  expiryDate?: StoredDate;
  /** Per-line discount % (0-100). Mirrors CustomerInvoiceLine; absent = 0. */
  discountRate?: number;
  /** Per-line discount amount (takes precedence over discountRate when set). */
  discountAmount?: number;
  /** Per-line tax % (0-100) applied on the net (gross − discount). Absent = 0. */
  taxRate?: number;
  /** Per-line tax amount (takes precedence over taxRate when set). */
  taxAmount?: number;
}

export interface Address {
  line1: string;
  line2?: string;
  city: string;
  state?: string;
  postalCode?: string;
  country: string;
}

export interface ContactInfo {
  email: string;
  phone: string;
  mobile?: string;
}

// -- Scrap & Rework ------------------------------------------------------
export type ScrapReasonCode =
  | 'material_defect'
  | 'operator_error'
  | 'machine_failure'
  | 'tooling_wear'
  | 'process_deviation'
  | 'contamination'
  | 'dimensional_out_of_spec'
  | 'other';

export type ScrapDisposition = 'scrap' | 'rework' | 'use_as_is' | 'return_to_supplier';

// -- Quality Inspection --------------------------------------------------
export type InspectionPoint = 'receipt' | 'in_process' | 'final_output' | 'pre_dispatch';
export type InspectionResult = 'pass' | 'fail' | 'conditional' | 'pending';

// -- Cycle Counting ------------------------------------------------------
export type CycleCountStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled';
export type CycleCountMethod = 'abc' | 'random' | 'zone' | 'full';

// -- Lot Genealogy -------------------------------------------------------
export interface LotGenealogyEdge {
  parentLotId: string;
  childLotId: string;
  consumedQuantity: number;
  workOrderId?: string;
}
