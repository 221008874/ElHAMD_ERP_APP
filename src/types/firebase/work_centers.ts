import type { Timestamps } from './common';

export type WorkCenterStatus = 'active' | 'inactive' | 'maintenance' | 'breakdown';

export interface WorkCenter extends Timestamps {
  id: string;
  name: string;
  code: string;
  description?: string;
  warehouseId?: string;
  capacity: number;
  capacityUnit: string;
  costPerHour: number;
  /** Manufacturing overhead cost per hour (rent, utilities, depreciation, indirect labor). Defaults to 0. */
  overheadRate: number;
  costCurrency: string;
  setupTimeMinutes: number;
  status: WorkCenterStatus;
  efficiency?: number;
  utilization?: number;
  maintenanceSchedule?: string;
  lastMaintenanceDate?: Date;
  nextMaintenanceDate?: Date;
  assignedOperators?: string[];
  skills?: string[];
}

export interface WorkCenterCreate {
  name: string;
  code: string;
  description?: string;
  warehouseId?: string;
  capacity: number;
  capacityUnit: string;
  costPerHour: number;
  overheadRate?: number;
  costCurrency?: string;
  setupTimeMinutes?: number;
  status?: WorkCenterStatus;
  efficiency?: number;
  maintenanceSchedule?: string;
  skills?: string[];
}

export interface WorkCenterUpdate {
  name?: string;
  code?: string;
  description?: string;
  capacity?: number;
  capacityUnit?: string;
  costPerHour?: number;
  overheadRate?: number;
  setupTimeMinutes?: number;
  status?: WorkCenterStatus;
  efficiency?: number;
  utilization?: number;
  lastMaintenanceDate?: Date;
  nextMaintenanceDate?: Date;
  assignedOperators?: string[];
  skills?: string[];
}

export interface WorkCenterListParams {
  status?: WorkCenterStatus;
  isActive?: boolean;
  limit?: number;
  search?: string;
  /**
   * Opaque Firestore cursor for the page to start at. Without it the list can
   * only ever return the FIRST `limit` rows, so a paginator built on these
   * params would show "page 1 of 2" and hand back the identical rows forever.
   */
  cursor?: unknown;
}
