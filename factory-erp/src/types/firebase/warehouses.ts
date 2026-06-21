import type { Timestamps, Status, Address } from './common';

export interface Warehouse extends Timestamps {
  id: string;
  code: string;
  name: string;
  address: Address;
  isActive: boolean;
  notes?: string;
}

export interface WarehouseCreate {
  code: string;
  name: string;
  address: Address;
  notes?: string;
}

export interface WarehouseUpdate {
  name?: string;
  address?: Address;
  isActive?: boolean;
  notes?: string;
}
