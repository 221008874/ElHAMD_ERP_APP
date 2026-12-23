import { z } from 'zod';

const addressSchema = z.object({
  line1: z.string().min(1, 'العنوان التفصيلي مطلوب'),
  line2: z.string().optional(),
  city: z.string().min(1, 'المدينة مطلوبة'),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().min(1, 'الدولة مطلوبة'),
});

export const warehouseFormSchema = z.object({
  code: z.string().min(1, 'كود المستودع مطلوب'),
  name: z.string().min(1, 'اسم المستودع مطلوب'),
  address: addressSchema,
  notes: z.string().optional(),
  // What the warehouse stores. Keeps raw materials and finished goods apart
  // in the stock screens and in the pickers that name a warehouse.
  warehouseType: z.enum(['raw_materials', 'finished_goods', 'mixed']).optional(),
  // Tri-state negative-stock policy: inherit global, or override per warehouse.
  negativeStockPolicy: z.enum(['inherit', 'allow', 'forbid']).optional(),
});

export type WarehouseFormData = z.infer<typeof warehouseFormSchema>;
