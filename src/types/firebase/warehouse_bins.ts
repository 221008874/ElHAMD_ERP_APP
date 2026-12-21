import type { Timestamps } from './common';

export interface WarehouseBin extends Timestamps {
  id: string;
  warehouseId: string;
  zoneId: string;
  name: string;
  code: string;
  aisle?: string;
  rack?: string;
  shelf?: string;
  level?: string;
  position?: string;
  capacity?: number;
  currentOccupancy?: number;
  productIds?: string[];
  isActive?: boolean;
  isPickable?: boolean;
  isReceivable?: boolean;
  temperatureRange?: string;
  humidityRange?: string;
  lastInventoryCount?: Date;
  lastInventoryCountBy?: string;
}

export interface WarehouseBinCreate {
  warehouseId: string;
  zoneId: string;
  name: string;
  code: string;
  aisle?: string;
  rack?: string;
  shelf?: string;
  level?: string;
  position?: string;
  capacity?: number;
  productIds?: string[];
  isActive?: boolean;
  isPickable?: boolean;
  isReceivable?: boolean;
  temperatureRange?: string;
  humidityRange?: string;
}

export interface WarehouseBinUpdate {
  name?: string;
  code?: string;
  aisle?: string;
  rack?: string;
  shelf?: string;
  level?: string;
  position?: string;
  capacity?: number;
  currentOccupancy?: number;
  productIds?: string[];
  isActive?: boolean;
  isPickable?: boolean;
  isReceivable?: boolean;
  temperatureRange?: string;
  humidityRange?: string;
  lastInventoryCount?: Date;
  lastInventoryCountBy?: string;
}

export interface WarehouseBinListParams {
  warehouseId?: string;
  zoneId?: string;
  isActive?: boolean;
  isPickable?: boolean;
  limit?: number;
  search?: string;
}

export interface BinLocation {
  warehouseId: string;
  zoneId: string;
  binId: string;
  zoneCode: string;
  binCode: string;
  fullPath: string;
}
