import type { Timestamps, SerialStatus, QualityStatus } from './common';

export interface SerialNumber extends Timestamps {
  id: string;
  serialNumber: string;
  productId: string;
  lotNumber?: string;
  warehouseId: string;
  productName?: string;
  productCode?: string;
  status: SerialStatus;
  qualityStatus: QualityStatus;
  qualityNotes?: string;
  currentOrderId?: string;
  warrantyStartDate?: Date;
  warrantyEndDate?: Date;
  manufactureDate?: Date;
  expiryDate?: Date;
  lastScannedAt?: Date;
  lastScannedBy?: string;
  locationZone?: string;
  locationBin?: string;
  currentShipmentId?: string;
  lastLocationChange?: Date;
  notes?: string;
}

export interface SerialNumberCreate {
  serialNumber: string;
  productId: string;
  lotNumber?: string;
  warehouseId: string;
  status?: SerialStatus;
  qualityStatus?: QualityStatus;
  warrantyStartDate?: Date;
  warrantyEndDate?: Date;
  manufactureDate?: Date;
  expiryDate?: Date;
  locationZone?: string;
  locationBin?: string;
}

export interface SerialNumberUpdate {
  status?: SerialStatus;
  qualityStatus?: QualityStatus;
  qualityNotes?: string;
  currentOrderId?: string;
  currentShipmentId?: string;
  locationZone?: string;
  locationBin?: string;
  notes?: string;
}

export interface SerialNumberListParams {
  productId?: string;
  lotNumber?: string;
  warehouseId?: string;
  status?: SerialStatus;
  qualityStatus?: QualityStatus;
  limit?: number;
  startAfterId?: string;
  search?: string;
}

export interface SerialNumberScanResult {
  found: boolean;
  serialNumber?: SerialNumber;
  error?: string;
}

export interface SerialNumberMovement {
  serialNumberId: string;
  fromWarehouseId?: string;
  toWarehouseId?: string;
  fromLocation?: string;
  toLocation?: string;
  movementType: 'receiving' | 'transfer' | 'shipping' | 'return' | 'scrap';
  orderId?: string;
  shipmentId?: string;
  notes?: string;
}
