import type { Timestamps, TransferStatus } from './common';

export interface TransferItem {
  productId: string;
  productName: string;
  quantity: number;
}

export interface StockTransfer extends Timestamps {
  id: string;
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  items: TransferItem[];
  status: TransferStatus;
  notes: string;
  createdBy: string;
  approvedBy?: string;
  completedBy?: string;
}

export interface StockTransferCreate {
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  items: TransferItem[];
  notes: string;
}

export interface StockTransferUpdate {
  status?: TransferStatus;
  approvedBy?: string;
  completedBy?: string;
  notes?: string;
}
