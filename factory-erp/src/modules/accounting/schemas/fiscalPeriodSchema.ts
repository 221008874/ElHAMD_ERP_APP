import { z } from 'zod';

/**
 * The fiscal-period create form.
 *
 * The page validated each field with a `required` option and then checked the
 * date ordering by hand in the submit handler, which raised a TOAST after the
 * dialog had already accepted the input. A schema puts every message next to
 * the field it belongs to (the shared `TextField` renders `error`), and keeps
 * the cross-field rule (end after start) with the fields it relates to.
 *
 * The date values are `<input type="date">` strings (`yyyy-mm-dd`); the page
 * converts them to `Date` at the service boundary.
 */
export const fiscalPeriodFormSchema = z
  .object({
    name: z.string().trim().min(1, 'اسم الفترة مطلوب'),
    startDate: z.string().min(1, 'تاريخ البداية مطلوب'),
    endDate: z.string().min(1, 'تاريخ النهاية مطلوب'),
    granularity: z.enum(['monthly', 'quarterly', 'yearly']),
  })
  .refine(
    (data) => !data.startDate || !data.endDate || new Date(data.endDate).getTime() >= new Date(data.startDate).getTime(),
    { message: 'تاريخ النهاية يجب أن يكون بعد تاريخ البداية', path: ['endDate'] },
  );

export type FiscalPeriodFormData = z.infer<typeof fiscalPeriodFormSchema>;
