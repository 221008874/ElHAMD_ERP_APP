import { z } from 'zod';

export const accountFormSchema = z.object({
  code: z.string().trim().min(1, 'رقم الحساب مطلوب'),
  name: z.string().trim().min(1, 'اسم الحساب مطلوب'),
  parentId: z.string().optional(),
  accountType: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
  isGroup: z.boolean(),
  allowPosting: z.boolean(),
  description: z.string().trim().optional(),
  // PHASE 4: the three reporting classifications. They already existed on
  // `AccountCreate` / `AccountUpdate` and are already persisted by
  // AccountingService.createAccount/updateAccount, but nothing could SET them, so
  // every user-created account was written with `null` and was therefore
  // silently excluded from the cash-flow statement and from inventory valuation,
  // and its income-statement / balance-sheet line was placed by the
  // `resolveCategory` fallback instead of an explicit choice.
  //
  // The option lists are the EXISTING domain enums (types/firebase/accounts.ts) —
  // no new classification is introduced. All three stay optional and nullable so
  // a historical or untouched account remains representable; downstream reports
  // handle `null` deliberately:
  //   - `category`          -> AccountingReportService.resolveCategory falls back
  //                            on accountType for the Income Statement and the
  //                            Balance Sheet.
  //   - `cashFlowCategory`  -> ABSENT means "excluded from the cash-flow
  //                            statement" (that is the documented meaning in the
  //                            Account type), which is also the correct treatment
  //                            for genuinely non-cash items such as depreciation.
  //   - `isInventory`       -> false/absent simply is not picked up by
  //                            inventory valuation, which selects `isInventory === true`.
  category: z.enum([
    'current_asset', 'non_current_asset', 'accum_depreciation',
    'current_liability', 'non_current_liability', 'equity',
    'revenue', 'cogs', 'operating_expense', 'other_income', 'other_expense',
  ]).optional(),
  cashFlowCategory: z.enum(['operating', 'investing', 'financing']).optional(),
  isInventory: z.boolean().optional(),
  /** Editable only for an existing account (deactivation is guarded by the service). */
  isActive: z.boolean().optional(),
});

export type AccountFormData = z.infer<typeof accountFormSchema>;

export const accountTypeOptions: Array<{ value: AccountFormData['accountType']; label: string }> = [
  { value: 'asset', label: 'الأصول' },
  { value: 'liability', label: 'الخصوم' },
  { value: 'equity', label: 'حقوق الملكية' },
  { value: 'revenue', label: 'الإيرادات' },
  { value: 'expense', label: 'المصروفات' },
];

export const accountTypeLabels: Record<AccountFormData['accountType'], string> = {
  asset: 'الأصول',
  liability: 'الخصوم',
  equity: 'حقوق الملكية',
  revenue: 'الإيرادات',
  expense: 'المصروفات',
};

/**
 * PHASE 4: the reporting classifications the form can set, drawn from the same
 * enums the schema validates. `value: ''` means "not set" and is sent as
 * `undefined`, which AccountingService persists as `null`.
 */
export const accountCategoryOptions: Array<{ value: '' | NonNullable<AccountFormData['category']>; label: string }> = [
  { value: '', label: 'غير محدد' },
  { value: 'current_asset', label: 'أصل متداول' },
  { value: 'non_current_asset', label: 'أصل غير متداول' },
  { value: 'accum_depreciation', label: 'إهلاك تراكمي' },
  { value: 'current_liability', label: 'خصم متداول' },
  { value: 'non_current_liability', label: 'خصم غير متداول' },
  { value: 'equity', label: 'حقوق ملكية' },
  { value: 'revenue', label: 'إيراد' },
  { value: 'cogs', label: 'تكلفة البضاعة المباعة' },
  { value: 'operating_expense', label: 'مصروف تشغيل' },
  { value: 'other_income', label: 'إيراد آخر' },
  { value: 'other_expense', label: 'مصروف آخر' },
];

export const cashFlowCategoryOptions: Array<{ value: '' | NonNullable<AccountFormData['cashFlowCategory']>; label: string }> = [
  { value: '', label: 'مستبعد من قائمة التدفقات النقدية' },
  { value: 'operating', label: 'عمليات تشغيلية' },
  { value: 'investing', label: 'عمليات استثمارية' },
  { value: 'financing', label: 'عمليات تمويلية' },
];
