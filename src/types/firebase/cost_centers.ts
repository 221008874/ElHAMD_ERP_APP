import type { Timestamps } from './common';

export interface CostCenter extends Timestamps {
  id: string;
  code: string;
  name: string;
  description?: string;
  isActive: boolean;
}

export interface CostCenterCreate {
  code: string;
  name: string;
  description?: string;
}

export interface CostCenterUpdate {
  name?: string;
  description?: string;
  isActive?: boolean;
}
