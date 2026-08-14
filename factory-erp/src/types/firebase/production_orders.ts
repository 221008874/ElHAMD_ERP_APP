import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, OrderStatus } from './common';

export interface ProductionOrder extends Timestamps {
  id: string;
  orderNumber: string;
  productId: string;
  bomId: string;
  routingId?: string;
  quantity: number;
  producedQuantity: number;
  status: OrderStatus;
  startDate?: Timestamp;
  endDate?: Timestamp;
  assignedTo?: string;
  notes?: string;
  createdBy: string;
}

export interface ProductionOrderCreate {
  productId: string;
  bomId: string;
  routingId?: string;
  quantity: number;
  startDate?: Date;
  assignedTo?: string;
  notes?: string;
}

export interface ProductionOrderUpdate {
  quantity?: number;
  producedQuantity?: number;
  status?: OrderStatus;
  startDate?: Timestamp;
  endDate?: Timestamp;
  assignedTo?: string;
  notes?: string;
}
