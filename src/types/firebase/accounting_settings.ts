import type { Timestamps } from './common';

/**
 * Accounting configuration stored as a singleton document
 * (`accounting_settings/default`).
 *
 * The default account links are what make the Chart of Accounts the
 * financial destination of transactions: as operational modules
 * (sales, procurement, production, inventory) start posting journal
 * entries, they will resolve the counterparty account from these links.
 */
export interface AccountingSettings extends Timestamps {
  id: string;
  /** Default currency code, e.g. "SAR". */
  currency?: string;
  /** Fiscal year start month (1-12). */
  fiscalYearStartMonth?: number;
  /** Default cash account for receipts/payments. */
  defaultCashAccountId?: string;
  /** Default bank account for receipts/payments. */
  defaultBankAccountId?: string;
  /** Accounts Receivable account (customer invoices). */
  defaultReceivablesAccountId?: string;
  /** Accounts Payable account (supplier invoices). */
  defaultPayablesAccountId?: string;
  /** Inventory account (stock in/out). */
  defaultInventoryAccountId?: string;
  /**
   * Inventory Adjustment account (expense) — debited when stock is written off
   * (count shortages, damage) and credited when a count finds stock, so stock
   * value changes reach the ledger instead of drifting from it.
   */
  defaultInventoryAdjustmentAccountId?: string;
  /** Retained earnings account (closing entries). */
  defaultRetainedEarningsAccountId?: string;
  /** Sales Revenue account. */
  defaultRevenueAccountId?: string;
  /** Cost of Goods Sold account. */
  defaultCostOfGoodsSoldAccountId?: string;
  /** Work in Progress account (asset — debited when materials are issued to production). */
  defaultWorkInProgressAccountId?: string;
  /** Finished Goods account (asset — debited when production completes). */
  defaultFinishedGoodsAccountId?: string;
  /** Labor Clearing account (liability — credited for absorbed labor cost). */
  defaultLaborClearingAccountId?: string;
  /** Manufacturing Overhead account (expense — credited for absorbed overhead cost). */
  defaultManufacturingOverheadAccountId?: string;
  /** Production Scrap account (expense — debited for scrapped material cost). */
  defaultScrapAccountId?: string;
  /** Production Variances account (expense — debited for material/labor/overhead variances). */
  defaultProductionVarianceAccountId?: string;
  /** Accumulated Depreciation account (contra-asset — credited for depreciation). */
  defaultAccumulatedDepreciationAccountId?: string;
  /** Depreciation Expense account (expense — debited for depreciation). */
  defaultDepreciationExpenseAccountId?: string;
  /** Loss on Disposal account (expense — debited/credited for disposal gain/loss). */
  defaultDisposalGainLossAccountId?: string;
  /** VAT receivable / input-tax account (asset — debited for purchase VAT). */
  defaultVatReceivableAccountId?: string;
  /** VAT payable / output-tax account (liability — credited for sales VAT). */
  defaultVatPayableAccountId?: string;
  /** Exchange gain/loss account (other income/expense — Dr/Cr by sign on FX revaluation). */
  defaultExchangeGainLossAccountId?: string;
  /**
   * HR / payroll mappings.
   *
   * Deliberately mapped rather than hardcoded to `5300` / `5200` / `2130`: the
   * seeded chart happens to carry salary expense, employee benefits and other
   * current liabilities, but a company that wants a dedicated salaries-payable
   * or social-insurance account creates it in the chart and selects it here.
   * An unmapped field makes payroll posting fail loud, never silently post to
   * the wrong account.
   */
  /** Salary expense account (expense — debited for gross payroll). */
  defaultPayrollExpenseAccountId?: string;
  /** Employee-benefits expense account (expense — debited for the employer contribution). */
  defaultPayrollBenefitsExpenseAccountId?: string;
  /** Payroll payable account (liability — credited for net pay and withheld contributions). */
  defaultPayrollPayableAccountId?: string;
  /**
   * Social-insurance contribution rates, as PERCENT (9.75 means 9.75%).
   *
   * Configurable on purpose: this is company-and-jurisdiction policy that
   * changes (and differs between national and resident employees), so no default
   * percentage is hardcoded anywhere. Unset means 0 — an unconfigured company
   * posts gross-to-net with no statutory deduction rather than a guessed one.
   */
  payrollSocialInsuranceEmployeeRate?: number;
  payrollSocialInsuranceEmployerRate?: number;
  /** Whether an absence day is deducted from pay, and how. Default: no deduction. */
  payrollDeductAbsence?: boolean;
  /** Overtime pay as a multiple of the hourly rate (e.g. 1.5). Unset = 0 (informational only). */
  payrollOvertimeMultiplier?: number;
  /**
   * Whether operational transactions auto-post journal entries.
   * Phase A stores the preference; actual posting hooks are added in
   * the journal-entry phase.
   */
  autoPostEnabled?: boolean;
  /** Updated by */
  updatedBy?: string;
}

export interface AccountingSettingsUpdate {
  currency?: string;
  fiscalYearStartMonth?: number;
  defaultCashAccountId?: string;
  defaultBankAccountId?: string;
  defaultReceivablesAccountId?: string;
  defaultPayablesAccountId?: string;
  defaultInventoryAccountId?: string;
  defaultInventoryAdjustmentAccountId?: string;
  defaultRetainedEarningsAccountId?: string;
  defaultRevenueAccountId?: string;
  defaultCostOfGoodsSoldAccountId?: string;
  defaultWorkInProgressAccountId?: string;
  defaultFinishedGoodsAccountId?: string;
  defaultLaborClearingAccountId?: string;
  defaultManufacturingOverheadAccountId?: string;
  defaultScrapAccountId?: string;
  defaultProductionVarianceAccountId?: string;
  defaultAccumulatedDepreciationAccountId?: string;
  defaultDepreciationExpenseAccountId?: string;
  defaultDisposalGainLossAccountId?: string;
  defaultExchangeGainLossAccountId?: string;
  defaultVatReceivableAccountId?: string;
  defaultVatPayableAccountId?: string;
  defaultPayrollExpenseAccountId?: string;
  defaultPayrollBenefitsExpenseAccountId?: string;
  defaultPayrollPayableAccountId?: string;
  payrollSocialInsuranceEmployeeRate?: number;
  payrollSocialInsuranceEmployerRate?: number;
  payrollDeductAbsence?: boolean;
  payrollOvertimeMultiplier?: number;
  autoPostEnabled?: boolean;
  /** Updated by */
  updatedBy?: string;
}
