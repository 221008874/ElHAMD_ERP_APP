import { z } from 'zod';

export const productFormSchema = z.object({
  code: z.string().min(1, 'الكود مطلوب'),
  name: z.string().min(1, 'الاسم مطلوب'),
  categoryId: z.string().min(1, 'الفئة مطلوبة'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  /**
   * Base (stock) unit. Optional: absent means "same as `unit`" for legacy rows.
   * Exposed because inventory draws and production completion resolve every
   * recipe unit against it (`UomService`); without a UI the conversion data
   * could only be set by a direct database write.
   */
  baseUnit: z.string().optional(),
  /** Alternate-unit → base-unit conversions (quantityInBase = qty × factor). */
  uomConversions: z.array(z.object({
    fromUnit: z.string().min(1, 'الوحدة مطلوبة'),
    factor: z.number({ message: 'أدخل معامل تحويل صحيح' }).positive('معامل التحويل يجب أن يكون أكبر من صفر'),
  })).optional(),
  supplierId: z.string().optional(),
  unitPrice: z.number({ message: 'سعر الوحدة مطلوب' }).min(0, 'سعر الوحدة يجب أن يكون أكبر من أو يساوي صفر'),
  costPrice: z.number({ message: 'تكلفة الوحدة مطلوبة' }).min(0, 'تكلفة الوحدة يجب أن تكون أكبر من أو يساوي صفر'),
  abcClass: z.enum(['A', 'B', 'C']).optional(),
  /**
   * What the item is in the material flow. Required: it is what keeps raw
   * materials out of the finished-product pickers (and vice versa). Legacy
   * documents without it stay selectable everywhere until re-saved.
   */
  itemType: z.enum(['raw_material', 'semi_finished', 'finished_product'], {
    message: 'نوع الصنف مطلوب (مادة خام / نصف مصنّع / منتج نهائي)',
  }),
  description: z.string().optional(),
  barcode: z.string().optional(),
  notes: z.string().optional(),
  packageSize: z.number({ message: 'الرجاء إدخال حجم صحيح' }).positive('حجم العبوة يجب أن يكون أكبر من صفر').optional(),
  packageUnit: z.string().optional(),
});

export type ProductFormData = z.infer<typeof productFormSchema>;