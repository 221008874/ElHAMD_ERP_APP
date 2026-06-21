import { z } from 'zod';

const bomItemSchema = z.object({
  productId: z.string().min(1, 'Product is required'),
  productCode: z.string().min(1, 'Product code is required'),
  productName: z.string().min(1, 'Product name is required'),
  quantity: z.number().positive('Quantity must be positive'),
  unit: z.string().min(1, 'Unit is required'),
  unitCost: z.number().min(0, 'Unit cost must be >= 0'),
  wastePercentage: z.number().min(0).max(100).optional(),
});

export const bomFormSchema = z.object({
  productId: z.string().min(1, 'Product is required'),
  name: z.string().min(1, 'BOM name is required'),
  version: z.string().min(1, 'Version is required'),
  notes: z.string().optional(),
  items: z.array(bomItemSchema).min(1, 'At least one BOM item is required'),
});

export type BomFormData = z.infer<typeof bomFormSchema>;
