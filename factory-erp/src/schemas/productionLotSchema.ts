import { z } from 'zod';

/**
 * تشغيلة (production lot) form schema. The issued weights are OPTIONAL at
 * creation: the normal flow derives them from member orders and records them
 * at start; entering them early is for a load planned straight off the mix
 * sheet.
 */
const lotComponentLineSchema = z.object({
  productId: z.string().min(1),
  productName: z.string().optional(),
  unit: z.string().optional(),
  quantity: z.number().min(0),
});

export const productionLotFormSchema = z.object({
  name: z.string().min(1, 'اسم التشغيلة مطلوب'),
  notes: z.string().optional(),
  issuedQuantities: z.array(lotComponentLineSchema).optional(),
});

export type ProductionLotFormData = z.infer<typeof productionLotFormSchema>;
