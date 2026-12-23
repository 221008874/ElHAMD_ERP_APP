import { z } from 'zod';

export const categoryFormSchema = z.object({
  name: z.string().min(1, 'الاسم مطلوب'),
  description: z.string().optional(),
  /**
   * Optional parent for the category tree. Set on CREATE only: the parent is
   * immutable afterwards (the rules and the service both refuse a move), so the
   * edit form shows it read-only.
   */
  parentId: z.string().optional(),
});

export type CategoryFormData = z.infer<typeof categoryFormSchema>;
