import { z } from 'zod';

const receivedLineItemSchema = z.object({
  productId: z.string().min(1, 'Product is required'),
  productCode: z.string().min(1, 'Product code is required'),
  productName: z.string().min(1, 'Product name is required'),
  quantity: z.number().positive('Quantity must be positive'),
  unit: z.string().min(1, 'Unit is required'),
  unitPrice: z.number().min(0, 'Unit price must be >= 0'),
  totalPrice: z.number().min(0, 'Total price must be >= 0'),
  notes: z.string().optional(),
});

export const goodsReceiptFormSchema = z.object({
  purchaseOrderId: z.string().min(1, 'Purchase order is required'),
  warehouseId: z.string().min(1, 'Warehouse is required'),
  notes: z.string().optional(),
  items: z.array(receivedLineItemSchema).min(1, 'At least one item is required'),
});

export type GoodsReceiptFormData = z.infer<typeof goodsReceiptFormSchema>;
