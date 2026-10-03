import { z } from 'zod';

export const accountingSettingsSchema = z.object({
  currency: z.string().trim().min(3, 'رمز العملة مطلوب (مثل SAR)').max(5),
  fiscalYearStartMonth: z.number({ message: 'الرجاء اختيار الشهر' }).int().min(1).max(12),
  defaultCashAccountId: z.string().optional(),
  defaultBankAccountId: z.string().optional(),
  defaultReceivablesAccountId: z.string().optional(),
  defaultPayablesAccountId: z.string().optional(),
  defaultInventoryAccountId: z.string().optional(),
  defaultRetainedEarningsAccountId: z.string().optional(),
  defaultRevenueAccountId: z.string().optional(),
  defaultCostOfGoodsSoldAccountId: z.string().optional(),
  defaultWorkInProgressAccountId: z.string().optional(),
  defaultFinishedGoodsAccountId: z.string().optional(),
  defaultManufacturingOverheadAccountId: z.string().optional(),
  defaultLaborClearingAccountId: z.string().optional(),
  defaultScrapAccountId: z.string().optional(),
  defaultProductionVarianceAccountId: z.string().optional(),
  defaultAccumulatedDepreciationAccountId: z.string().optional(),
  defaultDepreciationExpenseAccountId: z.string().optional(),
  defaultDisposalGainLossAccountId: z.string().optional(),
  defaultVatReceivableAccountId: z.string().optional(),
  defaultVatPayableAccountId: z.string().optional(),
  // FX revaluation posts the unrealized difference between an invoice's
  // carrying value and its value at the closing rate, so it needs a gain/loss
  // account of its own. It was declared on AccountingSettings and hard-required
  // by FxRevaluationService, but was missing from this schema, from the form
  // defaults and from the JSX -- so `saveSettings` could never set it and FX
  // revaluation always failed with "Exchange gain/loss account is not
  // configured". Until it can be set here, the FX posting path has no way to
  // produce a revaluation.
  defaultExchangeGainLossAccountId: z.string().optional(),
  // HR / payroll. Optional in the form (a company may not have configured
  // payroll yet) but REQUIRED by the payroll posting path, which fails loud
  // rather than guessing an account.
  defaultPayrollExpenseAccountId: z.string().optional(),
  defaultPayrollBenefitsExpenseAccountId: z.string().optional(),
  defaultPayrollPayableAccountId: z.string().optional(),
  // Percentages (9.75 means 9.75%). No default: unset means no statutory
  // deduction, which is honest, rather than a hardcoded guess at a statutory rate.
  payrollSocialInsuranceEmployeeRate: z.number({ message: 'أدخل نسبة اشتراك الموظف' }).min(0).max(100).optional(),
  payrollSocialInsuranceEmployerRate: z.number({ message: 'أدخل نسبة اشتراك صاحب العمل' }).min(0).max(100).optional(),
  payrollDeductAbsence: z.boolean().optional(),
  payrollOvertimeMultiplier: z.number({ message: 'أدخل معامل العمل الإضافي' }).min(0).max(100).optional(),
  autoPostEnabled: z.boolean(),
});

export type AccountingSettingsFormData = z.infer<typeof accountingSettingsSchema>;

export const monthsAr = [
  { value: '1', label: 'يناير' },
  { value: '2', label: 'فبراير' },
  { value: '3', label: 'مارس' },
  { value: '4', label: 'أبريل' },
  { value: '5', label: 'مايو' },
  { value: '6', label: 'يونيو' },
  { value: '7', label: 'يوليو' },
  { value: '8', label: 'أغسطس' },
  { value: '9', label: 'سبتمبر' },
  { value: '10', label: 'أكتوبر' },
  { value: '11', label: 'نوفمبر' },
  { value: '12', label: 'ديسمبر' },
];
