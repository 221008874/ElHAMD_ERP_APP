import { z } from 'zod';

/**
 * The same limits `api/users/create.ts` enforces, expressed before the request
 * so a bad value is a field error instead of a server round-trip.
 *
 * They were not mirrored before: a 200-character name or a free-text phone
 * passed the form and came back as a generic English server error. The phone
 * regex and the 32-character cap are copied verbatim from the API
 * (`PHONE_REGEX` / `MAX_PHONE_LENGTH`), and the name cap from
 * `MAX_DISPLAY_NAME_LENGTH`.
 *
 * Validation runs on the TRIMMED value because the API trims before checking,
 * but the schema deliberately does not transform: react-hook-form's
 * `getValues()` returns raw input, so the submit handler trims what it sends.
 */
export const userFormSchema = z.object({
  email: z.string().email('بريد إلكتروني غير صالح'),
  password: z.string().min(8, 'يجب أن تكون كلمة المرور 8 أحرف على الأقل').optional().or(z.literal('')),
  displayName: z.string()
    .max(120, 'يجب ألا يتجاوز الاسم 120 حرفاً')
    .refine((value) => value.trim().length > 0, 'الاسم مطلوب'),
  roleId: z.string().min(1, 'الدور مطلوب'),
  phone: z.string()
    .refine((value) => value.trim().length <= 32, 'رقم الهاتف يجب ألا يتجاوز 32 حرفاً')
    .refine(
      (value) => value.trim() === '' || /^\+?[\d\s()-]{6,32}$/.test(value.trim()),
      'رقم هاتف غير صالح',
    )
    .optional(),
});

export type UserFormData = z.infer<typeof userFormSchema>;
