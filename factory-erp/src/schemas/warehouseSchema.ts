import { z } from 'zod';

const addressSchema = z.object({
  line1: z.string().min(1, 'العنوان مطلوب'),
  line2: z.string().optional(),
  city: z.string().min(1, 'المدينة مطلوبة'),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().min(1, 'الدولة مطلوبة'),
});

export const warehouseFormSchema = z.object({
  code: z.string().min(1, 'الكود مطلوب'),
  name: z.string().min(1, 'الاسم مطلوب'),
  address: addressSchema,
  notes: z.string().optional(),
});

export type WarehouseFormData = z.infer<typeof warehouseFormSchema>;
