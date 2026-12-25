import type { Timestamp } from 'firebase/firestore';
import type { ScrapReasonCode, ScrapDisposition, Timestamps, ProductionOrderStatus } from './common';
import type { BusinessDocumentAudit } from './business_document';
import type { BomItem } from './boms';
import type { LotComponentLine } from './production_lots';

/**
 * The order's frozen copy of its BOM, taken at CREATION.
 *
 * Cost authority. `bomId` alone was not enough: the BOM document is mutable in
 * place (`BomRevisionService.approveRevision` overwrites `items`/`totalCost`), so
 * an order that stored only the id had its cost silently rewritten whenever the
 * formula changed — or whenever a component's `Product.costPrice` moved, which
 * the previous costing policy consulted on every completion.
 *
 * Mirrors the existing routing snapshots (`expectedMaterialCost` and friends,
 * `ProductionService.createProductionOrder`) and the stage timing snapshot
 * (`plannedSetupTimeMinutes`). It is written in the same creation batch, so there
 * is no second write site to keep in sync.
 *
 * IMMUTABLE once written. `firestore.rules` blocks any later change, so a
 * completed or in-flight order always costs what it cost when it was raised.
 * Absent on orders created before the migration; see the in-flight backfill.
 */
export interface ProductionOrderBomSnapshot {
  bomId: string;
  bomName: string;
  bomVersion: string;
  /** Complete frozen BOM lines, including each `unitCost`. */
  items: BomItem[];
  /** BOM total cost at snapshot time — the same figure the cost sheet shows. */
  totalCost: number;
  snapshottedAt: Timestamp;
}

export interface ProductionOrder extends Timestamps, BusinessDocumentAudit {
  id: string;
  orderNumber: string;
  productId: string;
  bomId: string;
  /** Frozen BOM cost basis. Absent only on pre-migration orders. */
  bomSnapshot?: ProductionOrderBomSnapshot;
  routingId?: string;
  /**
   * تشغيلة (production lot) this order draws from. A lot is one machine load:
   * materials are charged once for the whole group, and each member order
   * carries its share (see `lotPlannedQuantities`). Orders may also be created
   * WITHOUT a lot — the standalone per-order flow is unchanged.
   */
  lotId?: string;
  /** Denormalized lot number for display, mirroring `bomSnapshot`'s rationale. */
  lotNumber?: string;
  /**
   * This order's component share of the lot load, frozen at creation from the
   * order's own BOM × quantity × waste. Display/trace only — the authoritative
   * consumption still follows the order's frozen `bomSnapshot` at completion.
   */
  lotPlannedQuantities?: LotComponentLine[];
  quantity: number;
  /** Cumulative good output across (possibly partial) completions. */
  producedQuantity: number;
  /** Cumulative scrapped units (consumed materials, never received to FG). */
  scrappedQuantity?: number;
  /** Cumulative units sent to rework (memo only — never added to produced). */
  reworkQuantity?: number;
  reworkNotes?: string;
  /** Structured scrap reason code (required when scrap is recorded). */
  scrapReasonCode?: ScrapReasonCode;
  /** What to do with scrap units: scrap, rework, use_as_is, return_to_supplier. */
  scrapDisposition?: ScrapDisposition;
  /** Original work order this rework references (for cost/traceability). */
  reworkLinkedOrderId?: string;
  /** Original output/lot this rework references. */
  reworkLinkedOutputId?: string;
  /** True when closed with remaining quantity unproduced (short-close). */
  shortClosed?: boolean;
  shortCloseReason?: string;
  /**
   * Idempotency key of the last accepted completion submission. A retry that
   * carries the same key is a no-op, so a network retry cannot post a second
   * receipt or a second quality inspection.
   */
  lastCompletionKey?: string;
  /** True when forward flush already consumed material at order start. */
  materialIssued?: boolean;
  status: ProductionOrderStatus;
  startedBy?: string;
  startedAt?: Timestamp;
  startDate?: Timestamp;
  endDate?: Timestamp;
  assignedTo?: string;
  /** Display name of `assignedTo`, denormalized so lists need no user read. */
  assignedToName?: string;
  notes?: string;
  createdBy: string;
  costCenterId?: string;
    /**
     * Optional receiving/output warehouse chosen at creation (display-only
     * intent — completion keeps asking for its own warehouse input).
     */
    warehouseId?: string;
    /**
     * Material consumption timing for production orders:
     *  - 'backward'   consume at completion (default, unchanged behavior)
     *  - 'forward'    consume at order start/release
     *  - 'manual'     no automatic consumption; explicit material issue required
     */
    flushingMethod?: 'manual' | 'forward' | 'backward';
    /**
     * Manufacturing batch unit: production output quantity is measured in this
     * unit while stock is tracked in `stockUnit`/`baseUnit`. Conversion between
     * the two uses the product's declared `uomConversions`. Absent = units identical.
     */
    productionUnit?: string;
    /** Stock (inventory) unit this order tracks against; defaults to product baseUnit. */
    stockUnit?: string;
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
  // -- WIP Valuation -------------------------------------------------------
  /** Current WIP value (materials issued + labor + overhead absorbed to date). */
  wipValue?: number;
  /** Stage of completion percentage (0-100). */
  completionPercentage?: number;
  /** Standard cost variance (actual - standard). */
  costVariance?: number;
  /** Yield percentage (good output / total output including scrap). */
  yieldPercentage?: number;
  /** Journal entry ID for material issuance (Dr WIP / Cr Inventory). Latest completion. */
  materialIssueEntryId?: string;
  /** Journal entry ID for labor absorption (Dr WIP / Cr Manufacturing Overhead). Latest completion. */
  laborEntryId?: string;
  /** Journal entry ID for overhead absorption (Dr WIP / Cr Manufacturing Overhead). Latest completion. */
  overheadEntryId?: string;
  /** Journal entry ID for production completion (Dr FG / Cr WIP). Latest completion. */
  completionEntryId?: string;
  /**
   * Every material-issue entry posted for this order, one per completion.
   * An order completed in several partial completions posts one F1 entry each
   * time; the singular field above only ever holds the latest.
   */
  materialIssueEntryIds?: string[];
  /** Every labor-absorption entry posted for this order, one per completion. */
  laborEntryIds?: string[];
  /** Every overhead-absorption entry posted for this order, one per completion. */
  overheadEntryIds?: string[];
  /** Every finished-goods-receipt entry posted for this order, one per completion. */
  completionEntryIds?: string[];
  /** Every production-variance entry posted for this order, one per completion. */
  varianceEntryIds?: string[];
  /**
   * Cumulative material cost of the units that did not survive production, split
   * out of `totalMaterialCost` and expensed to the scrap account rather than
   * capitalised into finished goods.
   *
   * `totalMaterialCost` covers material consumed for BOTH good output and scrap
   * (it is computed on `producedQuantity + scrapQuantity`), so it alone cannot
   * answer "how much of this order's material was wasted?" — this field can.
   */
  scrapMaterialCost?: number;
  /** Journal entry ID for the scrap expense (Dr Scrap / Cr WIP). Latest completion. */
  scrapEntryId?: string;
  /** Every scrap-expense entry posted for this order, one per completion. */
  scrapEntryIds?: string[];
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
  /** Create the order as a member of this تشغيلة (validated by the service). */
  lotId?: string;
  quantity: number;
  startDate?: Date;
  assignedTo?: string;
  assignedToName?: string;
  notes?: string;
  costCenterId?: string;
  /** Optional receiving/output warehouse (persisted as-is, never required). */
  warehouseId?: string;
  /** Material consumption timing for this order; inherited from product if absent. */
  flushingMethod?: 'manual' | 'forward' | 'backward';
  /** Manufacturing batch unit for production output quantity. */
  productionUnit?: string;
}

export interface ProductionOrderUpdate {
  quantity?: number;
  producedQuantity?: number;
  status?: ProductionOrderStatus;
  startDate?: Timestamp;
  endDate?: Timestamp;
  assignedTo?: string;
  assignedToName?: string;
  notes?: string;
  costCenterId?: string;
  warehouseId?: string;
  /** Material consumption timing for this order. */
  flushingMethod?: 'manual' | 'forward' | 'backward';
  /** Manufacturing batch unit for production output quantity. */
  productionUnit?: string;
  /** True when forward flush already consumed material at order start. */
  materialIssued?: boolean;
  // -- WIP Valuation (best practice) --
  wipValue?: number;
  completionPercentage?: number;
  costVariance?: number;
  yieldPercentage?: number;
  scrapReasonCode?: ScrapReasonCode;
  scrapDisposition?: ScrapDisposition;
  reworkLinkedOrderId?: string;
  reworkLinkedOutputId?: string;
  /**
   * Present ONLY in the additive in-flight backfill, never in an ordinary edit.
   *
   * Firestore rules refuse any other write of this field, so it exists purely to
   * move pre-migration open orders onto a frozen cost basis exactly once; from
   * then on it is immutable like every other snapshot. Do not add it to a form.
   */
  bomSnapshot?: ProductionOrderBomSnapshot;
  totalMaterialCost?: number;
  totalLaborCost?: number;
  totalOverheadCost?: number;
  totalProductionCost?: number;
  unitCost?: number;
  materialIssueEntryId?: string;
  laborEntryId?: string;
  overheadEntryId?: string;
  completionEntryId?: string;
  materialIssueEntryIds?: string[];
  laborEntryIds?: string[];
  overheadEntryIds?: string[];
  completionEntryIds?: string[];
  scrapMaterialCost?: number;
  scrapEntryId?: string;
  scrapEntryIds?: string[];
  expectedMaterialCost?: number;
  expectedLaborCost?: number;
  expectedOverheadCost?: number;
  expectedProductionCost?: number;
  productionVariance?: number;
  varianceEntryId?: string;
  varianceEntryIds?: string[];
}
