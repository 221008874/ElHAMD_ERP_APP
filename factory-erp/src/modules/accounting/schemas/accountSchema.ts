import { z } from 'zod';

export const accountFormSchema = z.object({
  code: z.string().trim().min(1, 'رقم الحساب مطلوب'),
  name: z.string().trim().min(1, 'اسم الحساب مطلوب'),
  parentId: z.string().optional(),
  accountType: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
  isGroup: z.boolean(),
  allowPosting: z.boolean(),
  description: z.string().trim().optional(),
});

export type AccountFormData = z.infer<typeof accountFormSchema>;

export const accountTypeOptions: Array<{ value: AccountFormData['accountType']; label: string }> = [
  { value: 'asset', label: 'الأصول' },
  { value: 'liability', label: 'الخصوم' },
  { value: 'equity', label: 'حقوق الملكية' },
  { value: 'revenue', label: 'الإيرادات' },
  { value: 'expense', label: 'المصروفات' },
];

export const accountTypeLabels: Record<AccountFormData['accountType'], string> = {
  asset: 'الأصول',
  liability: 'الخصوم',
  equity: 'حقوق الملكية',
  revenue: 'الإيرادات',
  expense: 'المصروفات',
};
