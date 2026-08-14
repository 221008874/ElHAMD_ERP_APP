import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, OrderStatus, LineItem } from './common';

export interface SalesOrder extends Timestamps {
  id: string;
  soNumber: string;
  customerId: string;
  quotationId?: string;
  status: OrderStatus;
  items: LineItem[];
  subtotal: number;
  tax: number;
  total: number;
  orderedBy: string;
  approvedBy?: string;
  warehouseId?: string;
  deliveryDate?: Timestamp;
  notes?: string;
}

export interface SalesOrderCreate {
  customerId: string;
  quotationId?: string;
  items: LineItem[];
  subtotal: number;
  tax: number;
  total: number;
  warehouseId?: string;
  deliveryDate?: Date;
  notes?: string;
}

export interface SalesOrderUpdate {
  status?: OrderStatus;
  items?: LineItem[];
  subtotal?: number;
  tax?: number;
  total?: number;
  approvedBy?: string;
  deliveryDate?: Timestamp;
  notes?: string;
}
