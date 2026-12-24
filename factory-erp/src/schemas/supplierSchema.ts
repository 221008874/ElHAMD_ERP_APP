import { z } from 'zod';

const addressSchema = z.object({
  line1: z.string().trim().min(1, 'العنوان مطلوب'),
  line2: z.string().optional(),
  city: z.string().trim().min(1, 'المدينة مطلوبة'),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().trim().min(1, 'الدولة مطلوبة'),
});

const paymentTermsSchema = z.object({
  type: z.string().optional(),
  days: z.number({ message: 'عدد أيام السداد مطلوب' }).int().min(0, 'عدد الأيام لا يمكن أن يكون سالباً'),
  discountPercent: z.number({ message: 'أدخل نسبة خصم صحيحة' }).min(0).max(100, 'نسبة الخصم يجب أن تكون بين 0 و 100').optional(),
});

export const supplierFormSchema = z.object({
  code: z.string().trim().min(1, 'الكود مطلوب'),
  name: z.string().trim().min(1, 'الاسم مطلوب'),
  contactPerson: z.string().trim().min(1, 'جهة الاتصال مطلوبة'),
  email: z.string().email('بريد إلكتروني غير صالح').optional().or(z.literal('')),
  phone: z.string().trim().min(1, 'الهاتف مطلوب'),
  address: addressSchema,
  taxId: z.string().optional(),
  paymentTerms: paymentTermsSchema.optional(),
  notes: z.string().optional(),
});

export type SupplierFormData = z.infer<typeof supplierFormSchema>;
