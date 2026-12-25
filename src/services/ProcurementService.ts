import { where, Timestamp, doc, query, collection, serverTimestamp, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch, type BatchContext } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { lotService } from './LotService';
import { serialNumberService } from './SerialNumberService';
import { accountingEventHandler } from './AccountingEventHandler';
import { surfaceWarning } from '../lib/surfaceError';
import { accountingSettingsService, accountingService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { resolvePostingAccounts } from './postingAccounts';
import { journalService, accrualProductRelease } from './JournalService';
import { assertParentExists } from './parentDocument';
import { qualityService } from './QualityService';
import { inspectionPlanService, InspectionPlanService } from './InspectionPlanService';
import { AccountingPostingError } from '../types/errors';
import type { Supplier } from '../types/firebase/suppliers';
import type { Product } from '../types/firebase/products';
import { convertQuantity } from './UomService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { notifyUsers } from './NotificationFanout';
import { resolveActorLabel } from './actorIdentity';
import type { LineItem } from '../types/firebase/common';
import type { PurchaseRequisition, PurchaseRequisitionCreate } from '../types/firebase/purchase_requisitions';
import type { BackorderLine, PurchaseOrder, PurchaseOrderCreate } from '../types/firebase/purchase_orders';
import type { GoodsReceipt, GoodsReceiptCreate } from '../types/firebase/goods_receipts';
import type { JournalEntry } from '../types/firebase/journal_entries';
import type { PurchaseReturn, PurchaseReturnCreate } from '../types/firebase/purchase_returns';
import type { BlanketOrder, BlanketOrderCreate } from '../types/firebase/blanket_orders';
import type { Rfq, RfqCreate, RfqQuoteInput, RfqQuote } from '../types/firebase/rfqs';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';
import type { StockLevel } from '../types/firebase/stock_levels';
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
  readonly purchaseReturns: BaseService<PurchaseReturn>;
  readonly blanketOrders: BaseService<BlanketOrder>;
  readonly products: BaseService<Product>;
  readonly rfqs: BaseService<Rfq>;

  constructor() {
    this.suppliers = new BaseService<Supplier>(COLLECTIONS.SUPPLIERS);
    this.requisitions = new BaseService<PurchaseRequisition>(COLLECTIONS.PURCHASE_REQUISITIONS);
    this.purchaseOrders = new BaseService<PurchaseOrder>(COLLECTIONS.PURCHASE_ORDERS);
    this.goodsReceipts = new BaseService<GoodsReceipt>(COLLECTIONS.GOODS_RECEIPTS);
    this.purchaseReturns = new BaseService<PurchaseReturn>(COLLECTIONS.PURCHASE_RETURNS);
    this.blanketOrders = new BaseService<BlanketOrder>(COLLECTIONS.BLANKET_ORDERS);
    this.products = new BaseService<Product>(COLLECTIONS.PRODUCTS);
    this.rfqs = new BaseService<Rfq>(COLLECTIONS.RFQS);
  }

  /**
   * Convert line quantities into the PO line unit for the same product, using
   * the product master's UOM conversions. Lines already in the PO unit pass
   * through untouched; unknown units throw. Stored documents keep their
   * as-received units — only tolerance/backorder math is normalized.
   */
  private async convertItemsToPoUnits<T extends { productId: string; productName?: string; quantity: number; unit: string }>(
    po: PurchaseOrder,
    items: T[],
  ): Promise<T[]> {
    const poUnitByProduct = new Map<string, string>();
    for (const line of po.items) {
      if (!poUnitByProduct.has(line.productId)) poUnitByProduct.set(line.productId, line.unit);
    }
    const productIds = [...new Set(items.map((i) => i.productId))];
    const fetched = await Promise.all(productIds.map((pid) => this.products.getById(pid)));
    const productById = new Map(fetched.filter((p): p is Product => !!p).map((p) => [p.id, p]));
    return items.map((item) => {
      const poUnit = poUnitByProduct.get(item.productId);
      if (!poUnit || poUnit === item.unit) return item;
      const product = productById.get(item.productId);
      if (!product) {
        throw new Error(`Cannot convert unit '${item.unit}' to '${poUnit}' for ${item.productName ?? item.productId}: product master not found`);
      }
      return { ...item, quantity: convertQuantity(product, item.quantity, item.unit, poUnit), unit: poUnit };
    });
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

  async listGoodsReceipts(params: ListParams & { search?: string } = {}): Promise<PaginatedResult<GoodsReceipt>> {
    if (params.search?.trim()) {
      // WI-4 (Spark): prefix search on the server — no full-collection read.
      const term = params.search.trim();
      const searchConstraints: import('firebase/firestore').QueryConstraint[] = [
        where('grNumber', '>=', term),
        where('grNumber', '<=', term + '\uf8ff'),
      ];
      if (params.status) {
        searchConstraints.push(where('status', '==', params.status));
      }
      return this.goodsReceipts.queryPaginated({
        constraints: searchConstraints,
        orderByField: 'grNumber',
        orderDirection: 'asc',
        limitCount: params.pageSize ?? 20,
        cursor: params.cursor,
      });
    }
    const constraints: import('firebase/firestore').QueryConstraint[] = [];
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

  private async validateProcurementLines(items: LineItem[] | undefined, label: string): Promise<LineItem[]> {
    if (!items || items.length === 0) {
      throw new Error(`${label} must contain at least one line`);
    }
    const productIds = items.map((line) => (typeof line?.productId === 'string' ? line.productId.trim() : ''));
    const productById = new Map<string, Product>();
    for (const productId of new Set(productIds.filter(Boolean))) {
      const product = await this.products.getById(productId);
      if (product) productById.set(productId, product);
    }
    return items.map((line, index) => {
      const position = `${label} line ${index + 1}`;
      const productId = productIds[index] ?? '';
      if (!productId) throw new Error(`${position}: a product is required`);
      if (!productById.has(productId)) throw new Error(`${position}: product ${productId} does not exist`);
      const quantity = line.quantity;
      if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) {
        throw new Error(`${position}: quantity must be a positive finite number`);
      }
      const unitPrice = line.unitPrice;
      // `unitPrice < 0` used to be the only price guard, so an ABSENT price —
      // which is what an unpriced form line now produces — was indistinguishable
      // from a free one. `undefined` therefore became 0 downstream and the
      // purchase receipt booked `Dr Inventory 0 / Cr Accounts Payable 0` while
      // still raising the stock quantity.
      //
      // A PRESENT 0 stays legal: a free sample really does cost nothing, and it
      // has to be entered on purpose. What is refused is a price that was never
      // given.
      if (unitPrice === undefined || unitPrice === null || (typeof unitPrice !== 'number')) {
        throw new Error(
          `${position}: a unit price is required — this line was never priced. `
          + 'A price of zero is allowed, but it must be entered deliberately.',
        );
      }
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error(`${position}: unit price must be a non-negative finite number`);
      }
      return { ...line, productId, totalPrice: Math.round(quantity * unitPrice * 100) / 100 };
    });
  }

  private static assertTotalsMatch(label: string, submitted: number | undefined, computed: number, field: string): void {
    if (submitted === undefined || submitted === null) return;
    if (typeof submitted !== 'number' || !Number.isFinite(submitted) || Math.abs(submitted - computed) > 0.01) {
      throw new Error(`${label} ${field} does not match the line items (expected ${computed})`);
    }
  }

  private static normalizeTax(tax: number | undefined, label: string): number {
    if (tax === undefined || tax === null) return 0;
    if (typeof tax !== 'number' || !Number.isFinite(tax) || tax < 0) {
      throw new Error(`${label} tax must be a non-negative finite number`);
    }
    return Math.round(tax * 100) / 100;
  }

  private isOwnRequisition(
    requisition: Pick<PurchaseRequisition, 'requestedBy' | 'requestedByUserId' | 'createdBy'>,
    userId: string,
  ): boolean {
    // `requestedBy` is a DISPLAY name, so it is never compared to an id. The
    // uid lives in `requestedByUserId`; `createdBy` covers documents written
    // before that field existed, whose `requestedBy` held the raw uid.
    return requisition.requestedByUserId === userId || requisition.createdBy === userId;
  }

  /**
   * Write the requisition document inside a caller-supplied transaction.
   *
   * The shared building block behind `createRequisition` and
   * `MrpService.convertToRequisition`: a requisition created from an MRP
   * planned order must land in the SAME transaction that flips the planned
   * order to `converted_to_pr`, otherwise a failure between the two leaves a
   * live requisition attached to a still-pending planned order. The write
   * surface is `BatchContext` so both callers can share it; `MrpService` types
   * its seam as a real `TransactionContext`, so the MRP path cannot silently
   * regress to a non-atomic batch.
   *
   * Line validation, PR numbering and the requester's display name are the
   * caller's responsibility (they read outside the transaction — the client SDK
   * cannot read a query or run a counter transactionally), so `items` must
   * already be validated, `prNumber` already reserved, and `requestedByLabel`
   * already resolved.
   */
  async createRequisitionInTxn(
    ctx: BatchContext,
    data: PurchaseRequisitionCreate,
    prNumber: string,
    requestedByLabel: string,
  ): Promise<PurchaseRequisition> {
    const ref = doc(ctx.collectionRef(COLLECTIONS.PURCHASE_REQUISITIONS));
    const docData = {
      ...data,
      requestedBy: requestedByLabel,
      requestedByUserId: ctx.userId,
      prNumber,
      status: 'draft' as const,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
    ctx.set(ref, docData);
    return { id: ref.id, ...docData } as PurchaseRequisition;
  }

  async createRequisition(data: PurchaseRequisitionCreate): Promise<PurchaseRequisition> {
    const authCtx = await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const items = await this.validateProcurementLines(data.items, 'Requisition');
    const prNumber = await documentNumberService.next('PR');
    const requestedByLabel = await resolveActorLabel(authCtx.userId);
    return runBusinessBatch({
      operation: async (ctx) => this.createRequisitionInTxn(ctx, { ...data, items }, prNumber, requestedByLabel),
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

        ctx.update(ref, {
          status: 'submitted',
          submittedBy: ctx.userId,
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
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
    if (this.isOwnRequisition(req, authCtx.userId)) {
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

    await notifyUsers({
      // The requester is the sole intended audience (this is a notice that THEIR
      // requisition was approved), so the `permissions` list that used to sit here
      // was dead: the fanout contract is either/or
      // (`docs/FIRESTORE-RULES.md:381`), so a non-empty `userIds` always wins and
      // the permission audience was never enumerated. `rejectRequisition` below is
      // the twin of this call and carries no `permissions` at all.
      //
      // `createdBy` is the documented fallback identity for requisitions written
      // before `requestedByUserId` existed — the same rule `isOwnRequisition`
      // uses. Without it, `userIds` was empty for those documents and (because the
      // permission list was being dropped) the approver was notified about nothing.
      userIds: [req.requestedByUserId ?? req.createdBy].filter(
        (uid): uid is string => typeof uid === 'string' && uid.length > 0,
      ),
      excludeUserIds: [authCtx.userId],
      title: 'تم اعتماد طلب شراء',
      message: `تم اعتماد طلب الشراء ${req.prNumber}.`,
      type: 'success',
      link: '/procurement/requisitions',
    });
  }

  async rejectRequisition(id: string, reason?: string): Promise<void> {
    const req = await this.requisitions.getById(id);
    if (!req) throw new Error('Requisition not found');

    const authCtx = await AuthorizationService.requirePermission(Permissions.PROCUREMENT_APPROVE);
    if (this.isOwnRequisition(req, authCtx.userId)) {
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

    await notifyUsers({
      userIds: req.requestedByUserId ? [req.requestedByUserId] : [],
      excludeUserIds: [authCtx.userId],
      title: 'تم رفض طلب شراء',
      message: `تم رفض طلب الشراء ${req.prNumber}.${reason ? ` السبب: ${reason}` : ''}`,
      type: 'warning',
      link: '/procurement/requisitions',
    });
  }

  async cancelRequisition(id: string, reason?: string): Promise<void> {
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

          ctx.update(ref, {
            status: 'cancelled',
            ...(reason !== undefined ? { cancelReason: reason } : {}),
            cancelledBy: ctx.userId,
            cancelledAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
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

    const items = await this.validateProcurementLines(data.items, 'Purchase order');
    const tax = ProcurementService.normalizeTax(data.tax, 'Purchase order');
    const subtotal = Math.round(items.reduce((sum, line) => sum + line.totalPrice, 0) * 100) / 100;
    const total = Math.round((subtotal + tax) * 100) / 100;
    ProcurementService.assertTotalsMatch('Purchase order', data.subtotal, subtotal, 'subtotal');
    ProcurementService.assertTotalsMatch('Purchase order', data.total, total, 'total');

    const poNumber = await documentNumberService.next('PO', COLLECTIONS.PURCHASE_ORDERS);
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.PURCHASE_ORDERS));
        const docData = {
          ...data,
          items,
          subtotal,
          tax,
          total,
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
    warehouseId?: string,
  ): Promise<PurchaseOrder> {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const poNumber = await documentNumberService.next('PO', COLLECTIONS.PURCHASE_ORDERS);

    return runBusinessTransaction({
      operation: async (ctx) => {
        const reqRef = ctx.docRef(COLLECTIONS.PURCHASE_REQUISITIONS, requisitionId);
        const reqSnap = await ctx.get(reqRef);
        if (!reqSnap.exists()) throw new Error('Requisition not found');
        const req = reqSnap.data() as PurchaseRequisition;
        if (req.status !== 'approved') throw new Error('Only approved requisitions can be converted to PO');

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
          // Re-derive the line total with the same 2-decimal rounding the PO
          // validator applies: copying the requisition's unrounded value could
          // make the PO's stored totals disagree with its own lines.
          totalPrice: Math.round(item.quantity * item.unitPrice * 100) / 100,
        }));

        const subtotal = Math.round(items.reduce((s, i) => s + i.totalPrice, 0) * 100) / 100;
        const total = subtotal;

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
          warehouseId,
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
          sentBy: ctx.userId,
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

  async cancelPurchaseOrder(id: string, reason?: string): Promise<void> {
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

          ctx.update(ref, {
            status: 'cancelled',
            ...(reason !== undefined ? { cancelReason: reason } : {}),
            cancelledBy: ctx.userId,
            cancelledAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
       },
      audit: {
        action: 'PO_CANCELLED',
        resource: COLLECTIONS.PURCHASE_ORDERS,
        resourceId: id,
        metadata: { poNumber: po.poNumber },
      },
    });
  }

  /**
   * Per-product received totals across all POSTED goods receipts for a PO.
   * Firestore transactions cannot run queries, so callers use this outside
   * the transaction and pass the snapshot in.
   */
  async getReceivedByProduct(purchaseOrderId: string): Promise<Map<string, number>> {
    const postedGRsSnap = await getDocs(
      query(
        collection(db, COLLECTIONS.GOODS_RECEIPTS),
        where('purchaseOrderId', '==', purchaseOrderId),
        where('status', '==', 'posted'),
      ),
    );
    const received = new Map<string, number>();
    for (const snap of postedGRsSnap.docs) {
      for (const item of (snap.data() as GoodsReceipt).items ?? []) {
        received.set(item.productId, (received.get(item.productId) ?? 0) + item.quantity);
      }
    }
    return received;
  }

  /**
   * Posted-received totals in PO line units (UOM-normalized via the product
   * master). Use for all receipt-vs-remaining math; the raw-unit
   * getReceivedByProduct stays for display of as-received quantities.
   */
  async getReceivedByProductInPoUnits(po: PurchaseOrder): Promise<Map<string, number>> {
    const postedGRsSnap = await getDocs(
      query(
        collection(db, COLLECTIONS.GOODS_RECEIPTS),
        where('purchaseOrderId', '==', po.id),
        where('status', '==', 'posted'),
      ),
    );
    const raw: Array<{ productId: string; productName: string; quantity: number; unit: string }> = [];
    for (const snap of postedGRsSnap.docs) {
      for (const item of (snap.data() as GoodsReceipt).items ?? []) {
        raw.push({ productId: item.productId, productName: item.productName, quantity: item.quantity, unit: item.unit });
      }
    }
    const normalized = await this.convertItemsToPoUnits(po, raw);
    const received = new Map<string, number>();
    for (const item of normalized) {
      received.set(item.productId, (received.get(item.productId) ?? 0) + item.quantity);
    }
    return received;
  }

  /** Posted goods-receipt ids for a PO (the `received` and `returned` bases). */
  private async getPostedGoodsReceiptIdsForPo(purchaseOrderId: string): Promise<string[]> {
    const snap = await getDocs(
      query(
        collection(db, COLLECTIONS.GOODS_RECEIPTS),
        where('purchaseOrderId', '==', purchaseOrderId),
        where('status', '==', 'posted'),
      ),
    );
    return snap.docs.map((d) => d.id);
  }

  /**
   * Posted purchase returns taken against one goods receipt, with the journal
   * entry each one posted.
   *
   * Exposed because a purchase return's journal is keyed by the RETURN id, not
   * the receipt id, so a caller that needs the monetary credit a receipt has
   * already released cannot find it by receipt id alone. `getReturnedByProduct`
   * answers the same question in QUANTITY; this one answers it in VALUE, via
   * the entry the return actually posted.
   */
  async getPostedReturnsForGr(
    goodsReceiptId: string,
  ): Promise<Array<{ id: string; postedEntryId?: string }>> {
    const snap = await getDocs(
      query(
        collection(db, COLLECTIONS.PURCHASE_RETURNS),
        where('goodsReceiptId', '==', goodsReceiptId),
        where('status', '==', 'posted'),
      ),
    );
    return snap.docs.map((d) => {
      const data = d.data() as PurchaseReturn;
      return { id: d.id, postedEntryId: data.postedEntryId };
    });
  }

  /** Posted return lines for one GR, in that GR's line units. */
  private async getPostedReturnLinesForGr(
    goodsReceiptId: string,
  ): Promise<Array<{ productId: string; productName: string; quantity: number; unit: string }>> {
    const returnsSnap = await getDocs(
      query(
        collection(db, COLLECTIONS.PURCHASE_RETURNS),
        where('goodsReceiptId', '==', goodsReceiptId),
        where('status', '==', 'posted'),
      ),
    );
    const lines: Array<{ productId: string; productName: string; quantity: number; unit: string }> = [];
    for (const snap of returnsSnap.docs) {
      for (const item of (snap.data() as PurchaseReturn).items ?? []) {
        lines.push({
          productId: item.productId,
          productName: item.productName,
          quantity: item.quantity,
          unit: item.unit,
        });
      }
    }
    return lines;
  }

  /**
   * Posted-returned totals across the whole PO, in PO line units — the
   * `returned` term of `invoiceable = received − returned − already invoiced`.
   *
   * Returns are stored against a single GR and in that GR's line units
   * (`convertItemsToGrUnits`), so they are summed per GR and then normalised with
   * the SAME `convertItemsToPoUnits` the received side uses. Skipping that
   * normalisation would subtract box-quantities from each-quantities.
   *
   * PO-wide rather than per-GR because an invoice is raised against the PO, not
   * against one receipt: goods received on GR-1 and returned against GR-2 are
   * still a net claim on the same purchase order. Per-GR subtraction would let
   * a PO return up to the full received amount on EACH receipt.
   */
  async getReturnedByProductForPo(po: PurchaseOrder): Promise<Map<string, number>> {
    const grIds = await this.getPostedGoodsReceiptIdsForPo(po.id);
    const raw: Array<{ productId: string; productName: string; quantity: number; unit: string }> = [];
    for (const grId of grIds) {
      for (const line of await this.getPostedReturnLinesForGr(grId)) raw.push(line);
    }
    if (raw.length === 0) return new Map();
    const normalized = await this.convertItemsToPoUnits(po, raw);
    const returned = new Map<string, number>();
    for (const item of normalized) {
      returned.set(item.productId, (returned.get(item.productId) ?? 0) + item.quantity);
    }
    return returned;
  }

  /** Backorder snapshot: ordered vs posted-received vs remaining per PO line. */
  async getPurchaseOrderBackorder(purchaseOrderId: string): Promise<BackorderLine[]> {
    const po = await this.purchaseOrders.getById(purchaseOrderId);
    if (!po) throw new Error('Purchase order not found');
    const received = await this.getReceivedByProductInPoUnits(po);
    return po.items.map((line) => {
      const receivedQty = received.get(line.productId) ?? 0;
      return {
        productId: line.productId,
        productCode: line.productCode,
        productName: line.productName,
        unit: line.unit,
        orderedQty: line.quantity,
        receivedQty,
        remainingQty: Math.max(0, line.quantity - receivedQty),
      };
    });
  }

  /**
   * Enforce receipt-vs-remaining: cumulative (posted + incoming) received may
   * not exceed ordered * (1 + tolerance). Throws on unknown product,
   * non-positive quantity, or over-receipt beyond tolerance.
   */
  private assertReceiptWithinTolerance(
    po: PurchaseOrder,
    posted: Map<string, number>,
    incoming: GoodsReceipt['items'],
  ): void {
    const tolerancePct = po.overReceiptTolerancePct ?? 0;
    const orderedByProduct = new Map<string, number>();
    for (const line of po.items) {
      orderedByProduct.set(line.productId, (orderedByProduct.get(line.productId) ?? 0) + line.quantity);
    }
    for (const item of incoming) {
      if (!item.productId || !(item.quantity > 0)) {
        throw new Error(`Invalid receipt line for product ${item.productName ?? item.productId}: quantity must be positive`);
      }
      if (!orderedByProduct.has(item.productId)) {
        throw new Error(`Product ${item.productName ?? item.productId} is not on purchase order ${po.poNumber}`);
      }
      const orderedQty = orderedByProduct.get(item.productId) ?? 0;
      const cumulative = (posted.get(item.productId) ?? 0) + item.quantity;
      const allowed = orderedQty * (1 + tolerancePct / 100);
      if (cumulative - allowed > 1e-9) {
        throw new Error(
          `Over-receipt blocked for ${item.productName ?? item.productId}: ordered ${orderedQty}, already received ${posted.get(item.productId) ?? 0}, incoming ${item.quantity} exceeds allowed ${allowed} (tolerance ${tolerancePct}%)`,
        );
      }
    }
  }

  private static deriveReceiptLineTotals(items: LineItem[]): LineItem[] {
    return items.map((item, index) => {
      const quantity = item.quantity;
      const unitPrice = item.unitPrice;
      if (typeof quantity !== 'number' || !Number.isFinite(quantity)) {
        throw new Error(`Goods receipt line ${index + 1}: quantity must be a finite number`);
      }
      if (typeof unitPrice !== 'number' || !Number.isFinite(unitPrice)) {
        throw new Error(`Goods receipt line ${index + 1}: unit price must be a finite number`);
      }
      return { ...item, totalPrice: Math.round(quantity * unitPrice * 100) / 100 };
    });
  }

  private static assertReceiptLineTotals(items: LineItem[]): void {
    items.forEach((item, index) => {
      const expected = Math.round(item.quantity * item.unitPrice * 100) / 100;
      const submitted = item.totalPrice;
      if (typeof submitted !== 'number' || !Number.isFinite(submitted)) return;
      if (Math.abs(submitted - expected) > 0.01) {
        throw new Error(
          `Goods receipt line ${index + 1}: total price ${submitted} does not match quantity × unit price (expected ${expected})`,
        );
      }
    });
  }

  private static roundReceivedQuantity(value: number): number {
    return Math.round(value * 1e6) / 1e6;
  }

  private static receivedQuantityMap(byProduct: Map<string, number>): Record<string, number> {
    const out: Record<string, number> = {};
    for (const productId of [...byProduct.keys()].sort()) {
      const quantity = ProcurementService.roundReceivedQuantity(byProduct.get(productId) ?? 0);
      if (quantity !== 0) out[productId] = quantity;
    }
    return out;
  }

  private static receivedQuantityBaseline(
    po: Pick<PurchaseOrder, 'receivedByProduct'>,
    legacyRebuild: Map<string, number>,
  ): Map<string, number> {
    if (!po.receivedByProduct) return new Map(legacyRebuild);
    const base = new Map<string, number>();
    for (const [productId, quantity] of Object.entries(po.receivedByProduct)) {
      base.set(
        productId,
        ProcurementService.roundReceivedQuantity(
          typeof quantity === 'number' && Number.isFinite(quantity) ? quantity : 0,
        ),
      );
    }
    return base;
  }

  private static assertCumulativeReceivedWithinTolerance(
    po: PurchaseOrder,
    cumulative: Map<string, number>,
  ): void {
    const tolerancePct = po.overReceiptTolerancePct ?? 0;
    const orderedByProduct = new Map<string, number>();
    for (const line of po.items) {
      orderedByProduct.set(line.productId, (orderedByProduct.get(line.productId) ?? 0) + line.quantity);
    }
    for (const [productId, cumulativeQuantity] of cumulative) {
      const orderedQty = orderedByProduct.get(productId) ?? 0;
      if (orderedQty <= 0) {
        throw new Error(`Product ${productId} is not on purchase order ${po.poNumber}`);
      }
      const allowed = orderedQty * (1 + tolerancePct / 100);
      if (cumulativeQuantity - allowed > 1e-9) {
        throw new Error(
          `Over-receipt blocked for ${productId}: ordered ${orderedQty}, cumulative received ${cumulativeQuantity} exceeds allowed ${allowed} (tolerance ${tolerancePct}%)`,
        );
      }
    }
  }

  private async assertReceiptPricesMatchPo(po: PurchaseOrder, items: GoodsReceipt['items']): Promise<void> {
    const poLineByProduct = new Map<string, LineItem>();
    for (const line of po.items) {
      if (!poLineByProduct.has(line.productId)) poLineByProduct.set(line.productId, line);
    }
    const productById = new Map<string, Product>();
    for (const item of items) {
      const poLine = poLineByProduct.get(item.productId);
      if (!poLine) continue;
      const poUnit = poLine.unit;
      const expected = InventoryTransactionService.num(poLine.unitPrice);
      let expectedInItemUnit = expected;
      if (item.unit && poUnit && item.unit !== poUnit) {
        if (!productById.has(item.productId)) {
          const product = await this.products.getById(item.productId);
          if (product) productById.set(item.productId, product);
        }
        const product = productById.get(item.productId);
        if (!product) {
          throw new Error(
            `Cannot validate the receipt price for ${item.productName ?? item.productId}: product master not found`,
          );
        }
        expectedInItemUnit = expected * convertQuantity(product, 1, item.unit, poUnit);
      }
      const received = InventoryTransactionService.num(item.unitPrice);
      if (Math.abs(received - expectedInItemUnit) > 0.005) {
        throw new Error(
          `Receipt price mismatch for ${item.productName ?? item.productId}: received ${received} per ${item.unit}, but purchase order ${po.poNumber} allows ${expectedInItemUnit} per ${item.unit}`,
        );
      }
    }
  }

  /**
   * Allocate landed-cost charges across receipt lines. by_value splits
   * pro-rata of line totalPrice; by_quantity splits pro-rata of quantity
   * (approximate when lines mix UOMs). Returns per-product amounts rounded
   * to cents with the dust swept onto the largest line.
   */
  static allocateLandedCost(
    items: Array<{ productId: string; quantity: number; totalPrice: number }>,
    landedCosts: Array<{ amount: number }>,
    method: 'by_value' | 'by_quantity' = 'by_value',
  ): Map<string, number> {
    const result = new Map<string, number>();
    for (const item of items) result.set(item.productId, 0);
    const total = landedCosts.reduce((s, c) => s + c.amount, 0);
    if (!(total > 0)) return result;
    const weights = items.map((item) => (method === 'by_value' ? item.totalPrice : item.quantity));
    const weightTotal = weights.reduce((s, w) => s + w, 0);
    if (!(weightTotal > 0)) throw new Error('Cannot allocate landed cost: receipt lines have no value/quantity');
    let assigned = 0;
    let largestIdx = 0;
    const shares = items.map((_item, i) => {
      if (weights[i]! > (weights[largestIdx] ?? 0)) largestIdx = i;
      const share = Math.round((total * weights[i]!) / weightTotal * 100) / 100;
      assigned = Math.round((assigned + share) * 100) / 100;
      return share;
    });
    shares[largestIdx] = Math.round((shares[largestIdx]! + (total - assigned)) * 100) / 100;
    items.forEach((item, i) => {
      result.set(item.productId, (result.get(item.productId) ?? 0) + shares[i]!);
    });
    return result;
  }

  /**
   * Loaded unit cost for a product on a posted GR: line price plus the
   * frozen landed-cost share. Legacy GRs without `landedAllocation`
   * fall back to the plain line unit price.
   */
  static landedUnitCost(
    gr: Pick<GoodsReceipt, 'items' | 'landedAllocation'>,
    productId: string,
    fallbackUnitPrice: number,
  ): number {
    let qty = 0;
    let value = 0;
    for (const line of gr.items ?? []) {
      if (line.productId !== productId) continue;
      qty += line.quantity;
      value += line.totalPrice;
    }
    if (!(qty > 0)) return fallbackUnitPrice;
    const share = (gr.landedAllocation ?? []).find((a) => a.productId === productId)?.amount ?? 0;
    return Math.round(((value + share) / qty) * 10000) / 10000;
  }

  /** Short-close a sent/partially-received PO: remaining backorders are cancelled. */
  async shortClosePurchaseOrder(id: string, reason: string): Promise<void> {
    const po = await this.purchaseOrders.getById(id);
    if (!po) throw new Error('Purchase order not found');
    if (!reason?.trim()) throw new Error('A short-close reason is required');
    if (po.status !== 'sent' && po.status !== 'partially_received') {
      throw new Error('Only sent or partially received purchase orders can be short-closed');
    }
    if (po.shortClosed) throw new Error('Purchase order is already short-closed');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PURCHASE_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as PurchaseOrder | undefined;
        if (!data) throw new Error('Purchase order not found');
        if (data.status !== 'sent' && data.status !== 'partially_received') {
          throw new Error('Only sent or partially received purchase orders can be short-closed');
        }
        if ((data as PurchaseOrder).shortClosed) throw new Error('Purchase order is already short-closed');
        ctx.update(ref, {
          status: 'completed',
          shortClosed: true,
          shortCloseReason: reason.trim(),
          shortClosedAt: Timestamp.now(),
          shortClosedBy: ctx.userId,
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'PO_SHORT_CLOSED',
        resource: COLLECTIONS.PURCHASE_ORDERS,
        resourceId: id,
        metadata: { poNumber: po.poNumber, reason: reason.trim() },
      },
    });
  }

  async createGoodsReceipt(data: GoodsReceiptCreate): Promise<GoodsReceipt> {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    if (!data.items || data.items.length === 0) {
      throw new Error('Goods receipt must contain at least one line');
    }
    const landedCosts = data.landedCosts ?? [];
    for (const charge of landedCosts) {
      if (!['freight', 'customs', 'insurance', 'other'].includes(charge.type)) {
        throw new Error(`Invalid landed cost type: ${charge.type}`);
      }
      if (!(charge.amount >= 0)) throw new Error('Landed cost amounts must be non-negative');
    }
    if (data.landedCostAllocation && !['by_value', 'by_quantity'].includes(data.landedCostAllocation)) {
      throw new Error(`Invalid landed cost allocation: ${data.landedCostAllocation}`);
    }

    const grNumber = await documentNumberService.next('GR');
    return runBusinessTransaction({
      operation: async (ctx) => {
        const poRef = ctx.docRef(COLLECTIONS.PURCHASE_ORDERS, data.purchaseOrderId);
        const poSnap = await ctx.get(poRef);
        if (!poSnap.exists()) throw new Error('Purchase order not found');
        const po = { ...(poSnap.data() as PurchaseOrder), id: poSnap.id };
        if (po.status !== 'sent' && po.status !== 'partially_received') {
          throw new Error('Goods receipt can only be created against a sent purchase order');
        }
        if (po.shortClosed) {
          throw new Error('Purchase order was short-closed; no further goods receipts can be created');
        }

        if (data.warehouseId) {
          await assertParentExists(ctx, COLLECTIONS.WAREHOUSES, data.warehouseId, 'Warehouse');
        }

        const posted = await this.getReceivedByProductInPoUnits(po);
        // Traceability (G01/G02): per-line lot/serial/expiry is optional. Trim
        // strings, drop empties (Firestore rejects undefined values), and coerce
        // a form-boundary YYYY-MM-DD string into a Date (StockLot.expiryDate type).
        const items: LineItem[] = data.items.map((it) => {
          const out: LineItem = { ...it };
          const lot = it.lotNumber?.trim();
          if (lot) out.lotNumber = lot; else delete out.lotNumber;
          const serial = it.serialNumber?.trim();
          if (serial) out.serialNumber = serial; else delete out.serialNumber;
          const rawExpiry: unknown = it.expiryDate;
          if (rawExpiry instanceof Date) {
            out.expiryDate = rawExpiry;
          } else if (typeof rawExpiry === 'string' && rawExpiry.trim() !== '') {
            const parsed = new Date(rawExpiry.trim());
            if (Number.isNaN(parsed.getTime())) {
              throw new Error(`Invalid expiry date for product ${it.productName ?? it.productId}`);
            }
            out.expiryDate = parsed;
          } else {
            delete out.expiryDate;
          }
          return out;
        });
        ProcurementService.assertReceiptLineTotals(items);
        const pricedItems = ProcurementService.deriveReceiptLineTotals(items);
        this.assertReceiptWithinTolerance(po, posted, await this.convertItemsToPoUnits(po, pricedItems));
        await this.assertReceiptPricesMatchPo(po, pricedItems);

        const ref = doc(ctx.collectionRef(COLLECTIONS.GOODS_RECEIPTS));
        const docData = {
          ...data,
          items: pricedItems,
          landedCosts,
          landedCostAllocation: data.landedCostAllocation ?? (landedCosts.length > 0 ? 'by_value' : undefined),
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
    const stored = await this.goodsReceipts.getById(id);
    if (!stored) throw new Error('Goods receipt not found');
    if (stored.status !== 'draft') throw new Error('Only draft goods receipts can be posted');
    const gr: GoodsReceipt = { ...stored, items: ProcurementService.deriveReceiptLineTotals(stored.items) };

    const po = await this.purchaseOrders.getById(gr.purchaseOrderId);
    if (!po) throw new Error('Associated purchase order not found');

    // Get supplier for journal entry
    const supplier = await this.suppliers.getById(po.supplierId);
    if (!supplier) throw new Error('Supplier not found');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);
    // The ACCOUNTING_POST gate postEntry previously enforced is now enforced
    // here, since the posting happens inline in this transaction.
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    // Quality gate (additive): an open NCR linked to this GR means QA flagged
    // these exact goods — posting would book them as good stock. Runs outside
    // the transaction (queries can't run inside one on the client SDK).
    const blockingNcrs = await qualityService.getOpenNcrsForGr(id);
    if (blockingNcrs.length > 0) {
      throw new Error(
        `لا يمكن ترحيل الاستلام: يوجد ${blockingNcrs.length} تقرير عدم مطابقة مفتوح مرتبط بهذا الاستلام (${blockingNcrs.map((n) => n.ncrNumber).join('، ')})`,
      );
    }

    const aggregatedItems = InventoryTransactionService.aggregateByProduct(
      gr.items,
      (item) => item.quantity,
      (item, quantity) => ({ ...item, quantity }),
    );
    const inspectionPlans = new Map<string, Awaited<ReturnType<typeof inspectionPlanService.getPlanForProduct>>>();
    for (const productId of new Set(gr.items.map((item) => item.productId))) {
      inspectionPlans.set(productId, await inspectionPlanService.getPlanForProduct(productId, 'incoming'));
    }
    // t1: serials and lots are unit identities that must never reach a
    // warehouse unclassified. A line carrying either, on a product with NO
    // incoming inspection plan, would create qualityStatus 'pending' stock
    // that no inspection can pass and delivery can never release.
    // Refuse the post instead of stranding the units forever. Non-controlled
    // lines are untouched: a product with no plan may still be received in
    // bulk without a lot or a serial.
    const uncontrolledWithoutPlan = gr.items.filter(
      (item) => Boolean(item.lotNumber || item.serialNumber) && !inspectionPlans.get(item.productId),
    );
    if (uncontrolledWithoutPlan.length > 0) {
      throw new Error(
        'لا يمكن ترحيل الاستلام: لا توجد خطة فحص استلام للمنتجات التالية، ومع ذلك تحمل سطورها أرقاماً تسلسلية أو أرقام أطواف: ' +
        uncontrolledWithoutPlan.map((item) => item.productName ?? item.productId).join('، ') +
        '. أنشئ خطة فحص استلام لهذه الأصناف أو استلامها دون أرقام تسلسلية أو أطواف.',
      );
    }
    const qualityHoldByProduct = new Map<string, number>();
    for (const item of gr.items) {
      const controlled = Boolean(item.lotNumber || item.serialNumber);
      const plan = inspectionPlans.get(item.productId);
      if (!controlled || !plan) continue;
      qualityHoldByProduct.set(item.productId, (qualityHoldByProduct.get(item.productId) ?? 0) + item.quantity);
    }
    const preFetched = await Promise.all(
      aggregatedItems.map(async (item) => {
        const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(item.productId, gr.warehouseId);
        return { ...item, stockLevelId, qualityHoldQuantity: qualityHoldByProduct.get(item.productId) ?? 0 };
      }),
    );
    const lotTraceMap = new Map<string, { lotNumber: string; productId: string; productName: string; productCode: string; warehouseId: string; unit: string; expiryDate?: Date; quantity: number; qualityHoldQuantity: number }>();
    const serialTraceMap = new Map<string, { serialNumber: string; productId: string; productName: string; productCode: string; warehouseId: string; lotNumber?: string; expiryDate?: Date; qualityHoldQuantity: number }>();
    for (const item of gr.items) {
      if (item.lotNumber) {
        const key = `${item.productId}|${gr.warehouseId}|${item.lotNumber}`;
        const current = lotTraceMap.get(key);
        lotTraceMap.set(key, {
          lotNumber: item.lotNumber,
          productId: item.productId,
          productName: item.productName,
          productCode: item.productCode,
          warehouseId: gr.warehouseId,
          unit: item.unit,
          // `LineItem.expiryDate` is a stored-date union (written as Date,
          // read as Timestamp); this trace map is consumed as a Date.
          expiryDate: item.expiryDate
            ? (item.expiryDate instanceof Date ? item.expiryDate : item.expiryDate.toDate())
            : current?.expiryDate,
          quantity: (current?.quantity ?? 0) + item.quantity,
          qualityHoldQuantity: (current?.qualityHoldQuantity ?? 0) + (item.lotNumber && inspectionPlans.get(item.productId) ? item.quantity : 0),
        });
      }
      if (item.serialNumber) {
        const key = item.serialNumber;
        if (serialTraceMap.has(key)) throw new Error(`Serial number ${key} appears more than once on the goods receipt`);
        serialTraceMap.set(key, {
          serialNumber: item.serialNumber,
          productId: item.productId,
          productName: item.productName,
          productCode: item.productCode,
          warehouseId: gr.warehouseId,
          lotNumber: item.lotNumber,
          // Same stored-date union as above; the map is consumed as a Date.
          expiryDate: item.expiryDate
            ? (item.expiryDate instanceof Date ? item.expiryDate : item.expiryDate.toDate())
            : undefined,
          qualityHoldQuantity: inspectionPlans.get(item.productId) ? 1 : 0,
        });
      }
    }
    const lotTracePrefetched = await Promise.all(
      [...lotTraceMap.values()].map(async (allocation) => ({
        allocation,
        existing: await lotService.getStockLot(allocation.lotNumber, allocation.productId, allocation.warehouseId),
      })),
    );
    const serialTracePrefetched = await Promise.all(
      [...serialTraceMap.values()].map(async (allocation) => ({
        allocation,
        existing: await serialNumberService.getSerialNumber(allocation.serialNumber),
      })),
    );

    const postedRebuildBaseline = await this.getReceivedByProductInPoUnits(po);
    const incomingByProduct = new Map<string, number>();
    for (const item of await this.convertItemsToPoUnits(po, gr.items)) {
      const productId = item.productId;
      incomingByProduct.set(
        productId,
        ProcurementService.roundReceivedQuantity((incomingByProduct.get(productId) ?? 0) + item.quantity),
      );
    }
    const preflightCumulative = ProcurementService.receivedQuantityBaseline(po, postedRebuildBaseline);
    for (const [productId, quantity] of incomingByProduct) {
      preflightCumulative.set(
        productId,
        ProcurementService.roundReceivedQuantity((preflightCumulative.get(productId) ?? 0) + quantity),
      );
    }
    ProcurementService.assertCumulativeReceivedWithinTolerance(po, preflightCumulative);

    await this.assertReceiptPricesMatchPo(po, gr.items);

    // Pre-fetch the entry number, resolve the posting period, and resolve the
    // journal entry OUTSIDE the transaction: documentNumberService runs its
    // own transaction and the handler reads accounts/settings
    // non-transactionally — neither can run inside the pending transaction.
    // The GR entry date is "now", matching the previous emit path.
    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }

    const entryDate = new Date();
    const entryNumber = await documentNumberService.next('JE');
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    // Landed costs load inventory value: allocate once here (same math is
    // frozen onto the GR at posting for later returns).
    const landedAllocation = ProcurementService.allocateLandedCost(
      gr.items,
      gr.landedCosts ?? [],
      gr.landedCostAllocation ?? 'by_value',
    );
    const landedTotal = [...landedAllocation.values()].reduce((s, v) => s + v, 0);
    // Split each product's share across its lines pro-rata by line value
    // (duplicate product lines must not double-count the share).
    const lineTotals = gr.items.map((l) => l.totalPrice);
    const productTotals = new Map<string, number>();
    for (const item of gr.items) {
      productTotals.set(item.productId, (productTotals.get(item.productId) ?? 0) + item.totalPrice);
    }
    const loadedLines = gr.items.map((item, idx) => {
      const share = landedAllocation.get(item.productId) ?? 0;
      const lineShare = share > 0 && (productTotals.get(item.productId) ?? 0) > 0
        ? Math.round((share * lineTotals[idx]!) / productTotals.get(item.productId)! * 100) / 100
        : 0;
      // Dust from per-line rounding returns to the first line of the product.
      const loaded = Math.round((item.totalPrice + lineShare) * 100) / 100;
      return {
        productId: item.productId,
        productCode: item.productCode,
        productName: item.productName,
        quantity: item.quantity,
        unitCost: item.quantity > 0 ? Math.round((loaded / item.quantity) * 10000) / 10000 : item.unitPrice,
        totalCost: loaded,
      };
    });
    // Reconcile rounding dust so JE inventory equals lines + landed exactly.
    const loadedSum = loadedLines.reduce((s, l) => s + l.totalCost, 0);
    const linesSum = gr.items.reduce((s, l) => s + l.totalPrice, 0);
    const dust = Math.round((linesSum + landedTotal - loadedSum) * 100) / 100;
    if (Math.abs(dust) > 0.0001 && loadedLines.length > 0) {
      loadedLines[0]!.totalCost = Math.round((loadedLines[0]!.totalCost + dust) * 100) / 100;
    }
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'PURCHASE_RECEIPT',
      sourceDocumentId: id,
      sourceModule: 'procurement',
      description: `استلام بضائع ${gr.grNumber} - ${supplier.name}${landedTotal > 0 ? ` (شامل التكاليف الإضافية ${landedTotal})` : ''}`,
      entryDate,
      data: {
        grNumber: gr.grNumber,
        grId: id,
        warehouseId: gr.warehouseId,
        supplierId: po.supplierId,
        supplierName: supplier.name,
        items: loadedLines,
        costCenterId: po.costCenterId,
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this goods receipt.',
        'autoPostDisabledOrAccountMissing',
      );
    }

    // The goods-receipt journal lines (Dr Inventory / Cr AP) come from the
    // AccountingEventHandler's resolveEntry — the single source of truth for
    // posting logic. Balance upserts need the resolved Account objects and the
    // per-item stock validation needs the negative-stock allowance, both of
    // which are configuration reads done here (before the transaction).
    const supplierLines: JournalLine[] = resolved.lines.map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
    }));
    const accountIds = [...new Set(supplierLines.map((l) => l.accountId))];
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));
    const allowNegativeStock = await InventoryTransactionService.resolveNegativeStockAllowed(gr.warehouseId);

    await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase — every read happens before any write (the real SDK
        // enforces read-before-write inside a transaction).
        // Re-read inside the transaction to prevent posting against a
        // concurrently completed/cancelled PO (rules also enforce transitions).
        const poRef = ctx.docRef(COLLECTIONS.PURCHASE_ORDERS, gr.purchaseOrderId);
        const poSnap = await ctx.get(poRef);
        const currentPo = poSnap.data() as PurchaseOrder | undefined;
        if (!currentPo) throw new Error('Associated purchase order not found');
        if (currentPo.status !== 'sent' && currentPo.status !== 'partially_received') {
          throw new Error('Goods receipt can only be posted against a sent purchase order');
        }
        if (currentPo.shortClosed) {
          throw new Error('Purchase order was short-closed; this goods receipt can no longer be posted');
        }

        const baseReceived = ProcurementService.receivedQuantityBaseline(currentPo, postedRebuildBaseline);
        const cumulativeReceived = new Map(baseReceived);
        for (const [productId, quantity] of incomingByProduct) {
          cumulativeReceived.set(
            productId,
            ProcurementService.roundReceivedQuantity((cumulativeReceived.get(productId) ?? 0) + quantity),
          );
        }
        ProcurementService.assertCumulativeReceivedWithinTolerance(currentPo, cumulativeReceived);

        const grRef = ctx.docRef(COLLECTIONS.GOODS_RECEIPTS, id);
        const grSnap = await ctx.get(grRef);
        if (grSnap.data()?.status !== 'draft') throw new Error('Only draft goods receipts can be posted');

        // Period race: re-validate inside the transaction before any write.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);

        // Pre-read every affected stock level so the inventory phase below is
        // writes-only (ensureAndUpdateStock reads inside the txn; here the
        // same math is applied against the pre-fetched snapshot).
        const stockReads = await Promise.all(
          preFetched.map(async (item) => {
            const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId);
            const snap = await ctx.get(ref);
            return { item, ref, data: snap.data() as StockLevel | undefined };
          }),
        );
        const lotTraceReads = await Promise.all(
          lotTracePrefetched.map(async ({ allocation, existing }) => ({
            allocation,
            ref: existing
              ? ctx.docRef(COLLECTIONS.STOCK_LOTS, existing.id)
              : doc(ctx.collectionRef(COLLECTIONS.STOCK_LOTS)),
            snap: existing
              ? await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LOTS, existing.id))
              : null,
          })),
        );
        const serialTraceReads = await Promise.all(
          serialTracePrefetched.map(async ({ allocation, existing }) => ({
            allocation,
            ref: existing
              ? ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, existing.id)
              : doc(ctx.collectionRef(COLLECTIONS.SERIAL_NUMBERS)),
            snap: existing
              ? await ctx.get(ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, existing.id))
              : null,
          })),
        );

        // Upsert the journal's account balances within the same transaction —
        // it runs its own read-then-write phase, so it must come AFTER all
        // other reads and BEFORE the first write.
        const supplierAccountIds = [...new Set(supplierLines.map((l) => l.accountId))];
        await resolvePostingAccounts(supplierAccountIds, (aid) => accountingService.getById(aid), 'goods receipt posting');
        await accountBalanceService.upsertBalances(period.id, supplierLines, accounts, ctx);

        // Post the goods-receipt journal (Dr Inventory / Cr AP) inline.
        const grJournalAccountIds = [...new Set(supplierLines.map((l) => l.accountId))];
        await resolvePostingAccounts(grJournalAccountIds, (aid) => accountingService.getById(aid), 'goods receipt journal posting');
        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          sourceModule: 'procurement',
          sourceDocumentId: id,
          sourceDocumentType: 'purchase_receipt',
          description: `استلام بضائع ${gr.grNumber} - ${supplier.name}`,
          currency: resolved.currency,
          lines: supplierLines,
          totalDebit: supplierLines.reduce((s, l) => s + l.debit, 0),
          totalCredit: supplierLines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        // WRITE phase — inventory: validate + update/create stock level, then
        // record the movement (each is a pure write against the pre-read data).
         for (const { item, ref, data } of stockReads) {
           const qualityHoldQuantity = item.qualityHoldQuantity;
           if (!data) {
             ctx.set(ref, {
               productId: item.productId,
               warehouseId: gr.warehouseId,
               productName: item.productName,
               productCode: item.productCode,
               quantity: item.quantity,
               reservedQuantity: 0,
               availableQuantity: item.quantity - qualityHoldQuantity,
               quarantinedQuantity: qualityHoldQuantity,
               blockedQuantity: 0,
               minimumStockLevel: 0,
               ...(qualityHoldQuantity > 0 ? { holdReason: 'Incoming quality inspection pending' } : {}),
             });
           } else {
             const newQuantity = (data.quantity ?? 0) + item.quantity;
             const reservedNow = InventoryTransactionService.num(data.reservedQuantity);
             const quarantinedNow = InventoryTransactionService.num(data.quarantinedQuantity);
             const blockedNow = InventoryTransactionService.num(data.blockedQuantity);
             const nextQuarantined = quarantinedNow + qualityHoldQuantity;
             const availableNow = typeof data.availableQuantity === 'number'
               ? data.availableQuantity
               : (data.quantity ?? 0) - reservedNow - quarantinedNow - blockedNow;

             if (item.quantity < 0 && !allowNegativeStock && availableNow < -item.quantity) {
               throw new Error(
                 `Insufficient unreserved stock for product ${item.productName ?? item.productId}: have ${availableNow} available, need ${-item.quantity}`,
               );
             }
             if (!allowNegativeStock && newQuantity < 0) {
               throw new Error(
                 `Stock quantity cannot be negative for product ${item.productName ?? item.productId}. Current: ${data.quantity}, delta: ${item.quantity}`,
               );
             }
             ctx.update(ref, {
               quantity: newQuantity,
               availableQuantity: newQuantity - reservedNow - nextQuarantined - blockedNow,
               quarantinedQuantity: nextQuarantined,
               ...(qualityHoldQuantity > 0 ? { holdReason: 'Incoming quality inspection pending' } : {}),
             });
           }
         }

        for (const { allocation, ref, snap } of lotTraceReads) {
          const existing = snap?.data() as {
            productId?: string;
            warehouseId?: string;
            quantity?: number;
             reservedQuantity?: number;
             quarantinedQuantity?: number;
             availableQuantity?: number;
             status?: string;
             qualityStatus?: string;
           } | undefined;
           if (existing && (existing.productId !== allocation.productId || existing.warehouseId !== allocation.warehouseId)) {
             throw new Error(`Lot ${allocation.lotNumber} already belongs to another product or warehouse`);
           }
           const quantity = (existing?.quantity ?? 0) + allocation.quantity;
           const reservedQuantity = InventoryTransactionService.num(existing?.reservedQuantity);
           const quarantinedQuantity = InventoryTransactionService.num(existing?.quarantinedQuantity) + allocation.qualityHoldQuantity;
           const availableQuantity = quantity - reservedQuantity - quarantinedQuantity;
           if (snap) {
             ctx.update(ref, {
               quantity,
               availableQuantity,
               quarantinedQuantity,
               ...(allocation.qualityHoldQuantity > 0 ? { status: 'quarantine', qualityStatus: 'pending' } : {}),
             });
           } else {
             ctx.set(ref, {
               lotNumber: allocation.lotNumber,
               productId: allocation.productId,
               warehouseId: allocation.warehouseId,
               productName: allocation.productName,
               productCode: allocation.productCode,
               quantity: allocation.quantity,
               reservedQuantity: 0,
               quarantinedQuantity: allocation.qualityHoldQuantity,
               availableQuantity: allocation.quantity - allocation.qualityHoldQuantity,
               unitOfMeasure: allocation.unit,
               ...(allocation.expiryDate ? { expiryDate: allocation.expiryDate } : {}),
               receivedDate: Timestamp.now(),
               supplierId: po.supplierId,
               status: allocation.qualityHoldQuantity > 0 ? 'quarantine' : 'active',
               qualityStatus: 'pending',
             });
           }
        }
        for (const { allocation, ref, snap } of serialTraceReads) {
          if (snap) throw new Error(`Serial number ${allocation.serialNumber} already exists`);
          ctx.set(ref, {
            serialNumber: allocation.serialNumber,
            productId: allocation.productId,
            warehouseId: allocation.warehouseId,
            productName: allocation.productName,
            productCode: allocation.productCode,
            ...(allocation.lotNumber ? { lotNumber: allocation.lotNumber } : {}),
            ...(allocation.expiryDate ? { expiryDate: allocation.expiryDate } : {}),
             status: 'in_stock',
             qualityStatus: 'pending',
          });
        }

        for (const item of gr.items) {
          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: gr.warehouseId,
            movementType: 'in',
            quantity: item.quantity,
            referenceType: 'goods_receipt',
            referenceId: id,
            notes: `استلام بضائع ${gr.grNumber} لأمر شراء ${po.poNumber}`,
          });
        }

        const orderedByProduct = new Map<string, number>();
        for (const item of currentPo.items) {
          orderedByProduct.set(item.productId, (orderedByProduct.get(item.productId) ?? 0) + item.quantity);
        }
        const allProductsReceived = [...orderedByProduct.entries()].every(
          ([productId, orderedQty]) => (cumulativeReceived.get(productId) ?? 0) >= orderedQty,
        );
        const newPoStatus = allProductsReceived ? 'completed' : 'partially_received';

        ctx.update(poRef, {
          status: newPoStatus,
          receivedByProduct: ProcurementService.receivedQuantityMap(cumulativeReceived),
          updatedAt: serverTimestamp(),
        });
        ctx.update(grRef, {
          status: 'posted',
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          items: gr.items,
          landedAllocation: [...landedAllocation.entries()].map(([productId, amount]) => ({ productId, amount })),
          updatedAt: serverTimestamp(),
        });

        ctx.addAuditEntry('GOODS_RECEIPT_POSTED', COLLECTIONS.GOODS_RECEIPTS, id, {
          grNumber: gr.grNumber,
          purchaseOrderId: gr.purchaseOrderId,
          items: gr.items,
          inventoryUpdated: true,
        });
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

    // Fan out: receiving team sees every posted GR (stock has moved).
    await notifyUsers({
      permissions: [Permissions.INVENTORY_WRITE],
      title: 'تم ترحيل استلام بضائع',
      message: `تم ترحيل استلام البضائع ${gr.grNumber} وتحديث المخزون.`,
      type: 'info',
      link: '/procurement/goods-receipts',
    });

    // Failures here are collected rather than swallowed per-item. The goods
    // receipt itself is already committed at this point (stock, journal entry
    // and PO status are written in one transaction further up), so throwing
    // would be wrong — the user would see a failure for an operation that
    // actually succeeded. But logging to the console is not enough either:
    // material arrives, moves into stock, and is never inspected, with nobody
    // told. A received batch with a required incoming inspection and no
    // inspection record is a traceability gap, so it is reported explicitly.
    const inspectionFailures: Array<{ productId: string; reason: string }> = [];

    for (const item of gr.items) {
      try {
        const plan = inspectionPlans.get(item.productId);
        if (!plan) continue;
        const inspectedQuantity = InspectionPlanService.sampledQuantity(plan, item.quantity);
        const qualityHoldQuantity = item.lotNumber || item.serialNumber ? item.quantity : 0;
        await qualityService.createInspection({
          inspectionType: 'incoming',
          referenceType: 'purchase_receipt',
          referenceId: id,
          productId: item.productId,
          productCode: item.productCode,
          productName: item.productName,
          lotNumber: item.lotNumber,
          serialNumber: item.serialNumber,
          warehouseId: gr.warehouseId,
          inspectorId: gr.receivedBy,
          inspectorName: supplier.name,
          scheduledDate: new Date(),
          checks: plan.checks.map((c) => ({
            parameter: c.parameter,
            expectedValue: c.expectedValue ?? '',
            unit: c.unit,
            toleranceLower: c.toleranceLower,
            toleranceUpper: c.toleranceUpper,
          })),
          inspectedQuantity,
          qualityHoldQuantity,
          notes: `أُنشئ تلقائياً من الاستلام ${gr.grNumber} عبر خطة ${plan.planNumber}`,
        });
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        inspectionFailures.push({ productId: item.productId, reason });
        console.error('Auto incoming inspection skipped for', item.productId, e);
      }
    }

    if (inspectionFailures.length > 0) {
      surfaceWarning({
        title: 'تعذّر إنشاء بعض فحوصات الاستلام',
        description:
          `تم ترحيل الاستلام بنجاح، لكن تعذّر إنشاء ${inspectionFailures.length} من فحوصات `
          + `الاستلام الآلية. راجع فحص الاستلام يدويًا لهذه الأصناف. السبب: `
          + inspectionFailures[0]!.reason,
      });
    }
  }

  async cancelGoodsReceipt(id: string, reason?: string): Promise<void> {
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

        ctx.update(ref, {
          status: 'cancelled',
          ...(reason !== undefined ? { cancelReason: reason } : {}),
          cancelledBy: ctx.userId,
          cancelledAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'GOODS_RECEIPT_CANCELLED',
        resource: COLLECTIONS.GOODS_RECEIPTS,
        resourceId: id,
        metadata: { grNumber: gr.grNumber },
      },
    });
  }

  /** Posted-return totals per product for one GR (returnable = received − returned). */
  async getReturnedByProduct(goodsReceiptId: string): Promise<Map<string, number>> {
    const returnsSnap = await getDocs(
      query(
        collection(db, COLLECTIONS.PURCHASE_RETURNS),
        where('goodsReceiptId', '==', goodsReceiptId),
        where('status', '==', 'posted'),
      ),
    );
    const returned = new Map<string, number>();
    for (const snap of returnsSnap.docs) {
      for (const item of (snap.data() as PurchaseReturn).items ?? []) {
        returned.set(item.productId, (returned.get(item.productId) ?? 0) + item.quantity);
      }
    }
    return returned;
  }

  /** Convert return lines into the GR line unit for the same product. */
  private async convertItemsToGrUnits<T extends { productId: string; productName?: string; quantity: number; unit: string }>(
    gr: GoodsReceipt,
    items: T[],
  ): Promise<T[]> {
    const grUnitByProduct = new Map<string, string>();
    for (const line of gr.items) {
      if (!grUnitByProduct.has(line.productId)) grUnitByProduct.set(line.productId, line.unit);
    }
    const productIds = [...new Set(items.map((i) => i.productId))];
    const fetched = await Promise.all(productIds.map((pid) => this.products.getById(pid)));
    const productById = new Map(fetched.filter((p): p is Product => !!p).map((p) => [p.id, p]));
    return items.map((item) => {
      const grUnit = grUnitByProduct.get(item.productId);
      if (!grUnit || grUnit === item.unit) return item;
      const product = productById.get(item.productId);
      if (!product) {
        throw new Error(`Cannot convert unit '${item.unit}' to '${grUnit}' for ${item.productName ?? item.productId}: product master not found`);
      }
      return { ...item, quantity: convertQuantity(product, item.quantity, item.unit, grUnit), unit: grUnit };
    });
  }

  private assertReturnWithinReceived(
    gr: GoodsReceipt,
    alreadyReturned: Map<string, number>,
    incoming: PurchaseReturn['items'],
  ): void {
    const receivedByProduct = new Map<string, number>();
    for (const line of gr.items) {
      receivedByProduct.set(line.productId, (receivedByProduct.get(line.productId) ?? 0) + line.quantity);
    }
    for (const item of incoming) {
      if (!item.productId || !(item.quantity > 0)) {
        throw new Error(`Invalid return line for product ${item.productName ?? item.productId}: quantity must be positive`);
      }
      const receivedQty = receivedByProduct.get(item.productId) ?? 0;
      if (receivedQty <= 0) {
        throw new Error(`Product ${item.productName ?? item.productId} was not received on ${gr.grNumber}`);
      }
      const cumulative = (alreadyReturned.get(item.productId) ?? 0) + item.quantity;
      if (cumulative - receivedQty > 1e-9) {
        throw new Error(
          `Return exceeds received quantity for ${item.productName ?? item.productId}: received ${receivedQty}, already returned ${alreadyReturned.get(item.productId) ?? 0}, incoming ${item.quantity}`,
        );
      }
    }
  }

  async createPurchaseReturn(data: PurchaseReturnCreate): Promise<PurchaseReturn> {
    const po = await this.purchaseOrders.getById(data.purchaseOrderId);
    if (!po) throw new Error('Purchase order not found');
    const gr = await this.goodsReceipts.getById(data.goodsReceiptId);
    if (!gr) throw new Error('Goods receipt not found');
    if (gr.status !== 'posted') throw new Error('Purchase returns can only be created against a posted goods receipt');
    if (gr.purchaseOrderId !== data.purchaseOrderId) {
      throw new Error('Goods receipt does not belong to the given purchase order');
    }
    if (!data.reason?.trim()) throw new Error('A return reason is required');
    if (!data.items || data.items.length === 0) throw new Error('Purchase return must contain at least one line');
    if (data.items.some((item) => item.serialNumber)) {
      throw new Error('Purchase-return serial allocations are not supported; return the serial identity and lot explicitly through an approved inventory workflow');
    }
    for (const item of data.items) {
      const receivedTrace = gr.items.some((received) => received.productId === item.productId && received.lotNumber);
      if (receivedTrace && !item.lotNumber) {
        throw new Error(`Purchase return for lot-controlled product ${item.productName ?? item.productId} must specify lotNumber`);
      }
    }

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const alreadyReturned = await this.getReturnedByProduct(data.goodsReceiptId);
    this.assertReturnWithinReceived(gr, alreadyReturned, await this.convertItemsToGrUnits(gr, data.items));

    // Optional NCR link: must be open and raised against this same GR.
    let ncrNumber: string | undefined;
    if (data.ncrId) {
      const ncr = await qualityService.getNcrById(data.ncrId);
      if (!ncr) throw new Error('Linked NCR not found');
      if (ncr.status === 'closed' || ncr.status === 'cancelled') throw new Error(`Linked NCR ${ncr.ncrNumber} is not open`);
      if (ncr.goodsReceiptId && ncr.goodsReceiptId !== data.goodsReceiptId) {
        throw new Error(`Linked NCR ${ncr.ncrNumber} belongs to a different goods receipt`);
      }
      ncrNumber = ncr.ncrNumber;
    }

    const returnNumber = await documentNumberService.next('PRT');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.PURCHASE_RETURNS));
        const docData = {
          ...data,
          reason: data.reason.trim(),
          returnNumber,
          supplierId: po.supplierId,
          ncrNumber,
          status: 'draft' as const,
          returnedBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as PurchaseReturn;
      },
      audit: {
        action: 'PURCHASE_RETURN_CREATED',
        resource: COLLECTIONS.PURCHASE_RETURNS,
        resourceId: (r) => r.id,
        metadata: { returnNumber, goodsReceiptId: data.goodsReceiptId, ncrId: data.ncrId },
      },
    });
  }

  /** Posted purchase returns linked to one NCR (traceability from quality). */
  async getPurchaseReturnsForNcr(ncrId: string): Promise<PurchaseReturn[]> {
    return this.purchaseReturns.query({
      constraints: [where('ncrId', '==', ncrId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
  }

  async postPurchaseReturn(id: string): Promise<void> {
    const ret = await this.purchaseReturns.getById(id);
    if (!ret) throw new Error('Purchase return not found');
    if (ret.status !== 'draft') throw new Error('Only draft purchase returns can be posted');

    const po = await this.purchaseOrders.getById(ret.purchaseOrderId);
    if (!po) throw new Error('Associated purchase order not found');
    const gr = await this.goodsReceipts.getById(ret.goodsReceiptId);
    if (!gr) throw new Error('Associated goods receipt not found');
    if (gr.status !== 'posted') throw new Error('Purchase returns can only be posted against a posted goods receipt');
    const supplier = await this.suppliers.getById(po.supplierId);
    if (!supplier) throw new Error('Supplier not found');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);
    // A linked NCR gets its disposition decided by this posting — quality owns that call.
    if (ret.ncrId) {
      await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    }

    const alreadyReturned = await this.getReturnedByProduct(ret.goodsReceiptId);
    this.assertReturnWithinReceived(gr, alreadyReturned, await this.convertItemsToGrUnits(gr, ret.items));

    const preFetched = await Promise.all(
      ret.items.map(async (item) => {
        const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(item.productId, ret.warehouseId);
        return { ...item, stockLevelId };
      }),
    );
    const returnLotMap = new Map<string, { lotNumber: string; productId: string; warehouseId: string; quantity: number }>();
    for (const item of ret.items) {
      if (!item.lotNumber) continue;
      const key = `${item.productId}|${ret.warehouseId}|${item.lotNumber}`;
      returnLotMap.set(key, {
        lotNumber: item.lotNumber,
        productId: item.productId,
        warehouseId: ret.warehouseId,
        quantity: (returnLotMap.get(key)?.quantity ?? 0) + item.quantity,
      });
    }
    const returnLotPrefetched = await Promise.all(
      [...returnLotMap.values()].map(async (allocation) => ({
        allocation,
        lot: await lotService.getStockLot(allocation.lotNumber, allocation.productId, allocation.warehouseId),
      })),
    );

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }
    const entryDate = new Date();
    const entryNumber = await documentNumberService.next('JE');
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'PURCHASE_RETURN',
      sourceDocumentId: id,
      sourceModule: 'procurement',
      description: `إرجاع مشتريات ${ret.returnNumber} - ${supplier.name}`,
      entryDate,
      data: {
        returnNumber: ret.returnNumber,
        returnId: id,
        grNumber: gr.grNumber,
        supplierId: po.supplierId,
        supplierName: supplier.name,
        costCenterId: po.costCenterId,
        items: ret.items.map((item) => {
          // Returns restore inventory at loaded cost (line price + frozen
          // landed share); legacy GRs without allocation fall back to price.
          const loadedUnit = ProcurementService.landedUnitCost(gr, item.productId, item.unitPrice);
          return {
            productId: item.productId,
            productCode: item.productCode,
            productName: item.productName,
            quantity: item.quantity,
            unitCost: loadedUnit,
            totalCost: Math.round(loadedUnit * item.quantity * 100) / 100,
          };
        }),
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this purchase return.',
        'autoPostDisabledOrAccountMissing',
      );
    }
    const returnLines: JournalLine[] = resolved.lines.map((l, idx) => ({ ...l, id: `line-${idx + 1}` }));

    // P4 — the AP subledger side. The credit this return represents is the SAME
    // `Σ totalCost` that becomes the `Dr AP` leg below, taken from the one
    // `items` computation that feeds `resolveEntry`, so the amount credited to
    // invoices and the amount debited to AP control cannot diverge.
    //
    // Candidate invoices are discovered OUTSIDE the transaction because
    // `getInvoicesByGoodsReceipt` is an `array-contains` QUERY and the Firestore
    // client SDK cannot run a query inside one. Their documents are re-read inside
    // the transaction below, so the statuses and balances that decide the
    // allocation are always fresh.
    //
    // Lazy import: `InvoiceService` already imports `procurementService`, so a
    // static import back would create a service cycle. The service graph in this
    // codebase is deliberately acyclic (see `AccountBalanceService.reconcile`,
    // which takes its journal entries as a parameter for the same reason), so the
    // lookup is resolved at call time instead. Same idiom as
    // `InvoiceService._fetchPO`.
    const { invoiceService } = await import('./InvoiceService');
    const linkedInvoices = await invoiceService.getInvoicesByGoodsReceipt(ret.goodsReceiptId);
    const returnCreditAmount = Math.round(
      ret.items.reduce((s, item) => {
        const loadedUnit = ProcurementService.landedUnitCost(gr, item.productId, item.unitPrice);
        return s + Math.round(loadedUnit * item.quantity * 100) / 100;
      }, 0) * 100,
    ) / 100;
    const accountIds = [...new Set(returnLines.map((l) => l.accountId))];
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));
    const allowNegativeStock = await InventoryTransactionService.resolveNegativeStockAllowed(ret.warehouseId);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const retRef = ctx.docRef(COLLECTIONS.PURCHASE_RETURNS, id);
        const retSnap = await ctx.get(retRef);
        if (retSnap.data()?.status !== 'draft') throw new Error('Only draft purchase returns can be posted');

        const grRef = ctx.docRef(COLLECTIONS.GOODS_RECEIPTS, ret.goodsReceiptId);
        const grSnap = await ctx.get(grRef);
        if (grSnap.data()?.status !== 'posted') {
          throw new Error('Purchase returns can only be posted against a posted goods receipt');
        }

        // ── P4: participate in the per-(GR, product) release ledger ──
        //
        // A returned unit went back to the supplier, so it is NOT invoiceable.
        // Without this, a later invoice still sees `received - released` and can
        // claim the returned quantity. The returned units are recorded on the
        // SAME accrual entry that holds the release ledger, read and written in
        // this transaction, so an invoice and a return contending for the same
        // receipt serialise on one document instead of each computing
        // availability from a stale read.
        //
        // The accrual's own journal is the value source (the return's `Dr AP`
        // already released that value); only the QUANTITY is recorded here.
        const accrualEntries = await journalService.getEntriesBySource(ret.goodsReceiptId);
        const accrual = accrualEntries.find(
          (e: { reversesEntryId?: string; sourceDocumentType?: string }) =>
            !e.reversesEntryId && e.sourceDocumentType === 'purchase_receipt',
        );
        if (accrual) {
          const accrualRef = ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES, accrual.id);
          const accrualSnap = await ctx.get(accrualRef);
          const live = accrualSnap.data() as JournalEntry | undefined;
          const stored = live?.productRelease;
          const grItems = (grSnap.data() as GoodsReceipt | undefined)?.items ?? [];
          const state = accrualProductRelease(live ?? accrual, grItems);
          const returnedByProduct = new Map<string, number>();
          for (const item of ret.items ?? []) {
            returnedByProduct.set(
              item.productId,
              (returnedByProduct.get(item.productId) ?? 0) + (item.quantity ?? 0),
            );
          }
          let changed = false;
          const next: Record<string, { receivedQty: number; releasedQty: number; returnedQty: number; accrualValue: number }> = {};
          for (const [productId, st] of Object.entries(state)) {
            const add = returnedByProduct.get(productId) ?? 0;
            const currentReturned = stored?.[productId]?.returnedQty ?? 0;
            // Never let returns plus releases exceed what was received.
            const headroom = Math.max(0, st.receivedQty - st.releasedQty);
            const nextReturned = Math.round(Math.min(currentReturned + add, headroom) * 1000) / 1000;
            if (nextReturned !== currentReturned) changed = true;
            next[productId] = {
              receivedQty: st.receivedQty,
              releasedQty: st.releasedQty,
              returnedQty: nextReturned,
              accrualValue: st.accrualValue,
            };
          }
          if (changed) {
            ctx.update(accrualRef, {
              productRelease: next,
              updatedAt: serverTimestamp(),
            });
          }
        }

        // Period race: re-validate inside the transaction before any write.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);

        const stockReads = await Promise.all(
          preFetched.map(async (item) => {
            const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId);
            const snap = await ctx.get(ref);
            return { item, ref, data: snap.data() as StockLevel | undefined };
          }),
        );
        const returnLotReads = await Promise.all(
          returnLotPrefetched.map(async ({ allocation, lot }) => ({
            allocation,
            ref: lot ? ctx.docRef(COLLECTIONS.STOCK_LOTS, lot.id) : null,
            data: lot ? await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LOTS, lot.id)) : null,
          })),
        );
        for (const { allocation, data } of returnLotReads) {
          const lot = data?.data() as { availableQuantity?: number; quantity?: number; reservedQuantity?: number; quarantinedQuantity?: number } | undefined;
          const available = lot
            ? typeof lot.availableQuantity === 'number'
              ? lot.availableQuantity
              : InventoryTransactionService.availableOf(lot)
            : 0;
          if (!allowNegativeStock && available < allocation.quantity) {
            throw new Error(`Lot ${allocation.lotNumber} has insufficient available quantity for this purchase return`);
          }
        }
        for (const { item, data } of stockReads) {
          if (!data) {
            throw new Error(`No stock to return for product ${item.productName ?? item.productId} in warehouse ${ret.warehouseId}`);
          }
          const quantityNow = InventoryTransactionService.num(data.quantity);
          const availableNow = InventoryTransactionService.availableOf(data);
          if (!allowNegativeStock && quantityNow - item.quantity < 0) {
            throw new Error(
              `Insufficient stock to return ${item.productName ?? item.productId}: have ${quantityNow}, need ${item.quantity}`,
            );
          }
          if (!allowNegativeStock && availableNow < item.quantity) {
            throw new Error(
              `Insufficient unreserved stock to return ${item.productName ?? item.productId}: have ${availableNow} available, need ${item.quantity}`,
            );
          }
        }

        // Linked-NCR snapshot also belongs to the READ phase (real SDK rejects
        // read-after-write; the disposition write happens below).
        const ncrSnap = ret.ncrId ? await ctx.get(ctx.docRef(COLLECTIONS.NCRS, ret.ncrId)) : null;
        const ncrData = ncrSnap?.data() as { status?: string; disposition?: string } | undefined;

        // P4 — READ phase: every candidate invoice document, before any write.
        const invoiceReads = await Promise.all(
          linkedInvoices.map(async (invoice) => {
            const ref = ctx.docRef(COLLECTIONS.SUPPLIER_INVOICES, invoice.id);
            return { id: invoice.id, ref, snap: await ctx.get(ref) };
          }),
        );

        const returnAccountIds = [...new Set(returnLines.map((l) => l.accountId))];
        await resolvePostingAccounts(returnAccountIds, (aid) => accountingService.getById(aid), 'purchase return posting');
        await accountBalanceService.upsertBalances(period.id, returnLines, accounts, ctx);

        const prJournalAccountIds = [...new Set(returnLines.map((l) => l.accountId))];
        await resolvePostingAccounts(prJournalAccountIds, (aid) => accountingService.getById(aid), 'purchase return journal posting');
        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          sourceModule: 'procurement',
          sourceDocumentId: id,
          sourceDocumentType: 'purchase_return',
          description: `إرجاع مشتريات ${ret.returnNumber} - ${supplier.name}`,
          currency: resolved.currency,
          lines: returnLines,
          totalDebit: returnLines.reduce((s, l) => s + l.debit, 0),
          totalCredit: returnLines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        for (const { item, ref, data } of stockReads) {
          if (!data) {
            throw new Error(`No stock to return for product ${item.productName ?? item.productId} in warehouse ${ret.warehouseId}`);
          }
          const quantityNow = InventoryTransactionService.num(data.quantity);
          const reservedNow = InventoryTransactionService.num(data.reservedQuantity);
          const heldNow = InventoryTransactionService.num(data.quarantinedQuantity) + InventoryTransactionService.num(data.blockedQuantity);
          const newQuantity = quantityNow - item.quantity;
          ctx.update(ref, { quantity: newQuantity, availableQuantity: newQuantity - reservedNow - heldNow });

          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: ret.warehouseId,
            movementType: 'out',
            quantity: item.quantity,
            referenceType: 'purchase_return',
            referenceId: id,
            notes: `إرجاع مشتريات ${ret.returnNumber} على استلام البضائع ${gr.grNumber}`,
          });
        }

        for (const { allocation, ref, data } of returnLotReads) {
          if (!ref || !data) throw new Error(`Lot ${allocation.lotNumber} not found`);
          const lot = data.data() as { quantity: number; reservedQuantity: number; quarantinedQuantity?: number };
          const quantity = InventoryTransactionService.num(lot.quantity) - allocation.quantity;
          ctx.update(ref, {
            quantity,
            availableQuantity: quantity - InventoryTransactionService.num(lot.reservedQuantity) - InventoryTransactionService.num(lot.quarantinedQuantity),
          });
        }

        // Linked NCR: record the return_to_supplier disposition decided by this
        // posting (same atomic unit; mirrors QualityService.dispositionNcr).
        if (ret.ncrId) {
          if (!ncrData) throw new Error('Linked NCR not found');
          if (!ncrData.disposition) {
            ctx.update(ctx.docRef(COLLECTIONS.NCRS, ret.ncrId), {
              status: 'corrective_action',
              disposition: 'return_to_supplier',
              dispositionBy: ctx.userId,
              dispositionDate: Timestamp.now(),
              dispositionNotes: `Purchase return ${ret.returnNumber}`,
              updatedAt: serverTimestamp(),
            });
          }
        }

        ctx.update(retRef, { status: 'posted', postedAt: Timestamp.now(), postedEntryId: jeRef.id, updatedAt: serverTimestamp() });

        // ── P4: allocate the return credit across the linked invoices ──
        //
        // RUNNING REMAINING CREDIT. `remaining` is decremented by every
        // allocation, so the total credited can never exceed
        // `returnCreditAmount`:
        //
        //     Σ applied  ==  returnCreditAmount − remaining  ≤  returnCreditAmount
        //
        // The sales-side sibling does NOT do this — `SalesService.ts:2970`
        // computes `Math.min(outstanding, returnCreditAmount)` independently per
        // invoice with no running total, so N invoices apply the credit N times.
        // That is not copied here. See `InvoiceService`/test coverage for the
        // multi-invoice case.
        //
        // `paidAmount` is deliberately NOT touched: a return credit settles an
        // obligation, it is not cash received. Reducing only `balance` keeps
        // `PaymentService.invoiceAvailableBalance` correct, so a later payment
        // cannot over-allocate against an already-returned amount. This mirrors
        // the established sales-return semantics.
        //
        // Eligibility mirrors the supplier-invoice lifecycle: only `posted` and
        // `partially_paid` are on the ledger (and therefore in AP aging).
        // `matched` has no journal entry yet, and `draft`/`cancelled` are not
        // obligations at all.
        let remainingCredit = returnCreditAmount;
        const invoiceUpdates: Array<{ ref: ReturnType<typeof ctx.docRef>; balance: number; status: string; applied: number }> = [];
        for (const { ref, snap } of invoiceReads) {
          if (remainingCredit <= 0.005) break;
          const inv = snap.data() as {
            balance?: number; paidAmount?: number; status?: string;
          } | undefined;
          if (!inv) continue;
          if (inv.status !== 'posted' && inv.status !== 'partially_paid') continue;
          const outstanding = Math.max(0, inv.balance ?? 0);
          if (outstanding <= 0.005) continue;
          const applied = Math.min(outstanding, remainingCredit);
          if (applied <= 0.005) continue;
          remainingCredit = Math.round((remainingCredit - applied) * 100) / 100;
          const balance = Math.round(Math.max(0, outstanding - applied) * 100) / 100;
          // Same derivation as `PaymentService.postPayment`, so a return and a
          // payment can never disagree about the resulting status.
          const status = balance <= 0.005
            ? 'paid'
            : (inv.paidAmount ?? 0) > 0.005
              ? 'partially_paid'
              : 'posted';
          invoiceUpdates.push({ ref, balance, status, applied });
        }

        for (const { ref, balance, status } of invoiceUpdates) {
          ctx.update(ref, { balance, status, updatedAt: serverTimestamp() });
        }

        ctx.addAuditEntry('PURCHASE_RETURN_POSTED', COLLECTIONS.PURCHASE_RETURNS, id, {
          returnNumber: ret.returnNumber,
          goodsReceiptId: ret.goodsReceiptId,
          items: ret.items,
          ncrId: ret.ncrId,
          // P4: the subledger effect, so the credit allocation is auditable
          // without recomputing it from the ledger.
          apSubledger: {
            returnCredit: returnCreditAmount,
            creditAppliedToInvoices: Math.round((returnCreditAmount - remainingCredit) * 100) / 100,
            creditUnallocated: remainingCredit,
            invoices: invoiceUpdates.map((u) => ({ invoiceId: String(u.ref.id), applied: u.applied, balance: u.balance })),
          },
        });
      },
      audit: {
        action: 'PURCHASE_RETURN_POSTED',
        resource: COLLECTIONS.PURCHASE_RETURNS,
        resourceId: id,
        metadata: { returnNumber: ret.returnNumber, goodsReceiptId: ret.goodsReceiptId, items: ret.items },
      },
    });
  }

  // ── Blanket / framework orders ────────────────────────────────

  async createBlanketOrder(data: BlanketOrderCreate): Promise<BlanketOrder> {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);
    if (!data.lines || data.lines.length === 0) throw new Error('Blanket order must contain at least one line');
    if (!(data.validTo.getTime() > data.validFrom.getTime())) {
      throw new Error('Blanket validity end must be after its start');
    }
    for (const line of data.lines) {
      if (!line.productId || !(line.committedQty > 0) || !(line.unitPrice >= 0)) {
        throw new Error(`Invalid blanket line for ${line.productName ?? line.productId}: committed quantity must be positive`);
      }
    }

    const blanketNumber = await documentNumberService.next('BLK');
    const totalCommitted = data.lines.reduce((s, l) => s + l.committedQty * l.unitPrice, 0);
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.BLANKET_ORDERS));
        const docData = {
          supplierId: data.supplierId,
          lines: data.lines.map((l) => ({ ...l, releasedQty: l.releasedQty ?? 0 })),
          validFrom: Timestamp.fromDate(data.validFrom),
          validTo: Timestamp.fromDate(data.validTo),
          totalCommitted,
          notes: data.notes ?? '',
          blanketNumber,
          status: 'draft' as const,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as BlanketOrder;
      },
      audit: {
        action: 'BLANKET_CREATED',
        resource: COLLECTIONS.BLANKET_ORDERS,
        resourceId: (r) => r.id,
        metadata: { blanketNumber, supplierId: data.supplierId },
      },
    });
  }

  async approveBlanketOrder(id: string): Promise<void> {
    const blanket = await this.blanketOrders.getById(id);
    if (!blanket) throw new Error('Blanket order not found');
    const authCtx = await AuthorizationService.requirePermission(Permissions.PROCUREMENT_APPROVE);
    if (blanket.createdBy === authCtx.userId) {
      throw new Error('Cannot approve your own blanket order');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.BLANKET_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as BlanketOrder | undefined;
        if (!data) throw new Error('Blanket order not found');
        if (data.status !== 'draft') throw new Error('Only draft blanket orders can be approved');
        ctx.update(ref, {
          status: 'active',
          approvedBy: ctx.userId,
          approvedAt: Timestamp.now(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'BLANKET_APPROVED',
        resource: COLLECTIONS.BLANKET_ORDERS,
        resourceId: id,
        metadata: { blanketNumber: blanket.blanketNumber },
      },
    });
  }

  /**
   * Release quantity from an active blanket line into a real (draft) purchase
   * order. The PO and the released-quantity update commit atomically; the
   * blanket flips to exhausted once every line is fully released.
   */
  async releaseBlanketOrder(
    id: string,
    productId: string,
    quantity: number,
    opts: { expectedDelivery?: Date; notes?: string } = {},
  ): Promise<PurchaseOrder> {
    const blanket = await this.blanketOrders.getById(id);
    if (!blanket) throw new Error('Blanket order not found');
    if (!(quantity > 0)) throw new Error('Release quantity must be positive');
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const line = blanket.lines.find((l) => l.productId === productId);
    if (!line) throw new Error(`Product ${productId} is not on blanket order ${blanket.blanketNumber}`);

    const poNumber = await documentNumberService.next('PO', COLLECTIONS.PURCHASE_ORDERS);
    const lineTotal = quantity * line.unitPrice;

    return runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.BLANKET_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as BlanketOrder | undefined;
        if (!data) throw new Error('Blanket order not found');
        if (data.status !== 'active') throw new Error('Releases can only be made against an active blanket order');
        const now = Date.now();
        const fromMs = (data.validFrom as unknown as { toDate?: () => Date })?.toDate?.().getTime()
          ?? (data.validFrom as unknown as Date)?.getTime?.() ?? 0;
        const toMs = (data.validTo as unknown as { toDate?: () => Date })?.toDate?.().getTime()
          ?? (data.validTo as unknown as Date)?.getTime?.() ?? 0;
        if (now < fromMs || now > toMs) {
          throw new Error(`Blanket order ${data.blanketNumber} is outside its validity window`);
        }
        const liveLine = data.lines.find((l) => l.productId === productId);
        if (!liveLine) throw new Error(`Product ${productId} is not on blanket order ${data.blanketNumber}`);
        const remaining = liveLine.committedQty - (liveLine.releasedQty ?? 0);
        if (quantity - remaining > 1e-9) {
          throw new Error(
            `Release exceeds blanket commitment for ${liveLine.productName ?? productId}: committed ${liveLine.committedQty}, already released ${liveLine.releasedQty ?? 0}, requested ${quantity}`,
          );
        }

        const poRef = doc(ctx.collectionRef(COLLECTIONS.PURCHASE_ORDERS));
        const poData = {
          supplierId: data.supplierId,
          blanketOrderId: id,
          items: [{
            productId: liveLine.productId,
            productCode: liveLine.productCode,
            productName: liveLine.productName,
            quantity,
            unit: liveLine.unit,
            unitPrice: liveLine.unitPrice,
            totalPrice: lineTotal,
          }],
          subtotal: lineTotal,
          tax: 0,
          total: lineTotal,
          poNumber,
          status: 'draft' as const,
          orderedBy: ctx.userId,
          expectedDelivery: opts.expectedDelivery ? Timestamp.fromDate(opts.expectedDelivery) : undefined,
          notes: opts.notes,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(poRef, poData);

        const lines = data.lines.map((l) =>
          l.productId === productId ? { ...l, releasedQty: (l.releasedQty ?? 0) + quantity } : l,
        );
        const exhausted = lines.every((l) => (l.releasedQty ?? 0) - l.committedQty >= -1e-9);
        ctx.update(ref, {
          lines,
          status: exhausted ? 'exhausted' : 'active',
          updatedAt: serverTimestamp(),
        });
        ctx.addAuditEntry('BLANKET_RELEASED', COLLECTIONS.BLANKET_ORDERS, id, {
          blanketNumber: data.blanketNumber,
          productId,
          quantity,
          purchaseOrderId: poRef.id,
        });
        return { id: poRef.id, ...poData } as PurchaseOrder;
      },
      audit: {
        action: 'BLANKET_RELEASED',
        resource: COLLECTIONS.BLANKET_ORDERS,
        resourceId: id,
        metadata: { blanketNumber: blanket.blanketNumber, productId, quantity, poNumber },
      },
    });
  }

  async expireBlanketOrder(id: string): Promise<void> {
    const blanket = await this.blanketOrders.getById(id);
    if (!blanket) throw new Error('Blanket order not found');
    if (blanket.status !== 'active') throw new Error('Only active blanket orders can be expired');
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.BLANKET_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as BlanketOrder | undefined;
        if (!data) throw new Error('Blanket order not found');
        if (data.status !== 'active') throw new Error('Only active blanket orders can be expired');
        ctx.update(ref, { status: 'expired', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'BLANKET_EXPIRED',
        resource: COLLECTIONS.BLANKET_ORDERS,
        resourceId: id,
        metadata: { blanketNumber: blanket.blanketNumber },
      },
    });
  }

  async cancelBlanketOrder(id: string): Promise<void> {
    const blanket = await this.blanketOrders.getById(id);
    if (!blanket) throw new Error('Blanket order not found');
    if (blanket.status === 'exhausted' || blanket.status === 'expired' || blanket.status === 'cancelled') {
      throw new Error('Cannot cancel an exhausted, expired or already-cancelled blanket order');
    }
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.BLANKET_ORDERS, id);
        const snap = await ctx.get(ref);
        if (!snap.data()) throw new Error('Blanket order not found');
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'BLANKET_CANCELLED',
        resource: COLLECTIONS.BLANKET_ORDERS,
        resourceId: id,
        metadata: { blanketNumber: blanket.blanketNumber },
      },
    });
  }

  async cancelPurchaseReturn(id: string): Promise<void> {
    const ret = await this.purchaseReturns.getById(id);
    if (!ret) throw new Error('Purchase return not found');
    if (ret.status === 'posted') throw new Error('Cannot cancel a posted purchase return');
    if (ret.status === 'cancelled') throw new Error('Purchase return is already cancelled');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PURCHASE_RETURNS, id);
        const snap = await ctx.get(ref);
        if (!snap.data()) throw new Error('Purchase return not found');
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'PURCHASE_RETURN_CANCELLED',
        resource: COLLECTIONS.PURCHASE_RETURNS,
        resourceId: id,
        metadata: { returnNumber: ret.returnNumber },
      },
    });
  }

  // ── RFQ (request for quotation) ────────────────────────────────

  async createRfq(data: RfqCreate): Promise<Rfq> {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);
    if (!data.lines || data.lines.length === 0) throw new Error('RFQ must contain at least one line');
    if (!data.supplierIds || data.supplierIds.length === 0) throw new Error('RFQ must invite at least one supplier');
    for (const line of data.lines) {
      if (!line.productId || !(line.quantity > 0)) {
        throw new Error(`Invalid RFQ line for ${line.productName ?? line.productId}: quantity must be positive`);
      }
    }

    const rfqNumber = await documentNumberService.next('RFQ');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.RFQS));
        const docData = {
          ...data,
          deadline: data.deadline ? Timestamp.fromDate(data.deadline) : undefined,
          rfqNumber,
          quotes: [],
          status: 'draft' as const,
          notes: data.notes ?? '',
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as Rfq;
      },
      audit: {
        action: 'RFQ_CREATED',
        resource: COLLECTIONS.RFQS,
        resourceId: (r) => r.id,
        metadata: { rfqNumber, lines: data.lines.length, suppliers: data.supplierIds.length },
      },
    });
  }

  async sendRfq(id: string): Promise<void> {
    const rfq = await this.rfqs.getById(id);
    if (!rfq) throw new Error('RFQ not found');
    if (rfq.status !== 'draft') throw new Error('Only draft RFQs can be sent');
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.RFQS, id);
        const snap = await ctx.get(ref);
        if (snap.data()?.status !== 'draft') throw new Error('Only draft RFQs can be sent');
        ctx.update(ref, { status: 'sent', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'RFQ_SENT',
        resource: COLLECTIONS.RFQS,
        resourceId: id,
        metadata: { rfqNumber: rfq.rfqNumber, suppliers: rfq.supplierIds },
      },
    });
  }

  async submitQuote(rfqId: string, quote: RfqQuoteInput): Promise<void> {
    const rfq = await this.rfqs.getById(rfqId);
    if (!rfq) throw new Error('RFQ not found');
    if (rfq.status !== 'sent') throw new Error('Quotes can only be submitted against a sent RFQ');
    if (!rfq.supplierIds.includes(quote.supplierId)) throw new Error('Supplier was not invited to this RFQ');
    if (!quote.lines || quote.lines.length === 0) throw new Error('Quote must contain at least one line');
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const lineByProduct = new Map(rfq.lines.map((l) => [l.productId, l]));
    for (const ql of quote.lines) {
      if (!lineByProduct.has(ql.productId)) {
        throw new Error(`Quoted product ${ql.productId} is not on RFQ ${rfq.rfqNumber}`);
      }
      if (!(ql.unitPrice > 0)) throw new Error(`Invalid quoted price for ${ql.productId}: must be positive`);
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.RFQS, rfqId);
        const snap = await ctx.get(ref);
        const data = snap.data() as Rfq | undefined;
        if (!data) throw new Error('RFQ not found');
        if (data.status !== 'sent') throw new Error('Quotes can only be submitted against a sent RFQ');
        const supplier = await this.suppliers.getById(quote.supplierId);
        const newQuote: RfqQuote = {
          supplierId: quote.supplierId,
          supplierName: supplier?.name,
          lines: quote.lines,
          validTo: quote.validTo ? Timestamp.fromDate(quote.validTo) : undefined,
          notes: quote.notes,
          submittedAt: Timestamp.now(),
        };
        const quotes = [...(data.quotes ?? []).filter((q) => q.supplierId !== quote.supplierId), newQuote];
        ctx.update(ref, { quotes, updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'RFQ_QUOTE_SUBMITTED',
        resource: COLLECTIONS.RFQS,
        resourceId: rfqId,
        metadata: { rfqNumber: rfq.rfqNumber, supplierId: quote.supplierId },
      },
    });
  }

  /** Per-line price comparison across submitted quotes (lowest valid price wins). */
  async compareQuotes(rfqId: string): Promise<Array<{
    productId: string; productCode: string; productName: string; quantity: number; unit: string;
    bestSupplierId: string | null; bestPrice: number | null;
    quotes: Array<{ supplierId: string; supplierName: string | undefined; unitPrice: number }>;
  }>> {
    const rfq = await this.rfqs.getById(rfqId);
    if (!rfq) throw new Error('RFQ not found');
    return rfq.lines.map((line) => {
      const quotes = (rfq.quotes ?? [])
        .map((q) => {
          const ql = q.lines.find((l) => l.productId === line.productId);
          return ql ? { supplierId: q.supplierId, supplierName: q.supplierName, unitPrice: ql.unitPrice } : null;
        })
        .filter((q): q is { supplierId: string; supplierName: string | undefined; unitPrice: number } => q !== null)
        .sort((a, b) => (a.unitPrice ?? 0) - (b.unitPrice ?? 0));
      return {
        productId: line.productId,
        productCode: line.productCode,
        productName: line.productName,
        quantity: line.quantity,
        unit: line.unit,
        bestSupplierId: quotes[0]?.supplierId ?? null,
        bestPrice: quotes[0]?.unitPrice ?? null,
        quotes,
      };
    });
  }

  /**
   * Award the RFQ to one supplier: creates a draft PO at the quoted prices
   * (prices frozen on the PO) and records standing supplier prices for
   * history. Quotes stay immutable on the awarded RFQ.
   */
  async awardRfq(id: string, supplierId: string): Promise<PurchaseOrder> {
    const rfq = await this.rfqs.getById(id);
    if (!rfq) throw new Error('RFQ not found');
    if (rfq.status !== 'sent') throw new Error('Only sent RFQs can be awarded');
    const authCtx = await AuthorizationService.requirePermission(Permissions.PROCUREMENT_APPROVE);
    if (rfq.createdBy === authCtx.userId) {
      throw new Error('Cannot award your own RFQ');
    }
    const quote = (rfq.quotes ?? []).find((q) => q.supplierId === supplierId);
    if (!quote) throw new Error('Supplier has not quoted on this RFQ');

    const priceByProduct = new Map(quote.lines.map((l) => [l.productId, l.unitPrice]));
    for (const line of rfq.lines) {
      if (!priceByProduct.has(line.productId)) {
        throw new Error(`Award blocked: winning quote is missing a price for ${line.productName ?? line.productId}`);
      }
      // `submitQuote` validates the price when the quote is submitted, but a quote
      // is not only ever written that way: `firestore.rules` lets a
      // `procurement:write` holder update a `sent` RFQ in place (the
      // `prevStatus('sent') && newStatus('sent')` branch), and that branch
      // validates only the status pair, not `quotes[].lines[].unitPrice`. So the
      // positivity rule has to be re-asserted here, at the point the value is
      // actually persisted. Same predicate and semantics as
      // `SupplierPriceService.createPrice` - no new business rule.
      const awarded = priceByProduct.get(line.productId);
      if (!(awarded! > 0)) {
        throw new Error(
          `Award blocked: invalid price for ${line.productName ?? line.productId}: must be positive`,
        );
      }
    }

    const poNumber = await documentNumberService.next('PO', COLLECTIONS.PURCHASE_ORDERS);
    const items = rfq.lines.map((line) => {
      const unitPrice = priceByProduct.get(line.productId)!;
      return {
        productId: line.productId,
        productCode: line.productCode,
        productName: line.productName,
        quantity: line.quantity,
        unit: line.unit,
        unitPrice,
        totalPrice: Math.round(unitPrice * line.quantity * 100) / 100,
      };
    });
    const subtotal = items.reduce((s, i) => s + i.totalPrice, 0);

    return runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.RFQS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as Rfq | undefined;
        if (!data) throw new Error('RFQ not found');
        if (data.status !== 'sent') throw new Error('Only sent RFQs can be awarded');
        if (!(data.quotes ?? []).some((q) => q.supplierId === supplierId)) {
          throw new Error('Supplier has not quoted on this RFQ');
        }

        const poRef = doc(ctx.collectionRef(COLLECTIONS.PURCHASE_ORDERS));
        const poData = {
          supplierId,
          rfqId: id,
          items,
          subtotal,
          tax: 0,
          total: subtotal,
          poNumber,
          status: 'draft' as const,
          orderedBy: ctx.userId,
          notes: `ترسية من ${data.rfqNumber}`,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(poRef, poData);

        for (const item of items) {
          const priceRef = doc(ctx.collectionRef(COLLECTIONS.SUPPLIER_PRICES));
          ctx.set(priceRef, {
            supplierId,
            productId: item.productId,
            productCode: item.productCode,
            productName: item.productName,
            unitPrice: item.unitPrice,
            isActive: true,
            sourceRfqId: id,
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
          });
        }

        ctx.update(ref, {
          status: 'awarded',
          awardedSupplierId: supplierId,
          awardedAt: Timestamp.now(),
          awardedPurchaseOrderId: poRef.id,
          updatedAt: serverTimestamp(),
        });
        ctx.addAuditEntry('RFQ_AWARDED', COLLECTIONS.RFQS, id, {
          rfqNumber: data.rfqNumber,
          supplierId,
          purchaseOrderId: poRef.id,
        });
        return { id: poRef.id, ...poData } as PurchaseOrder;
      },
      audit: {
        action: 'RFQ_AWARDED',
        resource: COLLECTIONS.RFQS,
        resourceId: id,
        metadata: { rfqNumber: rfq.rfqNumber, supplierId, poNumber },
      },
    });
  }

  async cancelRfq(id: string): Promise<void> {
    const rfq = await this.rfqs.getById(id);
    if (!rfq) throw new Error('RFQ not found');
    if (rfq.status === 'awarded' || rfq.status === 'cancelled') {
      throw new Error('Cannot cancel an awarded or already-cancelled RFQ');
    }
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.RFQS, id);
        const snap = await ctx.get(ref);
        if (!snap.data()) throw new Error('RFQ not found');
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'RFQ_CANCELLED',
        resource: COLLECTIONS.RFQS,
        resourceId: id,
        metadata: { rfqNumber: rfq.rfqNumber },
      },
    });
  }
}

export const procurementService = new ProcurementService();
