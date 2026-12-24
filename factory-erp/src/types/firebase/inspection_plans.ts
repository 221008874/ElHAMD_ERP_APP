import type { Timestamps } from './common';
import type { InspectionType } from './quality_inspections';

export interface PlanCheck {
  parameter: string;
  expectedValue?: string;
  unit?: string;
  toleranceLower?: number;
  toleranceUpper?: number;
  /** Required checks block completion when failing; optional ones only warn. */
  required?: boolean;
}

export interface InspectionPlan extends Timestamps {
  id: string;
  planNumber: string;
  name: string;
  /** Product this plan applies to; absent = default plan for the type. */
  productId?: string;
  productCode?: string;
  productName?: string;
  inspectionType: InspectionType;
  checks: PlanCheck[];
  /** Sampling: percent of lot (0-100), fixed units, or full lot. */
  samplingMethod: 'percent' | 'fixed' | 'full';
  samplingValue: number;
  isActive: boolean;
  createdBy: string;
}

export interface InspectionPlanCreate {
  name: string;
  productId?: string;
  productCode?: string;
  productName?: string;
  inspectionType?: InspectionType;
  checks: PlanCheck[];
  samplingMethod?: 'percent' | 'fixed' | 'full';
  samplingValue?: number;
}
