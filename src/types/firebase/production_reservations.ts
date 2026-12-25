import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

/**
 * Production material reservation — the ownership ledger for stock a started
 * production order has committed to.
 *
 * WHY THIS EXISTS SEPARATELY FROM `InventoryReservation` (the sales one):
 * that type mandates `salesOrderId` / `salesOrderNumber`, pins them immutable,
 * and its rules block `delete` outright. Widening it would blur the sales
 * ledger's audit trail with production's, so production gets its own ledger
 * with the same shape and the same accounting invariant.
 *
 * The DOCUMENT is the ownership record; `stock_levels.reservedQuantity` is the
 * availability cache. Neither alone is sufficient: the counter stops a second
 * order from reserving the same units, and the document is what makes it safe to
 * release a slice later (you cannot safely subtract from a shared counter).
 *
 * Accounting invariant (mirrors the sales ledger, and is asserted by
 * `firestore.rules`):
 *
 *     originalQuantity === reservedQuantity + consumedQuantity + releasedQuantity
 *
 * `consumedQuantity` is the material actually drawn (F1), `releasedQuantity` is
 * what went back to the pool (cancel, or the abandoned remainder of a
 * short-close), and `reservedQuantity` is what is still spoken for.
 */
export type ProductionReservationStatus = 'active' | 'consumed' | 'released';

export type ProductionReservationReleaseReason =
  /** The order was cancelled before consuming anything. */
  | 'cancelled'
  /** Short-closed with a remainder abandoned. */
  | 'short_closed'
  /** The completion was redirected to a different warehouse; the old hold is void. */
  | 'warehouse_changed'
  /** Drained in full by completion. */
  | 'consumed';

export interface ProductionReservation extends Timestamps {
  id: string;
  productionOrderId: string;
  productionOrderNumber: string;
  productId: string;
  productName?: string;
  warehouseId: string;
  stockLevelId: string;
  /** Reserved when the order started. Never changes. */
  originalQuantity: number;
  /** Still spoken for. */
  reservedQuantity: number;
  /** Material actually drawn from stock. */
  consumedQuantity: number;
  /** Returned to the pool without being drawn. */
  releasedQuantity: number;
  status: ProductionReservationStatus;
  releaseReason?: ProductionReservationReleaseReason;
  releasedAt?: Timestamp;
  consumedAt?: Timestamp;
}
