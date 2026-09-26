import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export type PickListStatus = 'draft' | 'picking' | 'packed' | 'completed' | 'cancelled';

export interface PickListLotAllocation {
  lotId: string;
  quantity: number;
}

export interface PickListLine {
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  requiredQty: number;
  pickedQty: number;
  binId?: string;
  lotId?: string;
  lotAllocations?: PickListLotAllocation[];
  serialNumberIds?: string[];
}

export interface PickList extends Timestamps {
  id: string;
  pickNumber: string;
  deliveryId: string;
  salesOrderId?: string;
  warehouseId: string;
  status: PickListStatus;
  lines: PickListLine[];
  createdBy: string;
  packedBy?: string;
  packedAt?: Timestamp;
  completedAt?: Timestamp;
  notes?: string;
}
