import type { Timestamps } from './common';

export type StageStatus = 'pending' | 'in_progress' | 'completed' | 'skipped' | 'failed';

export interface ProductionStage extends Timestamps {
  id: string;
  productionOrderId: string;
  orderNumber: string;
  routingId: string;
  stepNumber: number;
  name: string;
  workCenterId: string;
  workCenterName?: string;
  status: StageStatus;
  startedAt?: Date;
  completedAt?: Date;
  assignedTo?: string;
  assignedToName?: string;
  quantityStarted: number;
  quantityCompleted: number;
  quantityScrapped: number;
  actualSetupTimeMinutes?: number;
  actualRunTimeMinutes?: number;
  actualQueueTimeMinutes?: number;
  machineId?: string;
  operatorNotes?: string;
  supervisorNotes?: string;
  qualityStatus?: 'pending' | 'passed' | 'failed';
  defectCount?: number;
  downtimeMinutes?: number;
  downtimeReason?: string;
}

export interface ProductionStageCreate {
  productionOrderId: string;
  orderNumber: string;
  routingId: string;
  stepNumber: number;
  name: string;
  workCenterId: string;
  workCenterName?: string;
}

export interface ProductionStageUpdate {
  status?: StageStatus;
  startedAt?: Date;
  completedAt?: Date;
  assignedTo?: string;
  assignedToName?: string;
  quantityStarted?: number;
  quantityCompleted?: number;
  quantityScrapped?: number;
  actualSetupTimeMinutes?: number;
  actualRunTimeMinutes?: number;
  actualQueueTimeMinutes?: number;
  operatorNotes?: string;
  supervisorNotes?: string;
  qualityStatus?: 'pending' | 'passed' | 'failed';
  defectCount?: number;
  downtimeMinutes?: number;
  downtimeReason?: string;
}

export interface ProductionStageListParams {
  productionOrderId?: string;
  status?: StageStatus;
  workCenterId?: string;
  limit?: number;
  search?: string;
}
