import { z } from 'zod';

export const productFormSchema = z.object({
  code: z.string().min(1, 'Code is required'),
  name: z.string().min(1, 'Name is required'),
  categoryId: z.string().min(1, 'Category is required'),
  unit: z.string().min(1, 'Unit is required'),
  description: z.string().optional(),
  barcode: z.string().optional(),
  notes: z.string().optional(),
});

export type ProductFormData = z.infer<typeof productFormSchema>;
