import type { Timestamps, Status } from './common';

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
  name?: string;
  isActive?: boolean;
  notes?: string;
}
