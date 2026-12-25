import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { ProductionLot } from '../types/firebase/production_lots';
import type { ProductionOrder } from '../types/firebase/production_orders';

/** Shape of a stock_movements document (subset used for tracing). */
interface StockMovement {
  id: string;
  productId: string;
  productName?: string;
  unit?: string;
  quantity: number;
  movementType: 'in' | 'out' | 'adjustment' | 'transfer_in' | 'transfer_out';
  referenceType: string;
  referenceId: string;
  notes?: string;
  stockLotId?: string;
  createdAt?: { toDate?: () => Date };
}

/**
 * Lot traceability — forward and backward trace for recalls and quality
 * investigations.
 *
 * Built on the stock movement ledger (`stock_movements`), which records every
 * stock change with a `referenceId` pointing at the consuming/producing
 * document. Lot linkage is via `referenceType`/`referenceId` chains:
 *
 *  - Forward trace (lot → consumers): find stock movements whose
 *    `referenceId` is a production order that is a member of the traced
 *    production lot, or whose `notes` reference the stock lot number.
 *  - Backward trace (consumer → origins): find stock movements whose
 *    `referenceId` is the traced production order, then identify the source
 *    stock lot from `notes` or the product's default lot.
 */

export interface LotTraceNode {
  /** The lot being traced. */
  lotId: string;
  lotNumber: string;
  productId: string;
  productName: string;
  /** Quantity associated with this hop (consumed or received). */
  quantity: number;
  unit: string;
  /** The document that consumed or produced this lot. */
  documentId: string;
  documentNumber: string;
  documentType: 'production_order' | 'delivery' | 'purchase_order' | 'goods_receipt' | 'stock_adjustment';
  /** Direction of the trace at this hop. */
  direction: 'forward' | 'backward';
  timestamp?: string;
}

/** Forward trace: given a production lot, find all member orders and what they produced. */
export async function traceProductionLotForward(
  productionLotId: string,
): Promise<{ lot: ProductionLot; memberOrders: ProductionOrder[] }> {
  const lot = await new BaseService<ProductionLot>(COLLECTIONS.PRODUCTION_LOTS).getById(productionLotId);
  if (!lot) throw new Error(`Production lot not found: ${productionLotId}`);

  const memberOrders = await new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS)
    .query({
      constraints: [where('lotId', '==', productionLotId)],
      limitCount: 500,
    });

  return { lot, memberOrders };
}

/**
 * Backward trace: given a production order, find all stock movements that
 * consumed material for it (out movements referencing this order).
 */
export async function traceOrderMaterialBackward(
  productionOrderId: string,
): Promise<LotTraceNode[]> {
  const movements = await new BaseService<StockMovement>(COLLECTIONS.STOCK_MOVEMENTS)
    .query({
      constraints: [
        where('referenceId', '==', productionOrderId),
        where('movementType', '==', 'out'),
      ],
      limitCount: 500,
    });

  const nodes: LotTraceNode[] = [];
  for (const m of movements) {
    nodes.push({
      lotId: m.stockLotId ?? '',
      lotNumber: m.notes?.match(/lot[:\s]+([^\s]+)/i)?.[1] ?? '',
      productId: m.productId,
      productName: m.productName ?? '',
      quantity: Math.abs(m.quantity),
      unit: m.unit ?? '',
      documentId: m.referenceId,
      documentNumber: m.notes ?? '',
      documentType: 'production_order',
      direction: 'backward',
      timestamp: m.createdAt?.toDate?.()?.toISOString(),
    });
  }
  return nodes;
}

/**
 * Forward trace: given a stock lot number, find all production orders whose
 * material-issue movements mention that lot number in their notes.
 */
export async function traceStockLotForward(
  lotNumber: string,
): Promise<LotTraceNode[]> {
  const movements = await new BaseService<StockMovement>(COLLECTIONS.STOCK_MOVEMENTS)
    .query({
      constraints: [
        where('movementType', '==', 'out'),
      ],
      limitCount: 500,
    });

  const nodes: LotTraceNode[] = [];
  for (const m of movements) {
    if (m.notes && m.notes.includes(lotNumber)) {
      nodes.push({
        lotId: '',
        lotNumber,
        productId: m.productId,
        productName: '',
        quantity: Math.abs(m.quantity),
        unit: '',
        documentId: m.referenceId,
        documentNumber: m.notes ?? '',
        documentType: 'production_order',
        direction: 'forward',
        timestamp: m.createdAt?.toDate?.()?.toISOString(),
      });
    }
  }
  return nodes;
}

/** Full trace report for a production lot: member orders + their material consumption. */
export interface ProductionLotTraceReport {
  lot: ProductionLot;
  memberOrders: ProductionOrder[];
  materialMovements: LotTraceNode[];
}

export async function traceProductionLotFull(
  productionLotId: string,
): Promise<ProductionLotTraceReport> {
  const { lot, memberOrders } = await traceProductionLotForward(productionLotId);

  // Gather all material movements for every member order (backward trace per order).
  const materialMovements: LotTraceNode[] = [];
  for (const order of memberOrders) {
    const backward = await traceOrderMaterialBackward(order.id);
    materialMovements.push(...backward);
  }

  return { lot, memberOrders, materialMovements };
}
