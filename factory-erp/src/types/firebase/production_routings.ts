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
  plantId?: string;
  effectiveFrom?: import('firebase/firestore').Timestamp;
  effectiveTo?: import('firebase/firestore').Timestamp;
}

export interface ProductionRoutingCreate {
  productId: string;
  name: string;
  version: string;
  steps: RoutingStep[];
  standardMaterialCostPerUnit?: number;
  standardLaborCostPerUnit?: number;
  standardOverheadCostPerUnit?: number;
  /** Defaults to the sum of the standard costs above when omitted. */
  estimatedCostPerUnit?: number;
  notes?: string;
  plantId?: string;
  effectiveFrom?: Date;
  effectiveTo?: Date;
}

export interface ProductionRoutingUpdate {
  name?: string;
  version?: string;
  status?: Status;
  steps?: RoutingStep[];
  standardMaterialCostPerUnit?: number;
  standardLaborCostPerUnit?: number;
  standardOverheadCostPerUnit?: number;
  estimatedCostPerUnit?: number;
  notes?: string;
  plantId?: string;
  effectiveFrom?: import('firebase/firestore').Timestamp;
  effectiveTo?: import('firebase/firestore').Timestamp;
}

export interface ProductionRoutingListParams {
  productId?: string;
  status?: Status;
  limit?: number;
  search?: string;
  /**
   * Opaque Firestore cursor for the page to start at. Without it the list can
   * only ever return the FIRST `limit` rows, so a paginator built on these
   * params would show "page 1 of 2" and hand back the identical rows forever.
   */
  cursor?: unknown;
}
