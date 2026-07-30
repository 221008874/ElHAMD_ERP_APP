import type { Timestamps, OrderStatus, LineItem } from './common';

export interface Delivery extends Timestamps {
  id: string;
  deliveryNumber: string;
  salesOrderId: string;
  customerId: string;
  status: OrderStatus;
  items: LineItem[];
  deliveredBy: string;
  recipient?: string;
  deliveryAddress?: string;
  notes?: string;
  warehouseId: string;
}

export interface DeliveryCreate {
  salesOrderId: string;
  customerId: string;
  items: LineItem[];
  deliveredBy: string;
  recipient?: string;
  deliveryAddress?: string;
  notes?: string;
  warehouseId: string;
}

export interface DeliveryUpdate {
  status?: OrderStatus;
  items?: LineItem[];
  deliveredBy?: string;
  recipient?: string;
  deliveryAddress?: string;
  notes?: string;
}
