import { z } from 'zod';

const bomItemSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  // productCode/productName are not editable in BomForm; they are resolved from
  // the product catalog at submit time (see BomsPage.handleCreate).
  productCode: z.string().optional(),
  productName: z.string().optional(),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).positive('يجب أن تكون الكمية أكبر من صفر'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  unitCost: z.number({ message: 'الرجاء إدخال تكلفة وحدة صحيحة' }).min(0, 'يجب أن تكون تكلفة الوحدة أكبر من أو يساوي صفر'),
  wastePercentage: z.number({ message: 'الرجاء إدخال نسبة هدر صحيحة' }).min(0).max(100).optional(),
});

export const bomFormSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  name: z.string().min(1, 'اسم القائمة مطلوب'),
  version: z.string().min(1, 'الإصدار مطلوب'),
  notes: z.string().optional(),
  items: z.array(bomItemSchema).min(1, 'يجب إضافة عنصر واحد على الأقل في قائمة المواد'),
});

export type BomFormData = z.infer<typeof bomFormSchema>;
