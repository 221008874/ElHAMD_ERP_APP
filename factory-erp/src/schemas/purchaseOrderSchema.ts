import { z } from 'zod';

const lineItemSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  productCode: z.string().min(1, 'كود المنتج مطلوب'),
  productName: z.string().min(1, 'اسم المنتج مطلوب'),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).positive('يجب أن تكون الكمية أكبر من صفر'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  unitPrice: z.number({ message: 'الرجاء إدخال سعر وحدة صحيح' }).min(0, 'يجب أن تكون سعر الوحدة أكبر من أو يساوي صفر'),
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
});

export type PurchaseOrderFormData = z.infer<typeof purchaseOrderFormSchema>;
