import { z } from 'zod';

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'أدخل تاريخاً صحيحاً')
  .transform((s) => new Date(`${s}T00:00:00`));

export const supplierInvoiceLineSchema = z.object({
  id: z.string().optional(),
  productId: z.string().min(1, 'المنتج مطلوب'),
  productCode: z.string().optional(),
  productName: z.string().optional(),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).min(0.001, 'الكمية يجب أن تكون أكبر من صفر'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  unitPrice: z.number({ message: 'الرجاء إدخال سعر وحدة صحيح' }).min(0, 'سعر الوحدة يجب أن يكون صفراً أو أكثر'),
  taxAmount: z.number({ message: 'الرجاء إدخال مبلغ ضريبة صحيح' }).min(0).optional(),
  taxRate: z.number({ message: 'الرجاء إدخال نسبة ضريبة صحيحة' }).min(0).max(100).optional(),
  purchaseOrderId: z.string().optional(),
  goodsReceiptId: z.string().optional(),
  description: z.string().optional(),
});

export const supplierInvoiceFormSchema = z.object({
  supplierId: z.string().min(1, 'المورد مطلوب'),
  supplierInvoiceNumber: z.string().min(1, 'رقم فاتورة المورد مطلوب'),
  invoiceDate: dateString,
  dueDate: dateString,
  currency: z.string().min(3, 'العملة مطلوبة').max(5).optional(),
  exchangeRate: z.number({ message: 'الرجاء إدخال سعر صرف صحيح' }).min(0.0001).optional(),
  paymentTerms: z.string().optional(),
  purchaseOrderId: z.string().optional(),
  goodsReceiptIds: z.array(z.string()).optional(),
  costCenterId: z.string().optional(),
  lines: z.array(supplierInvoiceLineSchema).min(1, 'يجب إضافة بند واحد على الأقل'),
  notes: z.string().optional(),
});

export type SupplierInvoiceFormData = z.infer<typeof supplierInvoiceFormSchema>;
export type SupplierInvoiceFormInput = z.input<typeof supplierInvoiceFormSchema>;
export type SupplierInvoiceLineFormData = z.infer<typeof supplierInvoiceLineSchema>;