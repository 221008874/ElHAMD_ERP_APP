import { z } from 'zod';

const bomItemSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  productCode: z.string().optional(),
  productName: z.string().optional(),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).positive('يجب أن تكون الكمية أكبر من صفر'),
  unit: z.string().min(1, 'الوحدة مطلوبة'),
  // Optional in the INPUT type so the form can leave a fresh line genuinely
  // blank, and refined to "present" at the boundary. It was a required
  // `z.number()`, which forced the form to pre-seed 0 — and 0 passes `.min(0)`,
  // so a line nobody priced produced a valid ZERO-cost BOM that then aborted
  // production completion (or booked material at zero). The refinement keeps
  // the invariant ("no line is saved without a cost") while letting the UI
  // distinguish "not entered yet" from "entered as zero".
  unitCost: z.number({ message: 'الرجاء إدخال تكلفة وحدة صحيحة' })
    .min(0, 'يجب أن تكون تكلفة الوحدة أكبر من أو يساوي صفر')
    .optional(),
  wastePercentage: z.number({ message: 'الرجاء إدخال نسبة هدر صحيحة' }).min(0).max(100).optional(),
});

export const bomFormSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  name: z.string().min(1, 'اسم القائمة مطلوب'),
  version: z.string().min(1, 'الإصدار مطلوب'),
  notes: z.string().optional(),
  plantId: z.string().optional(),
  effectiveFrom: z.string().optional(),
  effectiveTo: z.string().optional(),
  items: z.array(bomItemSchema).min(1, 'يجب إضافة عنصر واحد على الأقل في قائمة المواد'),
}).refine((data) => {
  if (data.effectiveFrom && data.effectiveTo) {
    return new Date(data.effectiveTo) > new Date(data.effectiveFrom);
  }
  return true;
}, { message: 'تاريخ الانتهاء يجب أن يكون بعد تاريخ البداية', path: ['effectiveTo'] })
  .refine(
    (data) => data.items.every((item) => typeof item.unitCost === 'number' && Number.isFinite(item.unitCost)),
    {
      message: 'تكلفة الوحدة مطلوبة لكل بند قبل الحفظ',
      path: ['items'],
    },
  );

export type BomFormData = z.infer<typeof bomFormSchema>;
