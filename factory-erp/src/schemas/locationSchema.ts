import { z } from 'zod';

export const locationFormSchema = z.object({
  warehouseId: z.string().min(1, 'Warehouse is required'),
  code: z.string().min(1, 'Code is required'),
  name: z.string().min(1, 'Name is required'),
  notes: z.string().optional(),
});

export type LocationFormData = z.infer<typeof locationFormSchema>;
