import { z } from 'zod';

export const categoryFormSchema = z.object({
  name: z.string().min(1, 'الاسم مطلوب'),
  description: z.string().optional(),
});

export type CategoryFormData = z.infer<typeof categoryFormSchema>;
