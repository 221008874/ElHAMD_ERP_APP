import type { Timestamps, ZoneType } from './common';

export interface WarehouseZone extends Timestamps {
  id: string;
  warehouseId: string;
  name: string;
  code: string;
  type: ZoneType;
  description?: string;
  capacity?: number;
  currentOccupancy?: number;
  temperatureRange?: string;
  humidityRange?: string;
  isSecure?: boolean;
  isActive?: boolean;
  priority?: number;
}

export interface WarehouseZoneCreate {
  warehouseId: string;
  name: string;
  code: string;
  type: ZoneType;
  description?: string;
  capacity?: number;
  temperatureRange?: string;
  humidityRange?: string;
  isSecure?: boolean;
  isActive?: boolean;
  priority?: number;
}

export interface WarehouseZoneUpdate {
  name?: string;
  code?: string;
  type?: ZoneType;
  description?: string;
  capacity?: number;
  currentOccupancy?: number;
  temperatureRange?: string;
  humidityRange?: string;
  isSecure?: boolean;
  isActive?: boolean;
  priority?: number;
}

export interface WarehouseZoneListParams {
  warehouseId?: string;
  type?: ZoneType;
  isActive?: boolean;
  limit?: number;
  search?: string;
}
