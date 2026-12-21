import type { Timestamps, Address } from './common';

export interface Warehouse extends Timestamps {
  id: string;
  code: string;
  name: string;
  address: Address;
  isActive: boolean;
  notes?: string;
  /**
   * Per-warehouse negative-stock override. When set, it wins over the global
   * `GeneralSettings.allowNegativeStock` for every warehouse-scoped stock
   * write. Undefined = inherit global.
   */
  allowNegativeStock?: boolean;
}

export interface WarehouseCreate {
  code: string;
  name: string;
  address: Address;
  notes?: string;
  allowNegativeStock?: boolean;
}

export interface WarehouseUpdate {
  code?: never;
  name?: string;
  address?: Address;
  isActive?: boolean;
  notes?: string;
  allowNegativeStock?: boolean;
}
