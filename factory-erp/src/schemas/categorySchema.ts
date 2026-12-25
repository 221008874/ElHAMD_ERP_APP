import { z } from 'zod';

export const categoryFormSchema = z.object({
  // `.trim()` before `.min()`: a name of spaces passed the old `.min(1)`.
  name: z.string().trim().min(1, 'الاسم مطلوب').max(120, 'الاسم طويل جداً'),
  description: z.string().max(1000, 'الوصف طويل جداً').optional(),
  /**
   * Optional parent for the category tree. Set on CREATE only: the parent is
   * immutable afterwards (the rules and the service both refuse a move), so the
   * edit form shows it read-only.
   */
  parentId: z.string().optional(),
});

export type CategoryFormData = z.infer<typeof categoryFormSchema>;
