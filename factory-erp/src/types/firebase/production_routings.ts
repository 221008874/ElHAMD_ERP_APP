import type { Timestamps, Status } from './common';

export interface RoutingStep {
  stepNumber: number;
  name: string;
  description?: string;
  workCenterId: string;
  workCenterName?: string;
  setupTimeMinutes: number;
  runTimeMinutes: number;
  quantityPerStep: number;
  queueTimeMinutes?: number;
  moveTimeMinutes?: number;
  inspectionTimeMinutes?: number;
  notes?: string;
  requiredSkills?: string[];
}

export interface ProductionRouting extends Timestamps {
  id: string;
  productId: string;
  productName?: string;
  name: string;
  version: string;
  status: Status;
  steps: RoutingStep[];
  totalSetupTime: number;
  totalRunTime: number;
  totalLeadTime: number;
  estimatedCostPerUnit: number;
  standardMaterialCostPerUnit?: number;
  standardLaborCostPerUnit?: number;
  standardOverheadCostPerUnit?: number;
  notes?: string;
}

export interface ProductionRoutingCreate {
  productId: string;
  name: string;
  version: string;
  steps: RoutingStep[];
  standardMaterialCostPerUnit?: number;
  standardLaborCostPerUnit?: number;
  standardOverheadCostPerUnit?: number;
  notes?: string;
}

export interface ProductionRoutingUpdate {
  name?: string;
  version?: string;
  status?: Status;
  steps?: RoutingStep[];
  standardMaterialCostPerUnit?: number;
  standardLaborCostPerUnit?: number;
  standardOverheadCostPerUnit?: number;
  notes?: string;
}

export interface ProductionRoutingListParams {
  productId?: string;
  status?: Status;
  limit?: number;
  search?: string;
}
