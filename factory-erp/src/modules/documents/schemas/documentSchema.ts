import { z } from 'zod';

export const documentFormSchema = z.object({
  module: z.string().min(1, 'Module is required'),
  referenceType: z.string().min(1, 'Reference type is required'),
  referenceId: z.string().min(1, 'Reference ID is required'),
  notes: z.string().optional(),
});

export type DocumentFormData = z.infer<typeof documentFormSchema>;