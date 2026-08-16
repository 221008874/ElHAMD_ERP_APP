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
  /** Default currency code (e.g. SAR) */
  currency?: string;
  /** Default warehouse ID for new transactions */
  defaultWarehouseId?: string;
  /** Low-stock threshold % used for alerts when a stock level has no minStock */
  lowStockThreshold?: number;
  /** Contact email */
  contactEmail?: string;
  /** Contact phone */
  contactPhone?: string;
  /** Company address */
  address?: string;
  /** Active fiscal year, e.g. "2026" */
  fiscalYear?: string;
  /** Whether the system allows negative stock */
  allowNegativeStock?: boolean;
  /** Grace period (days) before expired lots are flagged */
  expiryAlertDays?: number;
  /** Updated by */
  updatedBy?: string;
}

export interface GeneralSettingsUpdate {
  companyName?: string;
  companyNameEn?: string;
  taxId?: string;
  currency?: string;
  defaultWarehouseId?: string;
  lowStockThreshold?: number;
  contactEmail?: string;
  contactPhone?: string;
  address?: string;
  fiscalYear?: string;
  allowNegativeStock?: boolean;
  expiryAlertDays?: number;
  updatedBy?: string;
}
