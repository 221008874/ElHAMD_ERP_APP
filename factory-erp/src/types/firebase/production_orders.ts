import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, OrderStatus } from './common';
import type { BusinessDocumentAudit } from './business_document';

export interface ProductionOrder extends Timestamps, BusinessDocumentAudit {
  id: string;
  orderNumber: string;
  productId: string;
  bomId: string;
  routingId?: string;
  quantity: number;
  /** Cumulative good output across (possibly partial) completions. */
  producedQuantity: number;
  /** Cumulative scrapped units (consumed materials, never received to FG). */
  scrappedQuantity?: number;
  /** Cumulative units sent to rework (memo only — never added to produced). */
  reworkQuantity?: number;
  reworkNotes?: string;
  /** True when closed with remaining quantity unproduced (short-close). */
  shortClosed?: boolean;
  shortCloseReason?: string;
  status: OrderStatus;
  startedBy?: string;
  startedAt?: Timestamp;
  startDate?: Timestamp;
  endDate?: Timestamp;
  assignedTo?: string;
  notes?: string;
  createdBy: string;
  costCenterId?: string;
  /**
   * Optional receiving/output warehouse chosen at creation (display-only
   * intent — completion keeps asking for its own warehouse input).
   */
  warehouseId?: string;
  /** Total material cost consumed (sum of component costs × quantities). Populated on completion. */
  totalMaterialCost?: number;
  /** Total labor/machine cost absorbed (sum of stage times × work center rates). Populated on completion. */
  totalLaborCost?: number;
  /** Total manufacturing overhead absorbed. Populated on completion. */
  totalOverheadCost?: number;
  /** Total production cost (material + labor + overhead). Populated on completion. */
  totalProductionCost?: number;
  /** Unit cost = totalProductionCost / producedQuantity. Populated on completion. */
  unitCost?: number;
  /** Journal entry ID for material issuance (Dr WIP / Cr Inventory). */
  materialIssueEntryId?: string;
  /** Journal entry ID for labor absorption (Dr WIP / Cr Manufacturing Overhead). */
  laborEntryId?: string;
  /** Journal entry ID for overhead absorption (Dr WIP / Cr Manufacturing Overhead). */
  overheadEntryId?: string;
  /** Journal entry ID for production completion (Dr FG / Cr WIP). */
  completionEntryId?: string;
  /** Expected material cost = standardMaterialCostPerUnit × quantity. Snapshot from routing at creation. */
  expectedMaterialCost?: number;
  /** Expected labor cost = standardLaborCostPerUnit × quantity. Snapshot from routing at creation. */
  expectedLaborCost?: number;
  /** Expected overhead cost = standardOverheadCostPerUnit × quantity. Snapshot from routing at creation. */
  expectedOverheadCost?: number;
  /** Expected total production cost = expectedMaterial + expectedLabor + expectedOverhead. */
  expectedProductionCost?: number;
  /** Production variance = actualProductionCost − expectedProductionCost. Populated on completion. */
  productionVariance?: number;
  /** Journal entry ID for production variance (Dr/Cr Variance Account). */
  varianceEntryId?: string;
}

export interface ProductionOrderCreate {
  productId: string;
  bomId: string;
  routingId?: string;
  quantity: number;
  startDate?: Date;
  assignedTo?: string;
  notes?: string;
  costCenterId?: string;
  /** Optional receiving/output warehouse (persisted as-is, never required). */
  warehouseId?: string;
}

export interface ProductionOrderUpdate {
  quantity?: number;
  producedQuantity?: number;
  status?: OrderStatus;
  startDate?: Timestamp;
  endDate?: Timestamp;
  assignedTo?: string;
  notes?: string;
  costCenterId?: string;
  warehouseId?: string;
  totalMaterialCost?: number;
  totalLaborCost?: number;
  totalOverheadCost?: number;
  totalProductionCost?: number;
  unitCost?: number;
  materialIssueEntryId?: string;
  laborEntryId?: string;
  overheadEntryId?: string;
  completionEntryId?: string;
  expectedMaterialCost?: number;
  expectedLaborCost?: number;
  expectedOverheadCost?: number;
  expectedProductionCost?: number;
  productionVariance?: number;
  varianceEntryId?: string;
}
