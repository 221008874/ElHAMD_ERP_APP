import type { Timestamps, OrderStatus, LineItem } from './common';

export interface ProductionOrder extends Timestamps {
  id: string;
  orderNumber: string;
  productId: string;
  bomId: string;
  quantity: number;
  producedQuantity: number;
  status: OrderStatus;
  startDate?: Timestamp;
  endDate?: Timestamp;
  assignedTo?: string;
  notes?: string;
}

export interface ProductionOrderCreate {
  productId: string;
  bomId: string;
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
