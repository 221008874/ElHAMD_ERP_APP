/**
 * Accounting Event Types — emitted by business modules.
 *
 * Each type maps to a set of PostingRules that resolve accounts from
 * AccountingSettings. Business modules never create journal entries
 * directly; they emit events and the AccountingEventHandler resolves
 * the accounts and posts the journal entry.
 */
export type AccountingEventType =
  | 'PURCHASE_RECEIPT'
  | 'PURCHASE_RETURN'
  | 'SALES_RETURN'
  | 'SUPPLIER_INVOICE'
  | 'CUSTOMER_INVOICE'
  | 'CREDIT_NOTE_AP'
  | 'CREDIT_NOTE_AR'
  | 'FX_REVALUATION'
  | 'PAYMENT_PAYABLE'
  | 'PAYMENT_RECEIVABLE'
  | 'PAYMENT_REVERSAL'
  | 'SALES_DELIVERY'
  | 'MATERIAL_ISSUE'
  | 'LABOR_ABSORPTION'
  | 'OVERHEAD_ABSORPTION'
  | 'FINISHED_GOODS_RECEIPT'
  | 'PRODUCTION_VARIANCE'
  | 'PRODUCTION_SCRAP'
  | 'ASSET_ACQUISITION'
  | 'ASSET_DISPOSAL'
  | 'DEPRECIATION'
  | 'PAYROLL_RUN'
  | 'INVENTORY_ADJUSTMENT';

/**
 * Accounting Event — emitted by a business module.
 * The handler resolves accounts and posts the journal entry.
 */
export interface AccountingEvent {
  eventType: AccountingEventType;
  /** Source document ID (e.g., GR id, delivery id, asset id) */
  sourceDocumentId: string;
  /** Source module for the journal entry */
  sourceModule: 'procurement' | 'sales' | 'inventory' | 'production' | 'assets' | 'hr' | 'manual';
  /** Human-readable description */
  description: string;
  /** Date of the economic event */
  entryDate: Date;
  /** Event-specific data — varies by eventType */
  data: Record<string, unknown>;
}
