import { z } from 'zod';

const lineItemSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  productCode: z.string().min(1, 'كود المنتج مطلوب'),
  productName: z.string().min(1, 'اسم المنتج مطلوب'),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).positive('يجب أن تكون الكمية أكبر من صفر'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  // Optional in the INPUT type so a fresh line can stay genuinely blank, and
  // refined to "present" at the object boundary below.
  //
  // It was a required `z.number()` with `.min(0)`, which forced the form to
  // pre-seed 0 — and 0 passes `.min(0)`, so a line nobody priced produced a
  // valid ZERO-priced purchase order. That order could be approved, sent,
  // received and posted, booking `Dr Inventory 0 / Cr Accounts Payable 0`
  // while still raising the stock quantity. The invariant ("no line without a
  // price") is unchanged; what changed is that the form can represent "not
  // entered yet" instead of pre-seeding a misleading 0.
  unitPrice: z.number({ message: 'الرجاء إدخال سعر وحدة صحيح' })
    .min(0, 'يجب أن تكون سعر الوحدة أكبر من أو يساوي صفر')
    .optional(),
  totalPrice: z.number({ message: 'الرجاء إدخال سعر إجمالي صحيح' }).min(0, 'يجب أن يكون السعر الإجمالي أكبر من أو يساوي صفر'),
  notes: z.string().optional(),
});

export const purchaseOrderFormSchema = z.object({
  supplierId: z.string().min(1, 'المورد مطلوب'),
  costCenterId: z.string().optional(),
  requisitionId: z.string().optional(),
  warehouseId: z.string().optional(),
  expectedDelivery: z.string().optional(),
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

export type PurchaseOrderFormData = z.infer<typeof purchaseOrderFormSchema>;
