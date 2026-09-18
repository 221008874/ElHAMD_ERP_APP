import { z } from 'zod';

export const productFormSchema = z.object({
  code: z.string().min(1, 'الكود مطلوب'),
  name: z.string().min(1, 'الاسم مطلوب'),
  categoryId: z.string().min(1, 'الفئة مطلوبة'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  unitPrice: z.number({ message: 'سعر الوحدة مطلوب' }).min(0, 'سعر الوحدة يجب أن يكون أكبر من أو يساوي صفر'),
  costPrice: z.number({ message: 'تكلفة الوحدة مطلوبة' }).min(0, 'تكلفة الوحدة يجب أن تكون أكبر من أو يساوي صفر'),
  abcClass: z.enum(['A', 'B', 'C']).optional(),
  description: z.string().optional(),
  barcode: z.string().optional(),
  notes: z.string().optional(),
  packageSize: z.number({ message: 'الرجاء إدخال حجم صحيح' }).positive('حجم العبوة يجب أن يكون أكبر من صفر').optional(),
  packageUnit: z.string().optional(),
});

export type ProductFormData = z.infer<typeof productFormSchema>;