import { z } from 'zod';

const addressSchema = z.object({
  line1: z.string().trim().min(1, 'العنوان التفصيلي مطلوب').max(200, 'العنوان طويل جداً'),
  line2: z.string().max(200, 'العنوان طويل جداً').optional(),
  city: z.string().trim().min(1, 'المدينة مطلوبة'),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().trim().min(1, 'الدولة مطلوبة'),
});

export const warehouseFormSchema = z.object({
  code: z.string().trim().min(1, 'كود المستودع مطلوب'),
  name: z.string().trim().min(1, 'اسم المستودع مطلوب').max(120, 'الاسم طويل جداً'),
  address: addressSchema,
  notes: z.string().max(2000, 'الملاحظات طويلة جداً').optional(),
  // What the warehouse stores. Keeps raw materials and finished goods apart
  // in the stock screens and in the pickers that name a warehouse.
  warehouseType: z.enum(['raw_materials', 'finished_goods', 'mixed']).optional(),
  // Tri-state negative-stock policy: inherit global, or override per warehouse.
  negativeStockPolicy: z.enum(['inherit', 'allow', 'forbid']).optional(),
});

export type WarehouseFormData = z.infer<typeof warehouseFormSchema>;
