import type { Timestamps } from './common';

/**
 * Aggregate quality metrics, computed periodically or on demand.
 */
export interface QualityMetric extends Timestamps {
  id: string;
  /** Period this metric covers, e.g. "2026-07" for monthly */
  period: string;
  /** 'daily' | 'weekly' | 'monthly' | 'quarterly' */
  granularity: 'daily' | 'weekly' | 'monthly' | 'quarterly';
  /** Total inspections performed */
  totalInspections: number;
  /** Inspections that passed */
  passedInspections: number;
  /** Inspections that failed */
  failedInspections: number;
  /** Inspections with conditional pass */
  conditionalInspections: number;
  /** First-pass yield rate (passed / total) */
  firstPassYield: number;
  /** Total NCRs opened */
  totalNcrs: number;
  /** NCRs by severity */
  ncrsBySeverity: {
    critical: number;
    major: number;
    minor: number;
  };
  /** NCRs by source */
  ncrsBySource: {
    inspection: number;
    production: number;
    customer: number;
    audit: number;
    supplier: number;
    other: number;
  };
  /** Total CAPAs opened */
  totalCapas: number;
  /** CAPAs completed on time */
  capasOnTime: number;
  /** CAPAs completed late */
  capasLate: number;
  /** CAPA effectiveness rate (effective / total verified) */
  capaEffectivenessRate: number;
  /** Average time to close NCR (in days) */
  avgNcrResolutionDays: number;
  /** Average time to close CAPA (in days) */
  avgCapaResolutionDays: number;
  /** Cost of quality (estimated total from NCRs + CAPAs) */
  costOfQuality: number;
  /** Customer complaints count */
  customerComplaints: number;
  /** Supplier quality issues count */
  supplierIssues: number;
  /** Top non-conformance categories */
  topNcrCategories: Array<{
    category: string;
    count: number;
  }>;
}

export type QualityMetricCreate = Omit<QualityMetric, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'>;

export interface QualityDashboardSummary {
  /** Open NCRs count */
  openNcrs: number;
  /** Open CAPAs count */
  openCapas: number;
  /** Overdue CAPAs count */
  overdueCapas: number;
  /** Inspections scheduled this week */
  scheduledThisWeek: number;
  /** Inspections pending results */
  pendingInspections: number;
  /** First-pass yield (current month) */
  currentYield: number;
  /** Passed completed inspections backing currentYield (numerator). Additive. */
  yieldNumerator?: number;
  /** Total completed inspections backing currentYield (denominator). Additive. */
  yieldDenominator?: number;
  /** Critical NCRs count */
  criticalNcrs: number;
  /** NCRs trend (last 6 months) */
  ncrTrend: Array<{ period: string; count: number }>;
}
