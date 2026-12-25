import { z } from 'zod';

export const loginFormSchema = z.object({
  email: z.string().email('بريد إلكتروني غير صالح'),
  password: z.string().min(1, 'كلمة المرور مطلوبة'),
});

export type LoginFormData = z.infer<typeof loginFormSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().email('بريد إلكتروني غير صالح'),
});

export type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;
