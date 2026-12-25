import type { Timestamps } from './common';

/**
 * System-wide general settings stored as a singleton document
 * (`settings/general`).
 */
export interface GeneralSettings extends Timestamps {
  id: string;
  /** Company / business display name */
  companyName: string;
  /** Company name in English (for documents/reports) */
  companyNameEn?: string;
  /** Company tax/CR number */
  taxId?: string;
  /**
   * @deprecated Managed exclusively from Accounting Settings
   * (`accounting_settings/default`). Kept only as legacy data from before the
   * settings split; new saves never write it and the UI no longer exposes it.
   */
  currency?: string;
  /** Default warehouse ID for new transactions */
  defaultWarehouseId?: string;
  /** Contact email */
  contactEmail?: string;
  /** Contact phone */
  contactPhone?: string;
  /** Company address */
  address?: string;
  /** Whether the system allows negative stock */
  allowNegativeStock?: boolean;
  /** Cycle-count frequency in days per ABC class (defaults A:30, B:90, C:180). */
  cycleCountDays?: { A?: number; B?: number; C?: number };
  /** Grace period (days) before expired lots are flagged */
  expiryAlertDays?: number;
  /**
   * Allowed relative gap (%) between a routing's standard material cost and
   * the BOM's theoretical material cost before production screens warn.
   * Missing means the app default (10%).
   */
  productionCostTolerancePct?: number;
  /** Updated by */
  updatedBy?: string;
}

export interface GeneralSettingsUpdate {
  companyName?: string;
  companyNameEn?: string;
  taxId?: string;
  /**
   * @deprecated Managed exclusively from Accounting Settings
   * (`accounting_settings/default`). Kept for backward-compatible reads of
   * legacy documents only.
   */
  currency?: string;
  defaultWarehouseId?: string;
  contactEmail?: string;
  contactPhone?: string;
  address?: string;
  allowNegativeStock?: boolean;
  cycleCountDays?: { A?: number; B?: number; C?: number };
  expiryAlertDays?: number;
  productionCostTolerancePct?: number;
  updatedBy?: string;
}
