import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuditService } from './AuditService';
import { inventoryService } from './InventoryService';
import { COLLECTIONS } from '../constants/collections';
import type { Supplier, SupplierCreate, SupplierUpdate } from '../types/firebase/suppliers';
import type { PurchaseRequisition, PurchaseRequisitionCreate, PurchaseRequisitionUpdate } from '../types/firebase/purchase_requisitions';
import type { PurchaseOrder, PurchaseOrderCreate, PurchaseOrderUpdate } from '../types/firebase/purchase_orders';
import type { GoodsReceipt, GoodsReceiptCreate, GoodsReceiptUpdate } from '../types/firebase/goods_receipts';
import type { PaginatedResult } from './BaseService';

export interface ProcurementDashboardSummary {
  openRequisitions: number;
  pendingApprovals: number;
  openPurchaseOrders: number;
  pendingReceipts: number;
}

export interface ListParams {
  cursor?: unknown;
  pageSize?: number;
  status?: string;
}

export class ProcurementService {
  readonly suppliers: BaseService<Supplier>;
  readonly requisitions: BaseService<PurchaseRequisition>;
  readonly purchaseOrders: BaseService<PurchaseOrder>;
  readonly goodsReceipts: BaseService<GoodsReceipt>;

  constructor() {
    this.suppliers = new BaseService<Supplier>(COLLECTIONS.SUPPLIERS);
    this.requisitions = new BaseService<PurchaseRequisition>(COLLECTIONS.PURCHASE_REQUISITIONS);
    this.purchaseOrders = new BaseService<PurchaseOrder>(COLLECTIONS.PURCHASE_ORDERS);
    this.goodsReceipts = new BaseService<GoodsReceipt>(COLLECTIONS.GOODS_RECEIPTS);
  }

  async getSuppliersByStatus(isActive: boolean): Promise<Supplier[]> {
    return this.suppliers.query({
      constraints: [where('isActive', '==', isActive)],
    });
  }

  async getRequisitionsByStatus(status: string): Promise<PurchaseRequisition[]> {
    return this.requisitions.query({
      constraints: [where('status', '==', status)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
  }

  async getPurchaseOrdersByStatus(status: string): Promise<PurchaseOrder[]> {
    return this.purchaseOrders.query({
      constraints: [where('status', '==', status)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
  }

  async listRequisitions(params: ListParams = {}): Promise<PaginatedResult<PurchaseRequisition>> {
    const constraints = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    return this.requisitions.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  async listPurchaseOrders(params: ListParams = {}): Promise<PaginatedResult<PurchaseOrder>> {
    const constraints = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    return this.purchaseOrders.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  async listGoodsReceipts(params: ListParams = {}): Promise<PaginatedResult<GoodsReceipt>> {
    const constraints = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    return this.goodsReceipts.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  async getDashboardSummary(): Promise<ProcurementDashboardSummary> {
    const [openRequisitions, pendingApprovals, openPurchaseOrders, pendingReceipts] = await Promise.all([
      this.requisitions.count(where('status', '==', 'submitted')),
      this.requisitions.count(where('status', '==', 'submitted')),
      this.purchaseOrders.count(where('status', 'in', ['approved', 'sent'])),
      this.purchaseOrders.count(where('status', '==', 'sent')),
    ]);
    return { openRequisitions, pendingApprovals, openPurchaseOrders, pendingReceipts };
  }

  async createRequisition(
    data: PurchaseRequisitionCreate,
    userId: string,
    userEmail: string,
  ): Promise<PurchaseRequisition> {
    const prNumber = `PR-${Date.now()}`;
    const result = await this.requisitions.create({
      ...data,
      prNumber,
      status: 'draft',
    });
    await AuditService.log({
      action: 'REQUISITION_CREATED',
      resource: COLLECTIONS.PURCHASE_REQUISITIONS,
      resourceId: result.id,
      userId,
      userEmail,
      details: { prNumber, data },
    });
    return result;
  }

  async submitRequisition(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const req = await this.requisitions.getById(id);
    if (!req) throw new Error('Requisition not found');
    if (req.status !== 'draft') throw new Error('Only draft requisitions can be submitted');

    await this.requisitions.update(id, { status: 'submitted' } as PurchaseRequisitionUpdate);
    await AuditService.log({
      action: 'REQUISITION_SUBMITTED',
      resource: COLLECTIONS.PURCHASE_REQUISITIONS,
      resourceId: id,
      userId,
      userEmail,
      details: { prNumber: req.prNumber },
    });
  }

  async approveRequisition(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const req = await this.requisitions.getById(id);
    if (!req) throw new Error('Requisition not found');
    if (req.status !== 'submitted') throw new Error('Only submitted requisitions can be approved');

    await this.requisitions.update(id, {
      status: 'approved',
      approvedBy: userId,
      approvedAt: new Date(),
    } as PurchaseRequisitionUpdate);
    await AuditService.log({
      action: 'REQUISITION_APPROVED',
      resource: COLLECTIONS.PURCHASE_REQUISITIONS,
      resourceId: id,
      userId,
      userEmail,
      details: { prNumber: req.prNumber, approvedBy: userId },
    });
  }

  async rejectRequisition(
    id: string,
    userId: string,
    userEmail: string,
    reason?: string,
  ): Promise<void> {
    const req = await this.requisitions.getById(id);
    if (!req) throw new Error('Requisition not found');
    if (req.status !== 'submitted') throw new Error('Only submitted requisitions can be rejected');

    await this.requisitions.update(id, {
      status: 'rejected',
      rejectedBy: userId,
      rejectedAt: new Date(),
      rejectionReason: reason,
    } as PurchaseRequisitionUpdate);
    await AuditService.log({
      action: 'REQUISITION_REJECTED',
      resource: COLLECTIONS.PURCHASE_REQUISITIONS,
      resourceId: id,
      userId,
      userEmail,
      details: { prNumber: req.prNumber, reason },
    });
  }

  async cancelRequisition(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const req = await this.requisitions.getById(id);
    if (!req) throw new Error('Requisition not found');
    if (req.status === 'cancelled') throw new Error('Requisition is already cancelled');

    await this.requisitions.update(id, { status: 'cancelled' } as PurchaseRequisitionUpdate);
    await AuditService.log({
      action: 'REQUISITION_CANCELLED',
      resource: COLLECTIONS.PURCHASE_REQUISITIONS,
      resourceId: id,
      userId,
      userEmail,
      details: { prNumber: req.prNumber },
    });
  }

  async createPurchaseOrder(
    data: PurchaseOrderCreate,
    userId: string,
    userEmail: string,
  ): Promise<PurchaseOrder> {
    const poNumber = `PO-${Date.now()}`;
    const result = await this.purchaseOrders.create({
      ...data,
      poNumber,
      status: 'draft',
      orderedBy: userId,
    });
    await AuditService.log({
      action: 'PO_CREATED',
      resource: COLLECTIONS.PURCHASE_ORDERS,
      resourceId: result.id,
      userId,
      userEmail,
      details: { poNumber, data },
    });
    return result;
  }

  async createPurchaseOrderFromRequisition(
    requisitionId: string,
    supplierId: string,
    userId: string,
    userEmail: string,
    expectedDelivery?: Date,
    notes?: string,
  ): Promise<PurchaseOrder> {
    const req = await this.requisitions.getById(requisitionId);
    if (!req) throw new Error('Requisition not found');
    if (req.status !== 'approved') throw new Error('Only approved requisitions can be converted to PO');

    const items = req.items.map((item) => ({
      productId: item.productId,
      productCode: item.productCode,
      productName: item.productName,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
    }));

    const subtotal = items.reduce((s, i) => s + i.totalPrice, 0);
    const total = subtotal;
    const poNumber = `PO-${Date.now()}`;

    const result = await this.purchaseOrders.create({
      supplierId,
      requisitionId,
      items,
      subtotal,
      tax: 0,
      total,
      poNumber,
      status: 'draft',
      orderedBy: userId,
      expectedDelivery,
      notes,
    });
    await AuditService.log({
      action: 'PO_CREATED',
      resource: COLLECTIONS.PURCHASE_ORDERS,
      resourceId: result.id,
      userId,
      userEmail,
      details: { poNumber, sourceRequisition: requisitionId },
    });
    return result;
  }

  async approvePurchaseOrder(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const po = await this.purchaseOrders.getById(id);
    if (!po) throw new Error('Purchase order not found');
    if (po.status !== 'draft') throw new Error('Only draft purchase orders can be approved');

    await this.purchaseOrders.update(id, {
      status: 'approved',
      approvedBy: userId,
      approvedAt: new Date(),
    } as PurchaseOrderUpdate);
    await AuditService.log({
      action: 'PO_APPROVED',
      resource: COLLECTIONS.PURCHASE_ORDERS,
      resourceId: id,
      userId,
      userEmail,
      details: { poNumber: po.poNumber },
    });
  }

  async sendPurchaseOrder(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const po = await this.purchaseOrders.getById(id);
    if (!po) throw new Error('Purchase order not found');
    if (po.status !== 'approved') throw new Error('Only approved purchase orders can be sent');

    await this.purchaseOrders.update(id, {
      status: 'sent',
      sentAt: new Date(),
    } as PurchaseOrderUpdate);
    await AuditService.log({
      action: 'PO_SENT',
      resource: COLLECTIONS.PURCHASE_ORDERS,
      resourceId: id,
      userId,
      userEmail,
      details: { poNumber: po.poNumber },
    });
  }

  async cancelPurchaseOrder(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const po = await this.purchaseOrders.getById(id);
    if (!po) throw new Error('Purchase order not found');
    if (po.status === 'completed' || po.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already cancelled purchase order');
    }

    await this.purchaseOrders.update(id, { status: 'cancelled' } as PurchaseOrderUpdate);
    await AuditService.log({
      action: 'PO_CANCELLED',
      resource: COLLECTIONS.PURCHASE_ORDERS,
      resourceId: id,
      userId,
      userEmail,
      details: { poNumber: po.poNumber },
    });
  }

  async createGoodsReceipt(
    data: GoodsReceiptCreate,
    userId: string,
    userEmail: string,
  ): Promise<GoodsReceipt> {
    const po = await this.purchaseOrders.getById(data.purchaseOrderId);
    if (!po) throw new Error('Purchase order not found');

    const grNumber = `GR-${Date.now()}`;
    const result = await this.goodsReceipts.create({
      ...data,
      grNumber,
      status: 'draft',
      receivedBy: userId,
    });
    await AuditService.log({
      action: 'GOODS_RECEIPT_CREATED',
      resource: COLLECTIONS.GOODS_RECEIPTS,
      resourceId: result.id,
      userId,
      userEmail,
      details: { grNumber, purchaseOrderId: data.purchaseOrderId },
    });
    return result;
  }

  async postGoodsReceipt(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const gr = await this.goodsReceipts.getById(id);
    if (!gr) throw new Error('Goods receipt not found');
    if (gr.status !== 'draft') throw new Error('Only draft goods receipts can be posted');

    const po = await this.purchaseOrders.getById(gr.purchaseOrderId);
    if (!po) throw new Error('Associated purchase order not found');

    for (const item of gr.items) {
      await inventoryService.createMovement({
        productId: item.productId,
        warehouseId: gr.warehouseId,
        movementType: 'in',
        quantity: item.quantity,
        referenceType: 'goods_receipt',
        referenceId: id,
        notes: `Goods receipt ${gr.grNumber} for PO ${po.poNumber}`,
      }, userId, userEmail);

      await inventoryService.updateStockQuantity(
        item.productId,
        gr.warehouseId,
        item.quantity,
        item.productName,
        item.productCode,
      );
    }

    const receivedTotal = gr.items.reduce((s, i) => s + i.quantity, 0);
    const orderedTotal = po.items.reduce((s, i) => s + i.quantity, 0);
    const allReceived = receivedTotal >= orderedTotal;
    const newPoStatus = allReceived ? 'completed' : 'partially_received';

    await this.purchaseOrders.update(gr.purchaseOrderId, {
      status: newPoStatus,
    } as PurchaseOrderUpdate);

    await this.goodsReceipts.update(id, {
      status: 'posted',
      postedAt: new Date(),
    } as GoodsReceiptUpdate);

    await AuditService.log({
      action: 'GOODS_RECEIPT_POSTED',
      resource: COLLECTIONS.GOODS_RECEIPTS,
      resourceId: id,
      userId,
      userEmail,
      details: {
        grNumber: gr.grNumber,
        purchaseOrderId: gr.purchaseOrderId,
        items: gr.items,
        inventoryUpdated: true,
      },
    });
  }

  async cancelGoodsReceipt(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const gr = await this.goodsReceipts.getById(id);
    if (!gr) throw new Error('Goods receipt not found');
    if (gr.status === 'posted') throw new Error('Cannot cancel a posted goods receipt');
    if (gr.status === 'cancelled') throw new Error('Goods receipt is already cancelled');

    await this.goodsReceipts.update(id, { status: 'cancelled' } as GoodsReceiptUpdate);
    await AuditService.log({
      action: 'GOODS_RECEIPT_CANCELLED',
      resource: COLLECTIONS.GOODS_RECEIPTS,
      resourceId: id,
      userId,
      userEmail,
      details: { grNumber: gr.grNumber },
    });
  }
}

export const procurementService = new ProcurementService();
