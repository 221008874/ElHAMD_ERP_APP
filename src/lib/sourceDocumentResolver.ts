import type { JournalSourceModule } from '../types/firebase/journal_entries';

/**
 * Resolves a source document reference (from a JournalEntry) to a
 * human-readable label and a route for navigation.
 */
export interface SourceDocumentLink {
  label: string;
  route: string;
}

const MODULE_LABELS: Record<JournalSourceModule, string> = {
  procurement: 'مشتريات',
  sales: 'مبيعات',
  inventory: 'مخزون',
  production: 'إنتاج',
  assets: 'أصول',
  hr: 'موارد بشرية',
  manual: 'يدوي',
};

const DOC_TYPE_LABELS: Record<string, string> = {
  purchase_receipt: 'سند استلام',
  supplier_invoice: 'فاتورة مورد',
  payment_payable: 'دفع مورد',
  payment_receivable: 'قبض عميل',
  payment_reversal: 'عكس دفعة',
  sales_delivery: 'سند تسليم',
  material_issue: 'صرف مواد',
  labor_absorption: 'احتطان أجور',
  overhead_absorption: 'احتطان نفقات عامة',
  finished_goods_receipt: 'استلام مصنعيات',
  production_variance: 'انحراف إنتاج',
  asset_acquisition: ' acquiring أصل',
  asset_disposal: 'تخلي أصل',
  depreciation: 'إهلاك',
period_closing: 'إغلاق فترة',
  payroll_run: 'كشف رواتب',
  opening: 'قيد افتتاحي',
};

/**
 * Map sourceDocumentType + sourceModule to a route and label.
 * Returns null if the document type is not resolvable.
 */
export function resolveSourceDocument(
  sourceModule: JournalSourceModule,
  sourceDocumentType: string,
  sourceDocumentId: string,
): SourceDocumentLink | null {
  const moduleLabel = MODULE_LABELS[sourceModule] ?? sourceModule;
  const typeLabel = DOC_TYPE_LABELS[sourceDocumentType] ?? sourceDocumentType;

  switch (sourceModule) {
    case 'production':
      return {
        label: `أمر إنتاج — ${typeLabel}`,
        route: `/production/orders/${sourceDocumentId}`,
      };

    case 'procurement':
      switch (sourceDocumentType) {
        case 'purchase_receipt':
          return {
            label: `استلام بضائع — ${sourceDocumentId.slice(0, 8)}`,
            route: `/procurement/goods-receipts`,
          };
        case 'supplier_invoice':
          return {
            label: `فاتورة مورد — ${sourceDocumentId.slice(0, 8)}`,
            route: `/accounting/supplier-invoices`,
          };
        case 'payment_payable':
        case 'payment_receivable':
        case 'payment_reversal':
          return {
            label: `دفعة — ${sourceDocumentId.slice(0, 8)}`,
            route: `/accounting/payments`,
          };
        default:
          return {
            label: `${moduleLabel} — ${sourceDocumentId.slice(0, 8)}`,
            route: `/procurement/goods-receipts`,
          };
      }

    case 'sales':
      switch (sourceDocumentType) {
        case 'sales_delivery':
          return {
            label: `تسليم — ${sourceDocumentId.slice(0, 8)}`,
            route: `/sales/deliveries`,
          };
        case 'payment_receivable':
        case 'payment_payable':
        case 'payment_reversal':
          return {
            label: `دفعة — ${sourceDocumentId.slice(0, 8)}`,
            route: `/accounting/payments`,
          };
        default:
          return {
            label: `${moduleLabel} — ${sourceDocumentId.slice(0, 8)}`,
            route: `/sales/deliveries`,
          };
      }

    case 'assets':
      switch (sourceDocumentType) {
        case 'depreciation':
          return {
            label: `إهلاك — ${sourceDocumentId.slice(0, 8)}`,
            route: `/assets/depreciation`,
          };
        default:
          return {
            label: `أصل — ${sourceDocumentId.slice(0, 8)}`,
            route: `/assets/list`,
          };
      }

    // A payroll run's journal entry links back to the run that produced it, so
    // the GL stays traceable to the payslips behind it. A payroll disbursement
    // (the settlement of the payable) links to the same screen.
    case 'hr':
      return {
        label: sourceDocumentType === 'payroll_payment'
          ? `صرف رواتب — ${sourceDocumentId.slice(0, 8)}`
          : `كشف رواتب — ${sourceDocumentId.slice(0, 8)}`,
        route: `/hr/payroll`,
      };

    case 'manual':
      // An opening entry has no upstream business document, but it does have a
      // home: the opening-entries screen. Linking it keeps the GL's source
      // column traceable instead of dead.
      if (sourceDocumentType === 'opening') {
        return {
          label: 'قيود افتتاحية',
          route: '/accounting/opening-entries',
        };
      }
      return null;

    case 'inventory':
      return {
        label: `مخزون — ${sourceDocumentId.slice(0, 8)}`,
        route: `/inventory/stock-levels`,
      };

    default:
      return null;
  }
}

/**
 * Returns a short Arabic label for a source module.
 */
export function sourceModuleLabel(sourceModule: JournalSourceModule): string {
  return MODULE_LABELS[sourceModule] ?? sourceModule;
}

/**
 * Returns a short Arabic label for a source document type.
 */
export function sourceDocumentTypeLabel(sourceDocumentType: string): string {
  return DOC_TYPE_LABELS[sourceDocumentType] ?? sourceDocumentType;
}
