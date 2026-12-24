import type { Timestamps, InventoryMovementType } from './common';

export interface StockMovement extends Timestamps {
  id: string;
  productId: string;
  warehouseId: string;
  movementType: InventoryMovementType;
  quantity: number;
  referenceType: string;
  referenceId: string;
  notes: string;
  createdBy: string;
  /**
   * Adjustment snapshot: on-hand quantity before and after the adjustment.
   * Optional (additive): movements written before this field existed, and
   * non-adjustment movements, simply omit them — UI must render gracefully.
   */
  oldQuantity?: number;
  newQuantity?: number;
}

export interface StockMovementCreate {
  productId: string;
  warehouseId: string;
  movementType: InventoryMovementType;
  quantity: number;
  referenceType: string;
  referenceId: string;
  notes?: string;
  /** On-hand before the adjustment (adjustment movements only). */
  oldQuantity?: number;
  /** On-hand after the adjustment (adjustment movements only). */
  newQuantity?: number;
}
