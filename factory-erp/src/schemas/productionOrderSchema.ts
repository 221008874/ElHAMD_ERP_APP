import { z } from 'zod';

export const productionOrderFormSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  bomId: z.string().min(1, 'قائمة المواد مطلوبة'),
  /** تشغيلة the order draws from. Optional: standalone orders stay legal. */
  lotId: z.string().optional(),
  costCenterId: z.string().optional(),
  warehouseId: z.string().optional(),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).positive('يجب أن تكون الكمية أكبر من صفر'),
  startDate: z.string().optional(),
  assignedTo: z.string().optional(),
  notes: z.string().optional(),
});

export type ProductionOrderFormData = z.infer<typeof productionOrderFormSchema>;
