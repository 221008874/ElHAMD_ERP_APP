import { z } from 'zod';

export const productionOrderFormSchema = z.object({
  productId: z.string().min(1, 'Product is required'),
  bomId: z.string().min(1, 'BOM is required'),
  quantity: z.number().positive('Quantity must be positive'),
  startDate: z.string().optional(),
  assignedTo: z.string().optional(),
  notes: z.string().optional(),
});

export type ProductionOrderFormData = z.infer<typeof productionOrderFormSchema>;
