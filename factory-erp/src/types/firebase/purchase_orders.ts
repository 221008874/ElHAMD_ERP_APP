import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, LineItem, PurchaseOrderStatus } from './common';
import type { BusinessDocumentAudit } from './business_document';

export interface PurchaseOrder extends Timestamps, BusinessDocumentAudit {
  id: string;
  poNumber: string;
  supplierId: string;
  requisitionId?: string;
  status: PurchaseOrderStatus;
  items: LineItem[];
  subtotal: number;
  tax: number;
  total: number;
  orderedBy: string;
  approvedBy?: string;
  approvedAt?: Timestamp;
  sentBy?: string;
  sentAt?: Timestamp;
  expectedDelivery?: Timestamp;
  notes?: string;
  costCenterId?: string;
  /** Optional receiving warehouse (display + defaulting hint for receipts). Old POs without it keep working. */
  warehouseId?: string;
  /** Blanket order this PO was released from, if any. */
  blanketOrderId?: string;
  /** RFQ this PO was awarded from, if any. Awarded prices are frozen on the PO. */
  rfqId?: string;
  /** Allowed over-receipt percent (0 = exact). Cumulative received may reach ordered * (1 + pct/100). */
  overReceiptTolerancePct?: number;
  receivedByProduct?: Record<string, number>;
  /** True when the PO was closed with remaining backorder quantities (short-close). */
  shortClosed?: boolean;
  shortCloseReason?: string;
  shortClosedAt?: Timestamp;
  shortClosedBy?: string;
}

export interface PurchaseOrderCreate {
  supplierId: string;
  requisitionId?: string;
  blanketOrderId?: string;
  items: LineItem[];
  subtotal?: number;
  tax?: number;
  total?: number;
  expectedDelivery?: Date;
  notes?: string;
  costCenterId?: string;
  /** Optional receiving warehouse (display + defaulting hint for receipts). Old POs without it keep working. */
  warehouseId?: string;
  overReceiptTolerancePct?: number;
}

/** Per-product backorder snapshot: ordered vs received vs remaining. */
export interface BackorderLine {  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  orderedQty: number;
  receivedQty: number;
  remainingQty: number;
}

export interface PurchaseOrderUpdate {
  status?: PurchaseOrderStatus;
  items?: LineItem[];
  subtotal?: number;
  tax?: number;
  total?: number;
  approvedBy?: string;
  approvedAt?: Timestamp;
  sentAt?: Timestamp;
  expectedDelivery?: Timestamp;
  notes?: string;
  costCenterId?: string;
  /** Optional receiving warehouse (display + defaulting hint for receipts). Old POs without it keep working. */
  warehouseId?: string;
  overReceiptTolerancePct?: number;
  shortClosed?: boolean;
  shortCloseReason?: string;
  shortClosedAt?: Timestamp;
  shortClosedBy?: string;
}

/**
 * Display names for the PO table "warehouse" column.
 * Prefers the PO's own optional `warehouseId` (resolved via `lookupWarehouse`
 * to a human-readable name); falls back to warehouse names derived from linked
 * goods receipts (old POs without `warehouseId`). Returns [] when nothing is
 * known — the table renders '—'. Never returns raw ids.
 */
export function getPurchaseOrderWarehouseNames(
  po: Pick<PurchaseOrder, 'warehouseId'>,
  lookupWarehouse: (id: string) => string | undefined,
  receiptWarehouseNames: string[] = [],
): string[] {
  if (po.warehouseId) {
    const name = lookupWarehouse(po.warehouseId);
    if (name) return [name];
  }
  return [...receiptWarehouseNames];
}
