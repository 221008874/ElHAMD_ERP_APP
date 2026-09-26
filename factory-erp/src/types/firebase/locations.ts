import type { Timestamps } from './common';

export interface Location extends Timestamps {
  id: string;
  warehouseId: string;
  code: string;
  name: string;
  isActive: boolean;
  notes?: string;
}

export interface LocationCreate {
  warehouseId: string;
  code: string;
  name: string;
  notes?: string;
}

export interface LocationUpdate {
  code?: never;
  name?: string;
  isActive?: boolean;
  notes?: string;
}
