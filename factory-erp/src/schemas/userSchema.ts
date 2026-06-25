import { z } from 'zod';

export const userFormSchema = z.object({
  email: z.string().email('Invalid email'),
  password: z.string().min(8, 'Password must be at least 8 characters').optional().or(z.literal('')),
  displayName: z.string().min(1, 'Name is required'),
  roleId: z.string().min(1, 'Role is required'),
  phone: z.string().optional(),
});

export type UserFormData = z.infer<typeof userFormSchema>;
