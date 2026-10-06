import { z } from 'zod';

const receivedLineItemSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  productCode: z.string().min(1, 'كود المنتج مطلوب'),
  productName: z.string().min(1, 'اسم المنتج مطلوب'),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).positive('يجب أن تكون الكمية أكبر من صفر'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  // Optional in the INPUT type, refined to "present" on the object below — see
  // `purchaseOrderSchema` for why. On a receipt this mattered more: the service
  // re-derives `unitCost` from this price and posts it as `Dr Inventory`, so a
  // receipt line nobody priced raised the stock quantity at a value of zero and
  // matched the purchase order's own zero, so the price-mismatch guard passed.
  unitPrice: z.number({ message: 'الرجاء إدخال سعر وحدة صحيح' })
    .min(0, 'يجب أن تكون سعر الوحدة أكبر من أو يساوي صفر')
    .optional(),
  totalPrice: z.number({ message: 'الرجاء إدخال سعر إجمالي صحيح' }).min(0, 'يجب أن يكون السعر الإجمالي أكبر من أو يساوي صفر'),
  notes: z.string().optional(),
  // Traceability (G01/G02): strings at the form boundary (the date input
  // yields YYYY-MM-DD). The page converts expiryDate to Date before calling
  // the service — same pattern as PurchaseOrdersPage expectedDelivery.
  lotNumber: z.string().optional(),
  serialNumber: z.string().optional(),
  expiryDate: z.string().optional(),
});

export const goodsReceiptFormSchema = z.object({
  purchaseOrderId: z.string().min(1, 'أمر الشراء مطلوب'),
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  costCenterId: z.string().optional(),
  notes: z.string().optional(),
  items: z.array(receivedLineItemSchema).min(1, 'يجب إضافة عنصر واحد على الأقل'),
})
  .refine(
    (data) => data.items.every((item) => typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice)),
    {
      message: 'سعر الوحدة مطلوب لكل بند قبل الحفظ',
      path: ['items'],
    },
  );

export type GoodsReceiptFormData = z.infer<typeof goodsReceiptFormSchema>;
