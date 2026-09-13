export type AccountingSubTab = 'general-ledger' | 'trial-balance' | 'income-statement' | 'balance-sheet' | 'cash-flow' | 'ar-aging' | 'ap-aging' | 'inventory-valuation' | 'vat-summary' | 'dunning' | 'fx-exposure';

export const ACCOUNTING_SUB_TABS: { key: AccountingSubTab; label: string }[] = [
  { key: 'general-ledger', label: 'دفتر الأستاذ العام' },
  { key: 'trial-balance', label: 'ميزان المراجعة' },
  { key: 'income-statement', label: 'قائمة الدخل' },
  { key: 'balance-sheet', label: 'الميزانية العمومية' },
  { key: 'cash-flow', label: 'التدفقات النقدية' },
  { key: 'ar-aging', label: 'أعمار الذمم المدينة' },
  { key: 'ap-aging', label: 'أعمار الذمم الدائنة' },
  { key: 'inventory-valuation', label: 'تقييم المخزون' },
  { key: 'vat-summary', label: 'ملخص الضريبة' },
  { key: 'dunning', label: 'المتابعة التحصيلية' },
  { key: 'fx-exposure', label: 'التعرض للعملات' },
];

export function today() { return new Date(); }
export function startOfYear() { return new Date(today().getFullYear(), 0, 1); }
export function toInputDate(d: Date) { return d && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : ''; }
