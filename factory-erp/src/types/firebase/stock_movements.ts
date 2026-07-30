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
}

export interface StockMovementCreate {
  productId: string;
  warehouseId: string;
  movementType: InventoryMovementType;
  quantity: number;
  referenceType: string;
  referenceId: string;
  notes?: string;
}
