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
