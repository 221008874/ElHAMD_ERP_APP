import { z } from 'zod';

const addressSchema = z.object({
  line1: z.string().min(1, '������ �����'),
  line2: z.string().optional(),
  city: z.string().min(1, '����� ������'),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().min(1, '���� ������'),
});

export const warehouseFormSchema = z.object({
  code: z.string().min(1, '����� �����'),
  name: z.string().min(1, '�韫� �����'),
  address: addressSchema,
  notes: z.string().optional(),
  // Tri-state negative-stock policy: inherit global, or override per warehouse.
  negativeStockPolicy: z.enum(['inherit', 'allow', 'forbid']).optional(),
});

export type WarehouseFormData = z.infer<typeof warehouseFormSchema>;
