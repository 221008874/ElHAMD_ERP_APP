import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export type InventoryReservationStatus = 'active' | 'consumed' | 'released';

export type InventoryReservationReleaseReason = 'cancelled' | 'short_closed' | 'delivered';

export interface InventoryReservation extends Timestamps {
  id: string;
  salesOrderId: string;
  salesOrderNumber: string;
  productId: string;
  warehouseId: string;
  stockLevelId: string;
  originalQuantity: number;
  reservedQuantity: number;
  consumedQuantity: number;
  releasedQuantity: number;
  status: InventoryReservationStatus;
  lastDeliveryId?: string;
  releaseReason?: InventoryReservationReleaseReason;
  releasedAt?: Timestamp;
  consumedAt?: Timestamp;
}
