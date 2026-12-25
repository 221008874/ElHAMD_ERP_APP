import { z } from 'zod';

const lineItemSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  productCode: z.string().min(1, 'كود المنتج مطلوب'),
  productName: z.string().min(1, 'اسم المنتج مطلوب'),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).positive('يجب أن تكون الكمية أكبر من صفر'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  // Optional in the INPUT type, refined to "present" on the object below — see
  // `purchaseOrderSchema` for why a seeded 0 is worse than a blank.
  unitPrice: z.number({ message: 'الرجاء إدخال سعر وحدة صحيح' })
    .min(0, 'يجب أن تكون سعر الوحدة أكبر من أو يساوي صفر')
    .optional(),
  totalPrice: z.number({ message: 'الرجاء إدخال سعر إجمالي صحيح' }).min(0, 'يجب أن يكون السعر الإجمالي أكبر من أو يساوي صفر'),
  notes: z.string().optional(),
});

export const requisitionFormSchema = z.object({
  department: z.string().min(1, 'القسم مطلوب'),
  notes: z.string().optional(),
  items: z.array(lineItemSchema).min(1, 'يجب إضافة عنصر واحد على الأقل'),
})
  .refine(
    (data) => data.items.every((item) => typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice)),
    {
      message: 'سعر الوحدة مطلوب لكل بند قبل الحفظ',
      path: ['items'],
    },
  );

export type RequisitionFormData = z.infer<typeof requisitionFormSchema>;
