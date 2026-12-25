import type { Timestamps, Address } from './common';

/**
 * What a warehouse stores.
 *
 * Materials and finished goods are physically different stores in a factory
 * (raw-material store vs finished-goods store), and the stock screens are the
 * place that distinction has to be visible. `mixed` is the legacy/any default:
 * a warehouse that predates this field is not assumed to be one or the other.
 */
export type WarehouseType = 'raw_materials' | 'finished_goods' | 'mixed';

export const WAREHOUSE_TYPES: readonly WarehouseType[] = ['raw_materials', 'finished_goods', 'mixed'];

export const WAREHOUSE_TYPE_LABELS: Record<WarehouseType, string> = {
  raw_materials: 'مواد خام',
  finished_goods: 'منتجات نهائية',
  mixed: 'مختلط',
};

export interface Warehouse extends Timestamps {
  id: string;
  code: string;
  name: string;
  address: Address;
  isActive: boolean;
  notes?: string;
  /**
   * What this warehouse stores. Absent on records created before the field
   * existed; treat as `mixed` (see `WAREHOUSE_TYPE_LABELS`).
   */
  warehouseType?: WarehouseType;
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
  warehouseType?: WarehouseType;
  allowNegativeStock?: boolean;
}

export interface WarehouseUpdate {
  code?: never;
  name?: string;
  address?: Address;
  isActive?: boolean;
  notes?: string;
  warehouseType?: WarehouseType;
  allowNegativeStock?: boolean;
}
