import { where, Timestamp, doc, query, collection, serverTimestamp, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { accountingEventHandler } from './AccountingEventHandler';
import { AccountingPostingError } from '../types/errors';
import type { Supplier } from '../types/firebase/suppliers';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import type { PurchaseRequisition, PurchaseRequisitionCreate } from '../types/firebase/purchase_requisitions';
import type { PurchaseOrder, PurchaseOrderCreate } from '../types/firebase/purchase_orders';
import type { GoodsReceipt, GoodsReceiptCreate } from '../types/firebase/goods_receipts';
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
  search?: string;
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
    if (params.search) {
      constraints.push(
        where('requestedBy', '>=', params.search),
        where('requestedBy', '<=', params.search + '\uf8ff'),
      );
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
    if (params.search) {
      constraints.push(
        where('poNumber', '>=', params.search),
        where('poNumber', '<=', params.search + '\uf8ff'),
      );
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
      this.requisitions.count([where('status', 'in', ['draft', 'submitted'])]),
      this.requisitions.count([where('status', '==', 'submitted')]),
      this.purchaseOrders.count([where('status', 'in', ['approved', 'sent'])]),
      this.purchaseOrders.count([where('status', '==', 'sent')]),
    ]);
    return { openRequisitions, pendingApprovals, openPurchaseOrders, pendingReceipts };
  }

  async createRequisition(data: PurchaseRequisitionCreate): Promise<PurchaseRequisition> {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const prNumber = await documentNumberService.next('PR');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.PURCHASE_REQUISITIONS));
        const docData = {
          ...data,
          prNumber,
          status: 'draft' as const,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as PurchaseRequisition;
      },
      audit: {
        action: 'REQUISITION_CREATED',
        resource: COLLECTIONS.PURCHASE_REQUISITIONS,
        resourceId: (r) => r.id,
        metadata: { prNumber, data },
      },
    });
  }

  async submitRequisition(id: string): Promise<void> {
    const req = await this.requisitions.getById(id);
    if (!req) throw new Error('Requisition not found');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PURCHASE_REQUISITIONS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Requisition not found');
        if (data.status !== 'draft') throw new Error('Only draft requisitions can be submitted');

        ctx.update(ref, { status: 'submitted', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'REQUISITION_SUBMITTED',
        resource: COLLECTIONS.PURCHASE_REQUISITIONS,
        resourceId: id,
        metadata: { prNumber: req.prNumber },
      },
    });
  }

  async approveRequisition(id: string): Promise<void> {
    const req = await this.requisitions.getById(id);
    if (!req) throw new Error('Requisition not found');

    const authCtx = await AuthorizationService.requirePermission(Permissions.PROCUREMENT_APPROVE);
    if (req.requestedBy === authCtx.userId) {
      throw new Error('Cannot approve your own requisition');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PURCHASE_REQUISITIONS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Requisition not found');
        if (data.status !== 'submitted') throw new Error('Only submitted requisitions can be approved');

        ctx.update(ref, {
          status: 'approved',
          approvedBy: ctx.userId,
          approvedAt: Timestamp.now(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'REQUISITION_APPROVED',
        resource: COLLECTIONS.PURCHASE_REQUISITIONS,
        resourceId: id,
        metadata: { prNumber: req.prNumber, approvedBy: authCtx.userId },
      },
    });
  }

  async rejectRequisition(id: string, reason?: string): Promise<void> {
    const req = await this.requisitions.getById(id);
    if (!req) throw new Error('Requisition not found');

    const authCtx = await AuthorizationService.requirePermission(Permissions.PROCUREMENT_APPROVE);
    if (req.requestedBy === authCtx.userId) {
      throw new Error('Cannot reject your own requisition');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PURCHASE_REQUISITIONS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Requisition not found');
        if (data.status !== 'submitted') throw new Error('Only submitted requisitions can be rejected');

        ctx.update(ref, {
          status: 'rejected',
          rejectedBy: ctx.userId,
          rejectedAt: Timestamp.now(),
          rejectionReason: reason,
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'REQUISITION_REJECTED',
        resource: COLLECTIONS.PURCHASE_REQUISITIONS,
        resourceId: id,
        metadata: { prNumber: req.prNumber, reason },
      },
    });
  }

  async cancelRequisition(id: string): Promise<void> {
    const req = await this.requisitions.getById(id);
    if (!req) throw new Error('Requisition not found');
    if (req.status === 'cancelled') throw new Error('Requisition is already cancelled');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.PURCHASE_REQUISITIONS, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Requisition not found');
         if (data.status !== 'submitted' && data.status !== 'draft') {
           throw new Error('Only draft or submitted requisitions can be cancelled');
         }

         ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
       },
      audit: {
        action: 'REQUISITION_CANCELLED',
        resource: COLLECTIONS.PURCHASE_REQUISITIONS,
        resourceId: id,
        metadata: { prNumber: req.prNumber },
      },
    });
  }

  async createPurchaseOrder(data: PurchaseOrderCreate): Promise<PurchaseOrder> {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const poNumber = await documentNumberService.next('PO', COLLECTIONS.PURCHASE_ORDERS);
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.PURCHASE_ORDERS));
        const docData = {
          ...data,
          expectedDelivery: data.expectedDelivery ? Timestamp.fromDate(data.expectedDelivery) : undefined,
          poNumber,
          status: 'draft' as const,
          orderedBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as PurchaseOrder;
      },
      audit: {
        action: 'PO_CREATED',
        resource: COLLECTIONS.PURCHASE_ORDERS,
        resourceId: (r) => r.id,
        metadata: { poNumber, data },
      },
    });
  }

  async createPurchaseOrderFromRequisition(
    requisitionId: string,
    supplierId: string,
    expectedDelivery?: Date,
    notes?: string,
  ): Promise<PurchaseOrder> {
    const req = await this.requisitions.getById(requisitionId);
    if (!req) throw new Error('Requisition not found');
    if (req.status !== 'approved') throw new Error('Only approved requisitions can be converted to PO');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    // Guard: a requisition can only be converted once. Reject if a non-cancelled
    // PO already exists for it (prevents duplicate POs from a double click/retry).
    const existingPOs = await this.purchaseOrders.query({
      constraints: [where('requisitionId', '==', requisitionId)],
    });
    if (existingPOs.some((po) => po.status !== 'cancelled')) {
      throw new Error('Requisition already converted to a purchase order');
    }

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
    const poNumber = await documentNumberService.next('PO', COLLECTIONS.PURCHASE_ORDERS);

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.PURCHASE_ORDERS));
        const docData = {
          supplierId,
          requisitionId,
          items,
          subtotal,
          tax: 0,
          total,
          poNumber,
          status: 'draft' as const,
          orderedBy: ctx.userId,
          expectedDelivery: expectedDelivery ? Timestamp.fromDate(expectedDelivery) : undefined,
          notes,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as PurchaseOrder;
      },
      audit: {
        action: 'PO_CREATED',
        resource: COLLECTIONS.PURCHASE_ORDERS,
        resourceId: (r) => r.id,
        metadata: { poNumber, sourceRequisition: requisitionId },
      },
    });
  }

  async approvePurchaseOrder(id: string): Promise<void> {
    const po = await this.purchaseOrders.getById(id);
    if (!po) throw new Error('Purchase order not found');

    const authCtx = await AuthorizationService.requirePermission(Permissions.PROCUREMENT_APPROVE);
    if (po.orderedBy === authCtx.userId) {
      throw new Error('Cannot approve your own purchase order');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PURCHASE_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Purchase order not found');
        if (data.status !== 'draft') throw new Error('Only draft purchase orders can be approved');

        ctx.update(ref, {
          status: 'approved',
          approvedBy: ctx.userId,
          approvedAt: Timestamp.now(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'PO_APPROVED',
        resource: COLLECTIONS.PURCHASE_ORDERS,
        resourceId: id,
        metadata: { poNumber: po.poNumber },
      },
    });
  }

  async sendPurchaseOrder(id: string): Promise<void> {
    const po = await this.purchaseOrders.getById(id);
    if (!po) throw new Error('Purchase order not found');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PURCHASE_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Purchase order not found');
        if (data.status !== 'approved') throw new Error('Only approved purchase orders can be sent');

        ctx.update(ref, {
          status: 'sent',
          sentAt: Timestamp.now(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'PO_SENT',
        resource: COLLECTIONS.PURCHASE_ORDERS,
        resourceId: id,
        metadata: { poNumber: po.poNumber },
      },
    });
  }

  async cancelPurchaseOrder(id: string): Promise<void> {
    const po = await this.purchaseOrders.getById(id);
    if (!po) throw new Error('Purchase order not found');
    if (po.status === 'completed' || po.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already cancelled purchase order');
    }

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

     await runBusinessTransaction({
       operation: async (ctx) => {
         const ref = ctx.docRef(COLLECTIONS.PURCHASE_ORDERS, id);
         const snap = await ctx.get(ref);
         const data = snap.data();
         if (!data) throw new Error('Purchase order not found');
         if (data.status === 'completed' || data.status === 'cancelled') {
           throw new Error('Cannot cancel a completed or already cancelled purchase order');
         }

         ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
       },
      audit: {
        action: 'PO_CANCELLED',
        resource: COLLECTIONS.PURCHASE_ORDERS,
        resourceId: id,
        metadata: { poNumber: po.poNumber },
      },
    });
  }

  async createGoodsReceipt(data: GoodsReceiptCreate): Promise<GoodsReceipt> {
    const po = await this.purchaseOrders.getById(data.purchaseOrderId);
    if (!po) throw new Error('Purchase order not found');
    if (po.status !== 'sent' && po.status !== 'partially_received') {
      throw new Error('Goods receipt can only be created against a sent purchase order');
    }

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const grNumber = await documentNumberService.next('GR');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.GOODS_RECEIPTS));
        const docData = {
          ...data,
          grNumber,
          status: 'draft' as const,
          receivedBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as GoodsReceipt;
      },
      audit: {
        action: 'GOODS_RECEIPT_CREATED',
        resource: COLLECTIONS.GOODS_RECEIPTS,
        resourceId: (r) => r.id,
        metadata: { grNumber, purchaseOrderId: data.purchaseOrderId },
      },
    });
  }

  async postGoodsReceipt(id: string): Promise<void> {
    const gr = await this.goodsReceipts.getById(id);
    if (!gr) throw new Error('Goods receipt not found');
    if (gr.status !== 'draft') throw new Error('Only draft goods receipts can be posted');

    const po = await this.purchaseOrders.getById(gr.purchaseOrderId);
    if (!po) throw new Error('Associated purchase order not found');

    // Get supplier for journal entry
    const supplier = await this.suppliers.getById(po.supplierId);
    if (!supplier) throw new Error('Supplier not found');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const preFetched = await Promise.all(
      gr.items.map(async (item) => {
        const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(item.productId, gr.warehouseId);
        return { ...item, stockLevelId };
      }),
    );

    // Cumulative received quantities across ALL posted GRs for this PO.
    // Firestore transactions cannot run queries (only get() on document refs),
    // so this read-only aggregation is prefetched outside the transaction.
    const postedGRsSnap = await getDocs(
      query(
        collection(db, COLLECTIONS.GOODS_RECEIPTS),
        where('purchaseOrderId', '==', gr.purchaseOrderId),
        where('status', '==', 'posted'),
      ),
    );
    const receivedByProduct = new Map<string, number>();
    for (const snap of postedGRsSnap.docs) {
      for (const item of (snap.data() as GoodsReceipt).items ?? []) {
        receivedByProduct.set(item.productId, (receivedByProduct.get(item.productId) ?? 0) + item.quantity);
      }
    }
    // Include this GR itself (being posted now).
    for (const item of gr.items) {
      receivedByProduct.set(item.productId, (receivedByProduct.get(item.productId) ?? 0) + item.quantity);
    }

    // Post the accounting entry BEFORE committing the business transaction so a
    // failed/missing posting (auto-posting disabled, account unconfigured,
    // closed period) aborts the goods receipt instead of posting it silently
    // without a journal entry.
    const entryId = await accountingEventHandler.emit({
      eventType: 'PURCHASE_RECEIPT',
      sourceDocumentId: id,
      sourceModule: 'procurement',
      description: `Goods Receipt ${gr.grNumber} - ${supplier.name}`,
      entryDate: new Date(),
      data: {
        grNumber: gr.grNumber,
        grId: id,
        warehouseId: gr.warehouseId,
        supplierId: po.supplierId,
        supplierName: supplier.name,
        items: gr.items.map((item) => ({
          productId: item.productId,
          productCode: item.productCode,
          productName: item.productName,
          quantity: item.quantity,
          unitCost: item.unitPrice,
          totalCost: item.totalPrice,
        })),
      },
    });
    if (!entryId) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this goods receipt.',
        'autoPostDisabledOrAccountMissing',
      );
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        // Re-read inside the transaction to prevent posting against a
        // concurrently completed/cancelled PO (rules also enforce transitions).
        const poRef = ctx.docRef(COLLECTIONS.PURCHASE_ORDERS, gr.purchaseOrderId);
        const poSnap = await ctx.get(poRef);
        const currentPo = poSnap.data() as PurchaseOrder | undefined;
        if (!currentPo) throw new Error('Associated purchase order not found');
        if (currentPo.status !== 'sent' && currentPo.status !== 'partially_received') {
          throw new Error('Goods receipt can only be posted against a sent purchase order');
        }

        const grRef = ctx.docRef(COLLECTIONS.GOODS_RECEIPTS, id);
        const grSnap = await ctx.get(grRef);
        if (grSnap.data()?.status !== 'draft') throw new Error('Only draft goods receipts can be posted');

        for (const item of preFetched) {
          await InventoryTransactionService.ensureAndUpdateStock(
            ctx, item.stockLevelId, item.productId, gr.warehouseId,
            item.quantity, item.productName, item.productCode,
          );

          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: gr.warehouseId,
            movementType: 'in',
            quantity: item.quantity,
            referenceType: 'goods_receipt',
            referenceId: id,
            notes: `Goods receipt ${gr.grNumber} for PO ${po.poNumber}`,
          });
        }

        // Cumulative received quantities across ALL posted GRs for this PO.
        const orderedByProduct = new Map<string, number>();
        for (const item of currentPo.items) {
          orderedByProduct.set(item.productId, (orderedByProduct.get(item.productId) ?? 0) + item.quantity);
        }
        const allProductsReceived = [...orderedByProduct.entries()].every(
          ([productId, orderedQty]) => (receivedByProduct.get(productId) ?? 0) >= orderedQty,
        );
        const newPoStatus = allProductsReceived ? 'completed' : 'partially_received';

        ctx.update(poRef, { status: newPoStatus, updatedAt: serverTimestamp() });
        ctx.update(grRef, { status: 'posted', postedAt: Timestamp.now(), updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'GOODS_RECEIPT_POSTED',
        resource: COLLECTIONS.GOODS_RECEIPTS,
        resourceId: id,
        metadata: {
          grNumber: gr.grNumber,
          purchaseOrderId: gr.purchaseOrderId,
          items: gr.items,
          inventoryUpdated: true,
        },
      },
    });
  }

  async cancelGoodsReceipt(id: string): Promise<void> {
    const gr = await this.goodsReceipts.getById(id);
    if (!gr) throw new Error('Goods receipt not found');
    if (gr.status === 'posted') throw new Error('Cannot cancel a posted goods receipt');
    if (gr.status === 'cancelled') throw new Error('Goods receipt is already cancelled');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.GOODS_RECEIPTS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Goods receipt not found');

        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'GOODS_RECEIPT_CANCELLED',
        resource: COLLECTIONS.GOODS_RECEIPTS,
        resourceId: id,
        metadata: { grNumber: gr.grNumber },
      },
    });
  }
}

export const procurementService = new ProcurementService();
