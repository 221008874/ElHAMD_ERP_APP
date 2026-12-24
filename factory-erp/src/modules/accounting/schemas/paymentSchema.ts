import { z } from 'zod';

export const paymentAllocationSchema = z.object({
  invoiceId: z.string().optional(),
  invoiceNumber: z.string().optional(),
  counterpartyId: z.string().optional(),
  counterpartyName: z.string().optional(),
  amountAllocated: z.number({ message: 'الرجاء إدخال مبلغ تخصيص صحيح' }).min(0.01, 'المبلغ المخصص يجب أن يكون أكبر من صفر'),
}).superRefine((allocation, ctx) => {
  // An allocation row with money but no invoice would be rejected (or worse,
  // silently mis-applied) by the payment service - catch it in the form.
  if (allocation.amountAllocated > 0 && !allocation.invoiceId) {
    ctx.addIssue({ code: 'custom', path: ['invoiceId'], message: 'اختر الفاتورة المخصص لها المبلغ' });
  }
});

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'أدخل تاريخاً صحيحاً')
  .transform((s) => new Date(`${s}T00:00:00`));

export const paymentFormSchema = z.object({
  direction: z.enum(['payable', 'receivable']),
  counterpartyId: z.string().min(1, 'الطرف المقابل مطلوب'),
  paymentDate: dateString,
  valueDate: dateString.optional(),
  method: z.enum(['cash', 'bank_transfer', 'check', 'credit_card', 'online', 'other']),
  accountId: z.string().min(1, 'الحساب مطلوب'),
  currency: z.string().min(3, 'العملة مطلوبة').max(5),
  exchangeRate: z.number({ message: 'الرجاء إدخال سعر صرف صحيح' }).min(0.0001).optional(),
  amount: z.number({ message: 'الرجاء إدخال مبلغ صحيح' }).min(0.01, 'المبلغ يجب أن يكون أكبر من صفر'),
  reference: z.string().optional(),
  description: z.string().optional(),
  allocations: z.array(paymentAllocationSchema).optional(),
});

export type PaymentFormData = z.infer<typeof paymentFormSchema>;
export type PaymentFormInput = z.input<typeof paymentFormSchema>;