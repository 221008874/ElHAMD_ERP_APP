import { z } from 'zod';

export const profileSchema = z.object({
  displayName: z.string()
    .min(2, 'يجب أن يكون الاسم حرفين على الأقل')
    .max(100, 'يجب أن لا يتجاوز الاسم 100 حرف'),
  phone: z.string()
    .max(20, 'يجب أن لا يتجاوز الهاتف 20 حرف')
    .optional()
    .or(z.literal('')),
});

export type ProfileFormData = z.infer<typeof profileSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'كلمة المرور الحالية مطلوبة'),
  newPassword: z.string().min(8, 'يجب أن تكون كلمة المرور الجديدة 8 أحرف على الأقل'),
  confirmPassword: z.string().min(1, 'يرجى تأكيد كلمة المرور الجديدة'),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: 'كلمتا المرور غير متطابقتين',
  path: ['confirmPassword'],
});

export type ChangePasswordFormData = z.infer<typeof changePasswordSchema>;
