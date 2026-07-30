import { z } from 'zod';

export const locationFormSchema = z.object({
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  code: z.string().min(1, 'الكود مطلوب'),
  name: z.string().min(1, 'الاسم مطلوب'),
  notes: z.string().optional(),
});

export type LocationFormData = z.infer<typeof locationFormSchema>;
