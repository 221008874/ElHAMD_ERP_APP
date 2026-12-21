import { z } from 'zod';

export const userFormSchema = z.object({
  email: z.string().email('بريد إلكتروني غير صالح'),
  password: z.string().min(8, 'يجب أن تكون كلمة المرور 8 أحرف على الأقل').optional().or(z.literal('')),
  displayName: z.string().min(1, 'الاسم مطلوب'),
  roleId: z.string().min(1, 'الدور مطلوب'),
  phone: z.string().optional(),
});

export type UserFormData = z.infer<typeof userFormSchema>;
