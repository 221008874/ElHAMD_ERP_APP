import { z } from 'zod';

export const productionOrderFormSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  bomId: z.string().min(1, 'قائمة المواد مطلوبة'),
  /** تشغيلة the order draws from. Optional: standalone orders stay legal. */
  lotId: z.string().optional(),
  costCenterId: z.string().optional(),
  /**
   * The PRODUCTION warehouse — components are drawn from it, finished goods are
   * received into it, and `startProduction` holds the order's whole material
   * recipe there.
   *
   * Required rather than optional because an order without one cannot be
   * started: `startProduction` refuses it, since there is no level to hold
   * material against. Making it optional in the form only deferred the refusal to
   * the shop floor, where the shortage would otherwise surface at completion —
   * after the batch had run.
   */
  warehouseId: z.string().min(1, 'مستودع الإنتاج مطلوب — منه تُصرف المواد وتُستلم المنتجات'),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).positive('يجب أن تكون الكمية أكبر من صفر'),
  startDate: z.string().optional(),
  assignedTo: z.string().optional(),
  /** Display name of the selected user, denormalized next to the id. */
  assignedToName: z.string().optional(),
  notes: z.string().optional(),
});

export type ProductionOrderFormData = z.infer<typeof productionOrderFormSchema>;
