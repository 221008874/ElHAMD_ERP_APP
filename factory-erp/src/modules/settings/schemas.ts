import { z } from 'zod';

export const profileSchema = z.object({
  displayName: z.string()
    .min(2, 'يجب أن يكون الاسم حرفين على الأقل')
    .max(100, 'يجب أن لا يتجاوز الاسم 100 حرف'),
  phone: z.string()
    .max(20, 'يجب أن لا يتجاوز الهاتف 20 حرف')
    .optional()
    .or(z.literal('')),
});

export type ProfileFormData = z.infer<typeof profileSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'كلمة المرور الحالية مطلوبة'),
  newPassword: z.string().min(8, 'يجب أن تكون كلمة المرور الجديدة 8 أحرف على الأقل'),
  confirmPassword: z.string().min(1, 'يرجى تأكيد كلمة المرور الجديدة'),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: 'كلمتا المرور غير متطابقتين',
  path: ['confirmPassword'],
});

export type ChangePasswordFormData = z.infer<typeof changePasswordSchema>;

const optionalString = z.string().trim().optional().or(z.literal(''));

const optionalNumber = (inner: z.ZodNumber) =>
  // An empty `<input type="number">` with valueAsNumber is NaN, and
  // `z.number().optional()` REJECTS NaN -- so a field that once had a value
  // could never be cleared. NaN is normalised to "not provided".
  z.union([z.number(), z.nan()])
    .optional()
    .transform((v) => (typeof v === 'number' && Number.isNaN(v) ? undefined : v))
    .pipe(inner.optional());

export const generalSettingsSchema = z.object({
  companyName: z.string().min(2, 'يجب إدخال اسم الشركة'),
  companyNameEn: optionalString,
  taxId: optionalString,
  defaultWarehouseId: optionalString,
  contactEmail: optionalString,
  contactPhone: optionalString,
  address: optionalString,
  allowNegativeStock: z.boolean().optional(),
  expiryAlertDays: optionalNumber(z.number({ message: 'الرجاء إدخال عدد أيام صحيح' }).min(0).max(365)),
  // Cycle-count frequency (days) per ABC class — consumed by the due-count engine.
  cycleCountDaysA: optionalNumber(z.number({ message: 'الرجاء إدخال عدد أيام صحيح' }).min(1, 'يوم واحد على الأقل').max(3650)),
  cycleCountDaysB: optionalNumber(z.number({ message: 'الرجاء إدخال عدد أيام صحيح' }).min(1, 'يوم واحد على الأقل').max(3650)),
  cycleCountDaysC: optionalNumber(z.number({ message: 'الرجاء إدخال عدد أيام صحيح' }).min(1, 'يوم واحد على الأقل').max(3650)),
  // Relative tolerance (%) between a routing's standard material cost and the
  // BOM's theoretical cost before production screens warn. 0 = warn on any gap.
  productionCostTolerancePct: optionalNumber(z.number({ message: 'الرجاء إدخال نسبة صحيحة' }).min(0, 'لا يمكن أن تكون سالبة').max(100, 'الحد الأقصى 100%')),
});

export type GeneralSettingsFormData = z.infer<typeof generalSettingsSchema>;
