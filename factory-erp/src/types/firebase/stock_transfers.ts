import type { BusinessDocumentAudit } from './business_document';
import type { Timestamps, TransferStatus } from './common';

export interface TransferItem {
  productId: string;
  productName: string;
  quantity: number;
  lotId?: string;
  serialNumberId?: string;
}

export interface StockTransfer extends Timestamps, BusinessDocumentAudit {
  id: string;
  /** Sequential human number issued at create via DocumentNumberService (e.g. `TRF-000001`). Optional: legacy docs predate it. */
  transferNumber?: string;
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  items: TransferItem[];
  status: TransferStatus;
  notes: string;
  createdBy: string;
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
