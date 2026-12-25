import { z } from 'zod';

const addressSchema = z.object({
  line1: z.string().trim().min(1, 'العنوان مطلوب'),
  line2: z.string().optional(),
  city: z.string().trim().min(1, 'المدينة مطلوبة'),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().trim().min(1, 'الدولة مطلوبة'),
});

export const customerFormSchema = z.object({
  code: z.string().trim().min(1, 'الكود مطلوب'),
  name: z.string().trim().min(1, 'الاسم مطلوب'),
  contactPerson: z.string().trim().min(1, 'جهة الاتصال مطلوبة'),
  email: z.string().email('بريد إلكتروني غير صالح').optional().or(z.literal('')),
  phone: z.string().trim().min(1, 'الهاتف مطلوب'),
  mobile: z.string().optional(),
  address: addressSchema,
  taxId: z.string().optional(),
  creditLimit: z.number({ message: 'الرجاء إدخال حد ائتماني صحيح' }).min(0).optional(),
  paymentTerms: z.string().optional(),
  notes: z.string().optional(),
});

export type CustomerFormData = z.infer<typeof customerFormSchema>;
