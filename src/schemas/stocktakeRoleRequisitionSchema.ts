import { z } from 'zod';
import { parseVerificationPayload } from '../lib/document/verificationLink';

export const stocktakeCreateSchema = z.object({
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  notes: z.string().optional(),
});

export type StocktakeCreateData = z.infer<typeof stocktakeCreateSchema>;

export const roleFormSchema = z.object({
  name: z.string().min(1, 'اسم الدور مطلوب'),
  description: z.string().optional(),
  permissions: z.array(z.string()).min(1, 'يجب اختيار صلاحية واحدة على الأقل'),
});

export type RoleFormData = z.infer<typeof roleFormSchema>;

export const requisitionFormSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  quantity: z.number().positive('الكمية يجب أن تكون أكبر من صفر'),
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  notes: z.string().optional(),
});

export type RequisitionFormData = z.infer<typeof requisitionFormSchema>;

export const verifyDocumentSchema = z.object({
  value: z.string()
    .min(1, 'أدخل بصمة أو رابط التحقق')
    .refine(
      (val) => parseVerificationPayload(val) !== null,
      'البصمة أو الرمز غير صالح — الصق النص كاملًا.',
    ),
});

export type VerifyDocumentData = z.infer<typeof verifyDocumentSchema>;
