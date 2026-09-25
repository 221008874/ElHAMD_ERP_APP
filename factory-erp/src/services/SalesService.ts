import { where, Timestamp, doc, query, collection, getDocs, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingSettingsService, accountingService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { qualityService } from './QualityService';
import { ProductsService } from './ProductsService';
import { AccountingPostingError } from '../types/errors';
import { customerInvoiceService } from './CustomerInvoiceService';
import { COLLECTIONS } from '../constants/collections';
import { notifyUsers } from './NotificationFanout';
import { Permissions } from '../constants/permissions';
import type { Customer } from '../types/firebase/customers';
import type { Quotation, QuotationCreate } from '../types/firebase/quotations';
import type { LineItem } from '../types/firebase/common';
import type { SalesOrder, SalesOrderCreate, SalesOrderBackorder } from '../types/firebase/sales_orders';
import type { Delivery, DeliveryCreate } from '../types/firebase/deliveries';
import type { PickList, PickListLine } from '../types/firebase/pick_lists';
import type { StockBinBalance } from '../types/firebase/stock_bin_balances';
import { lotService, LotService } from './LotService';
import type { SalesReturn, SalesReturnCreate } from '../types/firebase/sales_returns';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';
import type { StockLevel } from '../types/firebase/stock_levels';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * G03 — single source of truth for quotation totals (used by the service AND
 * the quotation-form preview so both always agree).
 *
 * Per line: gross = qty × unitPrice (stored as totalPrice, unchanged
 * semantics); discount = discountAmount ?? gross × discountRate% (clamped to
 * [0, gross]); tax = taxAmount ?? (gross − discount) × taxRate%. Headers:
 * subtotal = Σ gross, discountTotal = Σ discount, tax = Σ tax,
 * total = subtotal − discountTotal + tax. Old lines without discount/tax
 * fields compute exactly as before (0 discount, 0 tax).
 */
export function computeQuotationTotals(items: LineItem[]): {
  items: LineItem[];
  subtotal: number;
  discountTotal: number;
  tax: number;
  total: number;
} {
  if (!items || items.length === 0) {
    throw new Error('Quotation must contain at least one line');
  }
  let subtotal = 0;
  let discountTotal = 0;
  let tax = 0;
  const normalized = items.map((line, idx) => {
    const label = `line ${idx + 1}`;
    const quantity = Number(line.quantity) || 0;
    const unitPrice = Number(line.unitPrice) || 0;
    if (!(quantity > 0)) throw new Error(`Invalid quantity on quotation ${label}: quantity must be positive`);
    if (!(unitPrice >= 0)) throw new Error(`Invalid unit price on quotation ${label}: price cannot be negative`);
    const gross = round2(quantity * unitPrice);
    const discountRate = Math.min(100, Math.max(0, Number(line.discountRate) || 0));
    const rawDiscount = line.discountAmount != null ? Number(line.discountAmount) || 0 : round2((gross * discountRate) / 100);
    const discount = round2(Math.min(Math.max(0, rawDiscount), gross));
    const net = round2(gross - discount);
    const taxRate = Math.min(100, Math.max(0, Number(line.taxRate) || 0));
    const lineTax = round2(Math.max(0, line.taxAmount != null ? Number(line.taxAmount) || 0 : round2((net * taxRate) / 100)));
    subtotal = round2(subtotal + gross);
    discountTotal = round2(discountTotal + discount);
    tax = round2(tax + lineTax);
    const out: LineItem = {
      ...line,
      quantity,
      unitPrice,
      totalPrice: gross,
      discountAmount: discount,
      taxAmount: lineTax,
    };
    if (line.discountRate != null) out.discountRate = discountRate;
    if (line.taxRate != null) out.taxRate = taxRate;
    return out;
  });
  return { items: normalized, subtotal, discountTotal, tax, total: round2(subtotal - discountTotal + tax) };
}

export class SalesService {
  readonly customers: BaseService<Customer>;
  readonly quotations: BaseService<Quotation>;
  readonly salesOrders: BaseService<SalesOrder>;
  readonly deliveries: BaseService<Delivery>;
  readonly salesReturns: BaseService<SalesReturn>;
  readonly pickLists: BaseService<PickList>;
  readonly stockLevels: BaseService<StockLevel>;
  readonly binBalances: BaseService<StockBinBalance>;
  private readonly productsService: ProductsService;

  constructor() {
    this.customers = new BaseService<Customer>(COLLECTIONS.CUSTOMERS);
    this.quotations = new BaseService<Quotation>(COLLECTIONS.QUOTATIONS);
    this.salesOrders = new BaseService<SalesOrder>(COLLECTIONS.SALES_ORDERS);
    this.deliveries = new BaseService<Delivery>(COLLECTIONS.DELIVERIES);
    this.salesReturns = new BaseService<SalesReturn>(COLLECTIONS.SALES_RETURNS);
    this.pickLists = new BaseService<PickList>(COLLECTIONS.PICK_LISTS);
    this.stockLevels = new BaseService<StockLevel>(COLLECTIONS.STOCK_LEVELS);
    this.binBalances = new BaseService<StockBinBalance>(COLLECTIONS.STOCK_BIN_BALANCES);
    this.productsService = ProductsService.getInstance();
  }

  async getCustomersByStatus(isActive: boolean): Promise<Customer[]> {
    return this.customers.query({
      constraints: [where('isActive', '==', isActive)],
    });
  }

  async getQuotationsByStatus(status: string): Promise<Quotation[]> {
    return this.quotations.query({
      constraints: [where('status', '==', status)],
    });
  }

  async getOrdersByStatus(status: string): Promise<SalesOrder[]> {
    return this.salesOrders.query({
      constraints: [where('status', '==', status)],
    });
  }

  async getOrdersByCustomer(customerId: string): Promise<SalesOrder[]> {
    return this.salesOrders.query({
      constraints: [where('customerId', '==', customerId)],
    });
  }

  async createQuotation(data: QuotationCreate): Promise<Quotation> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    // G03: header totals are computed authoritatively from the lines so a
    // multi-line quote with per-line discount/tax can never store a stale
    // total. Caller-passed subtotal/tax/total are ignored (kept on the type
    // so old single-product callers still compile).
    const computed = computeQuotationTotals(data.items);
    const quoteNumber = await documentNumberService.next('QTE');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.QUOTATIONS));
        const docData = {
          ...data,
          items: computed.items,
          subtotal: computed.subtotal,
          discountTotal: computed.discountTotal,
          tax: computed.tax,
          total: computed.total,
          validUntil: Timestamp.fromDate(data.validUntil),
          quoteNumber,
          status: 'draft' as const,
          createdBy: ctx.userId,
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as Quotation;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.QUOTATIONS,
        resourceId: (r) => r.id,
        metadata: { data },
      },
    });
  }

  async convertToOrder(quotationId: string, data: SalesOrderCreate): Promise<SalesOrder> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    const soNumber = await documentNumberService.next('SO');
    return runBusinessTransaction({
      operation: async (ctx) => {
        const quoteRef = ctx.docRef(COLLECTIONS.QUOTATIONS, quotationId);
        const quoteSnap = await ctx.get(quoteRef);
        const quoteData = quoteSnap.data();
        if (!quoteData) throw new Error('Quotation not found');
        if (quoteData.status === 'converted' || quoteData.salesOrderId) {
          throw new Error('Quotation already converted to a sales order');
        }
        if (quoteData.status !== 'draft' && quoteData.status !== 'approved') {
          throw new Error(`Quotation cannot be converted from status ${String(quoteData.status)}`);
        }

        const computed = computeQuotationTotals(quoteData.items);
        const orderRef = doc(ctx.collectionRef(COLLECTIONS.SALES_ORDERS));
        const orderData = {
          ...data,
          customerId: quoteData.customerId,
          quotationId,
          items: computed.items,
          subtotal: computed.subtotal,
          discountTotal: computed.discountTotal,
          tax: computed.tax,
          total: computed.total,
          notes: quoteData.notes,
          deliveryDate: data.deliveryDate ? Timestamp.fromDate(data.deliveryDate) : undefined,
          soNumber,
          status: 'pending' as const,
          orderedBy: ctx.userId,
          costCenterId: data.costCenterId,
        };
        ctx.set(orderRef, orderData);

        const convertedAt = serverTimestamp();
        ctx.update(quoteRef, {
          status: 'converted',
          salesOrderId: orderRef.id,
          salesOrderNumber: soNumber,
          convertedBy: ctx.userId,
          convertedAt,
          updatedAt: serverTimestamp(),
        });

        return { id: orderRef.id, ...orderData } as SalesOrder;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.SALES_ORDERS,
        resourceId: (r) => r.id,
        metadata: { data, sourceQuotation: quotationId },
      },
    });
  }

  /** Delivered totals per product across COMPLETED deliveries for one order. */
  async getDeliveredByProduct(salesOrderId: string): Promise<Map<string, number>> {
    const snap = await getDocs(
      query(
        collection(db, COLLECTIONS.DELIVERIES),
        where('salesOrderId', '==', salesOrderId),
        where('status', '==', 'completed'),
      ),
    );
    const delivered = new Map<string, number>();
    for (const d of snap.docs) {
      for (const item of (d.data() as Delivery).items ?? []) {
        delivered.set(item.productId, (delivered.get(item.productId) ?? 0) + item.quantity);
      }
    }
    return delivered;
  }

  /** Backorder snapshot: ordered vs delivered vs remaining per SO line. */
  async getSalesOrderBackorder(salesOrderId: string): Promise<SalesOrderBackorder[]> {
    const order = await this.salesOrders.getById(salesOrderId);
    if (!order) throw new Error('Sales order not found');
    const delivered = await this.getDeliveredByProduct(salesOrderId);
    return order.items.map((line) => {
      const deliveredQty = delivered.get(line.productId) ?? 0;
      return {
        productId: line.productId,
        productCode: line.productCode,
        productName: line.productName,
        unit: line.unit,
        orderedQty: line.quantity,
        deliveredQty,
        remainingQty: Math.max(0, line.quantity - deliveredQty),
      };
    });
  }

  /** No over-delivery: cumulative (delivered + incoming) may not exceed ordered. */
  private assertDeliveryWithinOrdered(
    order: SalesOrder,
    delivered: Map<string, number>,
    incoming: Delivery['items'],
  ): void {
    const orderedByProduct = new Map<string, number>();
    for (const line of order.items) {
      orderedByProduct.set(line.productId, (orderedByProduct.get(line.productId) ?? 0) + line.quantity);
    }
    for (const item of incoming) {
      if (!item.productId || !(item.quantity > 0)) {
        throw new Error(`Invalid delivery line for product ${item.productName ?? item.productId}: quantity must be positive`);
      }
      if (!orderedByProduct.has(item.productId)) {
        throw new Error(`Product ${item.productName ?? item.productId} is not on sales order ${order.soNumber}`);
      }
      const orderedQty = orderedByProduct.get(item.productId) ?? 0;
      const cumulative = (delivered.get(item.productId) ?? 0) + item.quantity;
      if (cumulative - orderedQty > 1e-9) {
        throw new Error(
          `Over-delivery blocked for ${item.productName ?? item.productId}: ordered ${orderedQty}, already delivered ${delivered.get(item.productId) ?? 0}, incoming ${item.quantity}`,
        );
      }
    }
  }

  async createDelivery(data: DeliveryCreate, opts: { creditOverrideReason?: string } = {}): Promise<Delivery> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    if (!data.items || data.items.length === 0) {
      throw new Error('Delivery must contain at least one line');
    }
    // When the sales order exists, enforce its lifecycle and remaining
    // quantities. (Deliveries without an order keep the legacy lenient path.)
    const order = data.salesOrderId ? await this.salesOrders.getById(data.salesOrderId) : null;
    const creditOverrideReason = opts.creditOverrideReason?.trim() || undefined;
    if (order) {
      if (order.shortClosed) {
        throw new Error('Sales order was short-closed; no further deliveries can be created');
      }
      if (order.status !== 'approved' && order.status !== 'partially_delivered') {
        throw new Error('Deliveries can only be created against an approved sales order');
      }
      const delivered = await this.getDeliveredByProduct(order.id);
      this.assertDeliveryWithinOrdered(order, delivered, data.items);
      // Credit-limit gate (G06): shipping commits goods, so a delivery must
      // not be created when the customer is over-limit. Mirrors the
      // confirmSalesOrder call exactly (same amount, same exclusion) so the
      // order's undelivered remainder is not double-counted.
      await customerInvoiceService.assertWithinCreditLimit(order.customerId, order.total, {
        excludeOrderId: order.id,
        overrideReason: creditOverrideReason,
      });
    }

    // VAT follows the order's header tax pro-rata by delivered value, so each
    // partial delivery (and later each return) carries its exact VAT share.
    let taxTotal = 0;
    if (order) {
      const orderValue = order.items.reduce((s, l) => s + l.totalPrice, 0);
      const deliveryValue = data.items.reduce((s, l) => s + l.totalPrice, 0);
      taxTotal = orderValue > 0 ? Math.round(((order.tax ?? 0) * deliveryValue) / orderValue * 100) / 100 : 0;
    }

    const deliveryNumber = await documentNumberService.next('DEL');
    const pickNumber = await documentNumberService.next('PCK');
    const deliveryCreditOverride =
      order && creditOverrideReason ? { reason: creditOverrideReason, orderTotal: order.total } : undefined;
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.DELIVERIES));
        const docData = { ...data, deliveryNumber, status: 'pending' as const, taxTotal };
        ctx.set(ref, docData);
        // Every delivery opens a pick workflow: picker confirms per-line
        // quantities (bins/lots) and packs before completion.
        const pickRef = doc(ctx.collectionRef(COLLECTIONS.PICK_LISTS));
        const pickLines: PickListLine[] = data.items.map((item) => ({
          productId: item.productId,
          productCode: item.productCode,
          productName: item.productName,
          unit: item.unit,
          requiredQty: item.quantity,
          pickedQty: 0,
        }));
        ctx.set(pickRef, {
          pickNumber,
          deliveryId: ref.id,
          salesOrderId: data.salesOrderId,
          warehouseId: data.warehouseId,
          status: 'draft' as const,
          lines: pickLines,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });
        if (deliveryCreditOverride) {
          ctx.addAuditEntry('CREDIT_OVERRIDE', COLLECTIONS.DELIVERIES, ref.id, {
            deliveryNumber,
            reason: deliveryCreditOverride.reason,
            orderTotal: deliveryCreditOverride.orderTotal,
          });
        }
        return { id: ref.id, ...docData } as Delivery;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.DELIVERIES,
        resourceId: (r) => r.id,
        metadata: { data },
      },
    });
  }

  /** Dispatch step: pending → shipped (records carrier/tracking). */
  async shipDelivery(id: string, shipment: { carrier?: string; trackingNumber?: string } = {}): Promise<void> {
    const delivery = await this.deliveries.getById(id);
    if (!delivery) throw new Error('Delivery not found');
    if (delivery.status !== 'pending') throw new Error('Only pending deliveries can be shipped');
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.DELIVERIES, id);
        const snap = await ctx.get(ref);
        if (!snap.data()) throw new Error('Delivery not found');
        if (snap.data()?.status !== 'pending') throw new Error('Only pending deliveries can be shipped');
        ctx.update(ref, {
          status: 'shipped',
          carrier: shipment.carrier,
          trackingNumber: shipment.trackingNumber,
          shippedBy: ctx.userId,
          shippedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'SHIPPED',
        resource: COLLECTIONS.DELIVERIES,
        resourceId: id,
        metadata: { deliveryNumber: delivery.deliveryNumber, ...shipment },
      },
    });
  }

  /** Short-close an approved/partially-delivered order: remainders are cancelled. */
  async shortCloseSalesOrder(id: string, reason: string): Promise<void> {
    const order = await this.salesOrders.getById(id);
    if (!order) throw new Error('Sales order not found');
    if (!reason?.trim()) throw new Error('A short-close reason is required');
    if (order.status !== 'approved' && order.status !== 'partially_delivered') {
      throw new Error('Only approved or partially delivered sales orders can be short-closed');
    }
    if (order.shortClosed) throw new Error('Sales order is already short-closed');
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    // Short-closing abandons the undelivered remainder, so its stock
    // reservation must be released back to availability — exactly what
    // cancelSalesOrder does for the full order. Reserved-only (never
    // reserved-by-product? same thing): release per product, capped by the
    // undelivered remainder so partially delivered lines don't release
    // more than they still hold.
    const delivered = await this.getDeliveredByProduct(id);
    const remainingByProduct = new Map<string, number>();
    for (const line of order.items) {
      const remaining = Math.max(0, line.quantity - (delivered.get(line.productId) ?? 0));
      if (remaining > 0) remainingByProduct.set(line.productId, (remainingByProduct.get(line.productId) ?? 0) + remaining);
    }
    const preFetched = order.warehouseId && remainingByProduct.size > 0
      ? await Promise.all(
          [...remainingByProduct.entries()].map(async ([productId, remaining]) => {
            const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
              productId, order.warehouseId!,
            );
            return { productId, remaining, stockLevelId };
          }),
        )
      : [];

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SALES_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as SalesOrder | undefined;
        if (!data) throw new Error('Sales order not found');
        if (data.status !== 'approved' && data.status !== 'partially_delivered') {
          throw new Error('Only approved or partially delivered sales orders can be short-closed');
        }
        if (data.shortClosed) throw new Error('Sales order is already short-closed');

        // READ phase: release reads every stock level before any write.
        const stockReads = preFetched.length > 0
          ? await Promise.all(
              preFetched.map(async (item) => ({
                item,
                snap: await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId)),
              })),
            )
          : [];
        for (const { item, snap: stockSnap } of stockReads) {
          const stockData = stockSnap.data() as StockLevel | null;
          if (!stockData) continue;
          const quantityNow = InventoryTransactionService.num(stockData.quantity);
          const reservedNow = InventoryTransactionService.num(stockData.reservedQuantity);
          const heldNow = InventoryTransactionService.num(stockData.quarantinedQuantity) + InventoryTransactionService.num(stockData.blockedQuantity);
          // Release at most what is reserved for this product (never dip below 0).
          const releaseQty = Math.min(item.remaining, reservedNow);
          const reservedQuantity = Math.max(0, reservedNow - releaseQty);
          ctx.update(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId), {
            reservedQuantity,
            availableQuantity: quantityNow - reservedQuantity - heldNow,
          });
        }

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
        action: 'SO_SHORT_CLOSED',
        resource: COLLECTIONS.SALES_ORDERS,
        resourceId: id,
        metadata: {
          soNumber: order.soNumber,
          reason: reason.trim(),
          releasedReservations: preFetched.map((item) => ({ productId: item.productId, quantity: item.remaining })),
        },
      },
    });
  }

  async confirmSalesOrder(id: string, opts: { creditOverrideReason?: string } = {}): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SALES_APPROVE);

    const order = await this.salesOrders.getById(id);
    if (!order) throw new Error('Sales order not found');
    if (order.status !== 'pending') throw new Error('Only pending sales orders can be confirmed');
    if (!order.warehouseId) throw new Error('Sales order must have a warehouse to reserve stock');

    // Credit-limit gate: confirming reserves stock and commits exposure.
    const creditOverrideReason = opts.creditOverrideReason?.trim() || undefined;
    await customerInvoiceService.assertWithinCreditLimit(order.customerId, order.total, {
      excludeOrderId: id,
      overrideReason: creditOverrideReason,
    });

    const preFetched = await Promise.all(
      order.items.map(async (item) => {
        const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
          item.productId, order.warehouseId!,
        );
        return { ...item, stockLevelId };
      }),
    );

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SALES_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Sales order not found');
        if (data.status !== 'pending') throw new Error('Only pending sales orders can be confirmed');

        // READ phase — every reserve reads its level before any write (real
        // SDK rejects read-after-write; second iteration would read after
        // first iteration's update).
        const stockReads = await Promise.all(
          preFetched.map(async (item) => ({
            item,
            snap: await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId)),
          })),
        );
        for (const { item, snap: stockSnap } of stockReads) {
          const stockData = stockSnap.data();
          if (!stockData) throw new Error(`Stock level not found for reservation (product ${item.productName ?? item.productId})`);
          const quantityNow = InventoryTransactionService.num(stockData.quantity);
          const reservedNow = InventoryTransactionService.num(stockData.reservedQuantity);
          const heldNow = InventoryTransactionService.num((stockData as Partial<StockLevel>).quarantinedQuantity) + InventoryTransactionService.num((stockData as Partial<StockLevel>).blockedQuantity);
          const availableNow = typeof stockData.availableQuantity === 'number' ? stockData.availableQuantity : quantityNow - reservedNow - heldNow;
          if (availableNow < item.quantity) {
            throw new Error(`Insufficient available stock for ${item.productName ?? item.productId}: have ${availableNow}, need ${item.quantity}`);
          }
          const reservedQuantity = reservedNow + item.quantity;
          ctx.update(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId), {
            reservedQuantity,
            availableQuantity: quantityNow - reservedQuantity - heldNow,
          });
        }

        ctx.update(ref, {
          status: 'approved',
          approvedBy: ctx.userId,
          approvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (creditOverrideReason) {
          ctx.addAuditEntry('CREDIT_OVERRIDE', COLLECTIONS.SALES_ORDERS, id, {
            soNumber: order.soNumber,
            reason: creditOverrideReason,
            orderTotal: order.total,
          });
        }
      },
      audit: {
        action: 'CONFIRMED',
        resource: COLLECTIONS.SALES_ORDERS,
        resourceId: id,
        metadata: {
          soNumber: order.soNumber,
          previousStatus: order.status,
          newStatus: 'approved',
          warehouseId: order.warehouseId,
          items: order.items,
          creditOverrideReason: creditOverrideReason ?? null,
        },
      },
    });

    // Fan out: sales approvers see new confirmations for oversight; the
    // AR/credit team cares because exposure just committed.
    await notifyUsers({
      permissions: [Permissions.SALES_APPROVE, Permissions.ACCOUNTING_WRITE],
      excludeUserIds: [],
      title: 'تم تأكيد أمر بيع',
      message: `تم تأكيد أمر البيع ${order.soNumber} وحجز المخزون المرتبط به.`,
      type: 'success',
      link: '/sales/orders',
    });
  }

  async cancelSalesOrder(id: string, reason?: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    const order = await this.salesOrders.getById(id);
    if (!order) throw new Error('Sales order not found');
    if (order.status === 'completed' || order.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already cancelled sales order');
    }

    const preFetched = order.status === 'approved' && order.warehouseId
      ? await Promise.all(
          order.items.map(async (item) => {
            const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
              item.productId, order.warehouseId!,
            );
            return { ...item, stockLevelId };
          }),
        )
      : [];

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SALES_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Sales order not found');
        if (data.status === 'completed' || data.status === 'cancelled') {
          throw new Error('Cannot cancel a completed or already cancelled sales order');
        }

        // READ phase for release (only when approved) — same read-before-write
        // discipline as confirm: second release would read after first's update.
        let stockReads: Array<{ item: typeof preFetched[number]; snap: Awaited<ReturnType<typeof ctx.get>> }> = [];
        if (data.status === 'approved' && order.warehouseId) {
          stockReads = await Promise.all(
            preFetched.map(async (item) => ({
              item,
              snap: await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId)),
            })),
          );
        }
        if (data.status === 'approved' && order.warehouseId) {
          for (const { item, snap: stockSnap } of stockReads) {
            const stockData = stockSnap.data() as StockLevel | null;
            if (!stockData) continue;
            const quantityNow = stockData.quantity;
            const reservedNow = stockData.reservedQuantity;
            const heldNow = InventoryTransactionService.num(stockData.quarantinedQuantity) + InventoryTransactionService.num(stockData.blockedQuantity);
            const reservedQuantity = Math.max(0, reservedNow - item.quantity);
            ctx.update(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId), {
              reservedQuantity,
              availableQuantity: quantityNow - reservedQuantity - heldNow,
            });
          }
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
        action: 'CANCELLED',
        resource: COLLECTIONS.SALES_ORDERS,
        resourceId: id,
        metadata: {
          soNumber: order.soNumber,
          previousStatus: order.status,
          newStatus: 'cancelled',
          releasedStock: preFetched.map((item) => ({ productId: item.productId, quantity: item.quantity })),
          ...(reason !== undefined ? { reason } : {}),
        },
      },
    });
  }

  async completeDelivery(id: string): Promise<void> {
    await AuthorizationService.requireAllPermissions([
      Permissions.SALES_WRITE,
      Permissions.INVENTORY_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const delivery = await this.deliveries.getById(id);
    if (!delivery) throw new Error('Delivery not found');
    if (delivery.status !== 'pending' && delivery.status !== 'shipped') {
      throw new Error('Only pending or shipped deliveries can be completed');
    }

    // Quality gate (additive): block only when an open NCR for the same
    // product was judged bad (scrap / return-to-supplier) or is critical and
    // still unjudged. Minor/major open NCRs don't halt daily sales. Runs
    // outside the transaction (queries can't run inside one on the client SDK).
    for (const item of delivery.items) {
      const openNcrs = await qualityService.getOpenNcrsForProduct(item.productId);
      const blocking = openNcrs.filter(
        (n) =>
          n.disposition === 'scrap' ||
          n.disposition === 'return_to_supplier' ||
          (!n.disposition && n.severity === 'critical'),
      );
      if (blocking.length > 0) {
        throw new Error(
          `لا يمكن إتمام التوصيل: يوجد تقرير عدم مطابقة مفتوح يمنع بيع ${item.productName} (${blocking.map((n) => n.ncrNumber).join('، ')})`,
        );
      }
    }

    const preFetched = await Promise.all(
      delivery.items.map(async (item) => {
        const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
          item.productId, delivery.warehouseId,
        );
        return { ...item, stockLevelId };
      }),
    );

    // Fetch product costs for COGS calculation
    const productCosts = new Map<string, number>();
    for (const item of delivery.items) {
      const product = await this.productsService.getById(item.productId);
      if (product) {
        productCosts.set(item.productId, product.costPrice);
      } else {
        productCosts.set(item.productId, 0);
      }
    }

    const customer = await this.customers.getById(delivery.customerId);
    if (!customer) throw new Error('Customer not found');

    const linkedOrder = delivery.salesOrderId
      ? await this.salesOrders.getById(delivery.salesOrderId)
      : null;
    const soNumber = linkedOrder?.soNumber ?? '';
    // Legacy deliveries predate stored taxTotal: recompute the same pro-rata
    // share from the linked order so the JE still carries exact VAT.
    let deliveryTax = (delivery as { taxTotal?: number }).taxTotal;
    if (deliveryTax == null && linkedOrder) {
      const orderValue = linkedOrder.items.reduce((s, l) => s + l.totalPrice, 0);
      const deliveryValue = delivery.items.reduce((s, l) => s + l.totalPrice, 0);
      deliveryTax = orderValue > 0 ? Math.round(((linkedOrder.tax ?? 0) * deliveryValue) / orderValue * 100) / 100 : 0;
    }
    deliveryTax = deliveryTax ?? 0;

    // Option A: resolve and prepare the accounting entry BEFORE the transaction
    // (documentNumberService runs its own transaction and resolveEntry reads
    // settings/accounts non-transactionally — neither can run inside the
    // pending transaction). The journal is then posted INLINE inside the same
    // business transaction as the delivery/inventory writes, so completion is
    // atomic on the real SDK.
    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }

    const entryDate = new Date();
    const entryNumber = await documentNumberService.next('JE');
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SALES_DELIVERY',
      sourceDocumentId: id,
      sourceModule: 'sales',
      description: `Delivery ${delivery.deliveryNumber} - ${customer.name}`,
      entryDate,
      data: {
        deliveryNumber: delivery.deliveryNumber,
        deliveryId: id,
        soNumber,
        customerId: delivery.customerId,
        customerName: customer.name,
        taxTotal: deliveryTax,
        costCenterId: (linkedOrder as unknown as { costCenterId?: string })?.costCenterId,
        items: delivery.items.map((item) => ({
          productId: item.productId,
          productCode: item.productCode,
          productName: item.productName,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          unitCost: productCosts.get(item.productId) ?? 0,
          totalPrice: item.totalPrice,
          totalCost: (productCosts.get(item.productId) ?? 0) * item.quantity,
        })),
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this delivery.',
        'autoPostDisabledOrAccountMissing',
      );
    }

    // The sales-delivery journal lines (Dr AR / Cr Rev + Dr COGS / Cr Inv)
    // come from the AccountingEventHandler's resolveEntry — the single source
    // of truth for posting logic. Balance upserts need the resolved Account
    // objects, resolved here (before the transaction).
    const salesLines: JournalLine[] = resolved.lines.map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
    }));
    const accountIds = [...new Set(salesLines.map((l) => l.accountId))];
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));

    // Cumulative delivered quantities (completed deliveries only, excluding
    // this one) for the partial-vs-complete decision inside the transaction.
    const priorDelivered = delivery.salesOrderId
      ? await this.getDeliveredByProduct(delivery.salesOrderId)
      : new Map<string, number>();

    // Pick/pack gate: an open (draft/picking) pick list means the warehouse
    // has not confirmed the pick — completion is blocked. Deliveries that
    // predate pick lists (none exist) keep the legacy path.
    const pickLists = await this.getPickListsByDelivery(id);
    const openPick = pickLists.find((p) => p.status === 'draft' || p.status === 'picking');
    if (openPick) {
      throw new Error(`Pick list ${openPick.pickNumber} must be packed before completing delivery ${delivery.deliveryNumber}`);
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase — every read happens before any write (the real SDK
        // enforces read-before-write inside a transaction).
        const deliveryRef = ctx.docRef(COLLECTIONS.DELIVERIES, id);
        const deliverySnap = await ctx.get(deliveryRef);
        const deliveryData = deliverySnap.data();
        if (!deliveryData) throw new Error('Delivery not found');
        if (deliveryData.status !== 'pending' && deliveryData.status !== 'shipped') {
          throw new Error('Only pending or shipped deliveries can be completed');
        }

        // Period race: re-validate inside the transaction before any write.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);

        // Pre-read every affected stock level (sufficiency + current balances)
        // so the inventory phase below is writes-only.
        const stockReads = await Promise.all(
          preFetched.map(async (item) => {
            const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId);
            const snap = await ctx.get(ref);
            const data = snap.data() as StockLevel | undefined;
            if (!data) throw new Error(`Stock level not found for product ${item.productId}`);
            if ((data.quantity ?? 0) < item.quantity) {
              throw new Error(
                `Insufficient stock for ${item.productName} in warehouse ${deliveryData.warehouseId ?? '?'}: ` +
                `have ${data.quantity}, need ${item.quantity} (short ${item.quantity - (data.quantity ?? 0)}). ` +
                `Receive stock, reduce the delivery, or enable negative-stock for this warehouse in Settings → Warehouses.`,
              );
            }
            return { item, ref, data };
          }),
        );

        const soRef = delivery.salesOrderId
          ? ctx.docRef(COLLECTIONS.SALES_ORDERS, delivery.salesOrderId)
          : null;
        const soSnap = soRef ? await ctx.get(soRef) : null;
        const soData = soSnap?.data();

        // Re-read pick lists in-transaction (they gate completion).
        const pickReads = await Promise.all(
          pickLists.map(async (p) => ({
            ref: ctx.docRef(COLLECTIONS.PICK_LISTS, p.id),
            snap: await ctx.get(ctx.docRef(COLLECTIONS.PICK_LISTS, p.id)),
          })),
        );
        for (const { snap } of pickReads) {
          const status = snap.data()?.status;
          if (status === 'draft' || status === 'picking') {
            throw new Error('A pick list for this delivery is still open; pack it before completing');
          }
        }

        // Upsert the journal's account balances within the same transaction —
        // it runs its own read-then-write phase, so it must come AFTER all
        // other reads and BEFORE the first write.
        await accountBalanceService.upsertBalances(period.id, salesLines, accounts, ctx);

        // Post the sales-delivery journal (Dr AR / Cr Rev, Dr COGS / Cr Inv) inline.
        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          sourceModule: 'sales',
          sourceDocumentId: id,
          sourceDocumentType: 'sales_delivery',
          description: `Delivery ${delivery.deliveryNumber} - ${customer.name}`,
          currency: resolved.currency,
          lines: salesLines,
          totalDebit: salesLines.reduce((s, l) => s + l.debit, 0),
          totalCredit: salesLines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        // WRITE phase — inventory: decrement + release the reservation, record
        // the movement (each is a pure write against the pre-read data).
        for (const { item, ref, data } of stockReads) {
          const quantityNow = data.quantity ?? 0;
          const reservedNow = InventoryTransactionService.num(data.reservedQuantity);
          const heldNow = InventoryTransactionService.num((data as Partial<StockLevel>).quarantinedQuantity) + InventoryTransactionService.num((data as Partial<StockLevel>).blockedQuantity);
          const reservedQuantity = Math.max(0, reservedNow - item.quantity);
          ctx.update(ref, {
            quantity: quantityNow - item.quantity,
            reservedQuantity,
            availableQuantity: (quantityNow - item.quantity) - reservedQuantity - heldNow,
          });

          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: delivery.warehouseId,
            movementType: 'out',
            quantity: item.quantity,
            referenceType: 'delivery',
            referenceId: id,
            notes: `Delivery ${delivery.deliveryNumber} for sales order ${delivery.salesOrderId}`,
          });
        }

        ctx.update(deliveryRef, {
          status: 'completed',
          completedBy: ctx.userId,
          completedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        // Close out packed pick lists with the delivery (single atomic unit —
        // a packed pick can never complete two deliveries).
        for (const { ref, snap } of pickReads) {
          if (snap.data()?.status === 'packed') {
            ctx.update(ref, { status: 'completed', completedAt: Timestamp.now(), updatedAt: serverTimestamp() });
          }
        }

        // Partial-delivery accounting: the order is completed only when every
        // line is fully delivered (including this delivery), else partially
        // delivered. Orders that don't exist (legacy) or were short-closed
        // are left alone / rejected respectively.
        if (soRef && soData && (soData.status === 'approved' || soData.status === 'partially_delivered')) {
          if ((soData as SalesOrder).shortClosed) {
            throw new Error('Sales order was short-closed; this delivery can no longer be completed');
          }
          const orderedByProduct = new Map<string, number>();
          for (const line of (soData as SalesOrder).items ?? []) {
            orderedByProduct.set(line.productId, (orderedByProduct.get(line.productId) ?? 0) + line.quantity);
          }
          const cumulative = new Map(priorDelivered);
          for (const item of delivery.items) {
            cumulative.set(item.productId, (cumulative.get(item.productId) ?? 0) + item.quantity);
          }
          const allDelivered = [...orderedByProduct.entries()].every(
            ([productId, orderedQty]) => (cumulative.get(productId) ?? 0) + 1e-9 >= orderedQty,
          );
          ctx.update(soRef, {
            status: allDelivered ? 'completed' : 'partially_delivered',
            ...(allDelivered ? {
              completedBy: ctx.userId,
              completedAt: serverTimestamp(),
            } : {}),
            updatedAt: serverTimestamp(),
          });
        }

        ctx.addAuditEntry('COMPLETED', COLLECTIONS.DELIVERIES, id, {
          deliveryNumber: delivery.deliveryNumber,
          salesOrderId: delivery.salesOrderId,
          items: delivery.items,
          warehouseId: delivery.warehouseId,
        });
      },
      audit: {
        action: 'COMPLETED',
        resource: COLLECTIONS.DELIVERIES,
        resourceId: id,
        metadata: {
          deliveryNumber: delivery.deliveryNumber,
          salesOrderId: delivery.salesOrderId,
          items: delivery.items,
          warehouseId: delivery.warehouseId,
        },
      },
    });
  }

  // ── Sales returns (goods back from customer) ────────────────────

  /** Posted-return totals per product for one delivery. */
  async getReturnedByDelivery(deliveryId: string): Promise<Map<string, number>> {
    const snap = await getDocs(
      query(
        collection(db, COLLECTIONS.SALES_RETURNS),
        where('deliveryId', '==', deliveryId),
        where('status', '==', 'posted'),
      ),
    );
    const returned = new Map<string, number>();
    for (const d of snap.docs) {
      for (const item of (d.data() as SalesReturn).items ?? []) {
        returned.set(item.productId, (returned.get(item.productId) ?? 0) + item.quantity);
      }
    }
    return returned;
  }

  private assertReturnWithinDelivered(
    delivery: Delivery,
    alreadyReturned: Map<string, number>,
    incoming: SalesReturn['items'],
  ): void {
    const deliveredByProduct = new Map<string, number>();
    for (const line of delivery.items) {
      deliveredByProduct.set(line.productId, (deliveredByProduct.get(line.productId) ?? 0) + line.quantity);
    }
    for (const item of incoming) {
      if (!item.productId || !(item.quantity > 0)) {
        throw new Error(`Invalid return line for product ${item.productName ?? item.productId}: quantity must be positive`);
      }
      const deliveredQty = deliveredByProduct.get(item.productId) ?? 0;
      if (deliveredQty <= 0) {
        throw new Error(`Product ${item.productName ?? item.productId} was not delivered on ${delivery.deliveryNumber}`);
      }
      const cumulative = (alreadyReturned.get(item.productId) ?? 0) + item.quantity;
      if (cumulative - deliveredQty > 1e-9) {
        throw new Error(
          `Return exceeds delivered quantity for ${item.productName ?? item.productId}: delivered ${deliveredQty}, already returned ${alreadyReturned.get(item.productId) ?? 0}, incoming ${item.quantity}`,
        );
      }
    }
  }

  // ── Pick / packing workflow ────────────────────────────────────

  async getPickListsByDelivery(deliveryId: string): Promise<PickList[]> {
    return this.pickLists.query({
      constraints: [where('deliveryId', '==', deliveryId)],
      orderByField: 'createdAt',
      orderDirection: 'asc',
    });
  }

  /**
   * Pick detail: each line enriched with live bin balances and FEFO lot
   * candidates so the picker sees warehouse/bin/lot quantities in one read.
   */
  async getPickListDetail(pickId: string): Promise<{
    pick: PickList;
    lines: Array<{
      line: PickListLine;
      onHand: number;
      bins: Array<{ binId: string; quantity: number }>;
      fefoLots: Array<{ lotId: string; lotNumber: string; available: number; expiry: Date | null }>;
    }>;
  }> {
    const pick = await this.pickLists.getById(pickId);
    if (!pick) throw new Error('Pick list not found');
    const lines = await Promise.all(pick.lines.map(async (line) => {
      const [levels, binBalances, lots] = await Promise.all([
        InventoryTransactionService.resolveStockLevelId(line.productId, pick.warehouseId).then(
          async ({ id }) => this.stockLevels.getById(id).catch(() => null),
        ).catch(() => null),
        this.binBalances.query({
          constraints: [where('productId', '==', line.productId), where('warehouseId', '==', pick.warehouseId)],
        }).catch(() => []),
        lotService.getLotsByProduct(line.productId, pick.warehouseId).catch(() => []),
      ]);
      const fefo = lots
        .filter((l) => {
          try {
            LotService.assertLotPickable(l);
            return true;
          } catch {
            return false;
          }
        })
        .map((l) => {
          const exp = LotService.lotExpiryTime(l);
          return { lotId: l.id, lotNumber: l.lotNumber, available: l.availableQuantity ?? 0, expiry: exp == null ? null : new Date(exp) };
        })
        .sort((a, b) => (a.expiry?.getTime() ?? Number.POSITIVE_INFINITY) - (b.expiry?.getTime() ?? Number.POSITIVE_INFINITY));
      return {
        line,
        onHand: (levels as { quantity?: number } | null)?.quantity ?? 0,
        bins: binBalances.map((b) => ({ binId: b.binId, quantity: b.quantity })),
        fefoLots: fefo,
      };
    }));
    return { pick, lines };
  }

  /**
   * Record a pick against one line. Cumulative picks cannot exceed the
   * required quantity nor the physical on-hand stock. No stock movement is
   * written here — decrement happens once at delivery completion, so a
   * pick can never double-decrement.
   */
  async pickLine(
    pickId: string,
    productId: string,
    quantity: number,
    opts: { binId?: string; lotId?: string } = {},
  ): Promise<void> {
    if (!(quantity > 0)) throw new Error('Pick quantity must be positive');
    const pick = await this.pickLists.getById(pickId);
    if (!pick) throw new Error('Pick list not found');
    if (pick.status !== 'draft' && pick.status !== 'picking') {
      throw new Error('Only draft or picking lists can be picked');
    }
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, pick.warehouseId);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PICK_LISTS, pickId);
        const snap = await ctx.get(ref);
        const data = snap.data() as PickList | undefined;
        if (!data) throw new Error('Pick list not found');
        if (data.status !== 'draft' && data.status !== 'picking') {
          throw new Error('Only draft or picking lists can be picked');
        }
        const levelSnap = await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId));
        const onHand = InventoryTransactionService.num((levelSnap.data() as { quantity?: unknown } | undefined)?.quantity);

        const lines = data.lines.map((line) => {
          if (line.productId !== productId) return line;
          const picked = (line.pickedQty ?? 0) + quantity;
          if (picked - line.requiredQty > 1e-9) {
            throw new Error(`Pick exceeds required quantity for ${line.productName ?? productId}: required ${line.requiredQty}, already picked ${line.pickedQty ?? 0}`);
          }
          if (picked - onHand > 1e-9) {
            throw new Error(`Pick exceeds on-hand stock for ${line.productName ?? productId}: on hand ${onHand}`);
          }
          return { ...line, pickedQty: picked, binId: opts.binId ?? line.binId, lotId: opts.lotId ?? line.lotId };
        });
        if (!data.lines.some((l) => l.productId === productId)) {
          throw new Error(`Product ${productId} is not on pick list`);
        }
        ctx.update(ref, { lines, status: 'picking', updatedAt: serverTimestamp() });
        ctx.addAuditEntry('PICK_LINE', COLLECTIONS.PICK_LISTS, pickId, {
          productId, quantity, binId: opts.binId, lotId: opts.lotId,
        });
      },
      audit: {
        action: 'PICK_LINE',
        resource: COLLECTIONS.PICK_LISTS,
        resourceId: pickId,
        metadata: { productId, quantity },
      },
    });
  }

  /**
   * Pack confirmation: at least one picked line required; short packs are
   * allowed and recorded (partial picking stays auditable).
   */
  async packPickList(pickId: string): Promise<void> {
    const pick = await this.pickLists.getById(pickId);
    if (!pick) throw new Error('Pick list not found');
    if (pick.status !== 'draft' && pick.status !== 'picking') {
      throw new Error('Only draft or picking lists can be packed');
    }
    if (!pick.lines.some((l) => (l.pickedQty ?? 0) > 0)) {
      throw new Error('Cannot pack an empty pick list: pick at least one line');
    }
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PICK_LISTS, pickId);
        const snap = await ctx.get(ref);
        const data = snap.data() as PickList | undefined;
        if (!data) throw new Error('Pick list not found');
        if (data.status !== 'draft' && data.status !== 'picking') {
          throw new Error('Only draft or picking lists can be packed');
        }
        const shortfall = data.lines
          .filter((l) => (l.pickedQty ?? 0) < l.requiredQty)
          .map((l) => ({ productId: l.productId, required: l.requiredQty, picked: l.pickedQty ?? 0 }));
        ctx.update(ref, { status: 'packed', packedBy: ctx.userId, packedAt: Timestamp.now(), updatedAt: serverTimestamp() });
        ctx.addAuditEntry('PICK_PACKED', COLLECTIONS.PICK_LISTS, pickId, {
          shortfall,
          fullyPicked: shortfall.length === 0,
        });
      },
      audit: {
        action: 'PICK_PACKED',
        resource: COLLECTIONS.PICK_LISTS,
        resourceId: pickId,
        metadata: { pickNumber: pick.pickNumber, deliveryId: pick.deliveryId },
      },
    });
  }

  async cancelPickList(pickId: string): Promise<void> {
    const pick = await this.pickLists.getById(pickId);
    if (!pick) throw new Error('Pick list not found');
    if (pick.status === 'completed' || pick.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already-cancelled pick list');
    }
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PICK_LISTS, pickId);
        const snap = await ctx.get(ref);
        if (!snap.data()) throw new Error('Pick list not found');
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'PICK_CANCELLED',
        resource: COLLECTIONS.PICK_LISTS,
        resourceId: pickId,
        metadata: { pickNumber: pick.pickNumber },
      },
    });
  }

  async createSalesReturn(data: SalesReturnCreate): Promise<SalesReturn> {
    const delivery = await this.deliveries.getById(data.deliveryId);
    if (!delivery) throw new Error('Delivery not found');
    if (delivery.status !== 'completed') throw new Error('Sales returns can only be created against a completed delivery');
    if (!data.reason?.trim()) throw new Error('A return reason is required');
    if (!data.items || data.items.length === 0) throw new Error('Sales return must contain at least one line');
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    const alreadyReturned = await this.getReturnedByDelivery(data.deliveryId);
    this.assertReturnWithinDelivered(delivery, alreadyReturned, data.items);

    // Optional NCR link (traceability only — disposition stays with quality):
    // must be open, and when it names a product it must be on this return.
    let ncrNumber: string | undefined;
    if (data.ncrId) {
      const ncr = await qualityService.getNcrById(data.ncrId);
      if (!ncr) throw new Error('Linked NCR not found');
      if (ncr.status === 'closed' || ncr.status === 'cancelled') throw new Error(`Linked NCR ${ncr.ncrNumber} is not open`);
      if (ncr.productId && !data.items.some((i) => i.productId === ncr.productId)) {
        throw new Error(`Linked NCR ${ncr.ncrNumber} is for a product not on this return`);
      }
      ncrNumber = ncr.ncrNumber;
    }

    // VAT follows the delivery VAT pro-rata by returned value.
    const deliveryValue = delivery.items.reduce((s, l) => s + l.totalPrice, 0);
    const returnValue = data.items.reduce((s, l) => s + l.totalPrice, 0);
    const returnTax = deliveryValue > 0
      ? Math.round(((delivery.taxTotal ?? 0) * returnValue) / deliveryValue * 100) / 100
      : 0;

    const returnNumber = await documentNumberService.next('SRT');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.SALES_RETURNS));
        const docData = {
          ...data,
          reason: data.reason.trim(),
          returnNumber,
          customerId: delivery.customerId,
          taxTotal: returnTax,
          ncrNumber,
          status: 'draft' as const,
          returnedBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as SalesReturn;
      },
      audit: {
        action: 'SALES_RETURN_CREATED',
        resource: COLLECTIONS.SALES_RETURNS,
        resourceId: (r) => r.id,
        metadata: { returnNumber, deliveryId: data.deliveryId, ncrId: data.ncrId },
      },
    });
  }

  /** Posted sales returns linked to one NCR (traceability from quality). */
  async getSalesReturnsForNcr(ncrId: string): Promise<SalesReturn[]> {
    return this.salesReturns.query({
      constraints: [where('ncrId', '==', ncrId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
  }

  async postSalesReturn(id: string): Promise<void> {
    const ret = await this.salesReturns.getById(id);
    if (!ret) throw new Error('Sales return not found');
    if (ret.status !== 'draft') throw new Error('Only draft sales returns can be posted');

    const delivery = await this.deliveries.getById(ret.deliveryId);
    if (!delivery) throw new Error('Associated delivery not found');
    if (delivery.status !== 'completed') throw new Error('Sales returns can only be posted against a completed delivery');
    const customer = await this.customers.getById(delivery.customerId);
    if (!customer) throw new Error('Customer not found');

    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    const alreadyReturned = await this.getReturnedByDelivery(ret.deliveryId);
    this.assertReturnWithinDelivered(delivery, alreadyReturned, ret.items);

    const preFetched = await Promise.all(
      ret.items.map(async (item) => {
        const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(item.productId, ret.warehouseId);
        return { ...item, stockLevelId };
      }),
    );
    const productCosts = new Map<string, number>();
    for (const item of ret.items) {
      const product = await this.productsService.getById(item.productId);
      productCosts.set(item.productId, product?.costPrice ?? 0);
    }

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }
    const entryDate = new Date();
    const entryNumber = await documentNumberService.next('JE');
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    // costCenter from linked SO if available
    const linkedOrderForReturn = delivery.salesOrderId ? await this.salesOrders.getById(delivery.salesOrderId) : null;
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SALES_RETURN',
      sourceDocumentId: id,
      sourceModule: 'sales',
      description: `Sales Return ${ret.returnNumber} - ${customer.name}`,
      entryDate,
      data: {
        returnNumber: ret.returnNumber,
        returnId: id,
        deliveryNumber: delivery.deliveryNumber,
        customerId: delivery.customerId,
        customerName: customer.name,
        taxTotal: ret.taxTotal ?? 0,
        costCenterId: (linkedOrderForReturn as unknown as { costCenterId?: string })?.costCenterId,
        items: ret.items.map((item) => ({
          productId: item.productId,
          productCode: item.productCode,
          productName: item.productName,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          totalPrice: item.totalPrice,
          unitCost: productCosts.get(item.productId) ?? 0,
          totalCost: (productCosts.get(item.productId) ?? 0) * item.quantity,
        })),
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this sales return.',
        'autoPostDisabledOrAccountMissing',
      );
    }
    const returnLines: JournalLine[] = resolved.lines.map((l, idx) => ({ ...l, id: `line-${idx + 1}` }));
    const accountIds = [...new Set(returnLines.map((l) => l.accountId))];
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));

    await runBusinessTransaction({
      operation: async (ctx) => {
        const retRef = ctx.docRef(COLLECTIONS.SALES_RETURNS, id);
        const retSnap = await ctx.get(retRef);
        if (retSnap.data()?.status !== 'draft') throw new Error('Only draft sales returns can be posted');

        const delRef = ctx.docRef(COLLECTIONS.DELIVERIES, ret.deliveryId);
        const delSnap = await ctx.get(delRef);
        if (delSnap.data()?.status !== 'completed') {
          throw new Error('Sales returns can only be posted against a completed delivery');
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

        await accountBalanceService.upsertBalances(period.id, returnLines, accounts, ctx);

        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          sourceModule: 'sales',
          sourceDocumentId: id,
          sourceDocumentType: 'sales_return',
          description: `Sales Return ${ret.returnNumber} - ${customer.name}`,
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
            ctx.set(ref, {
              productId: item.productId,
              warehouseId: ret.warehouseId,
              productName: item.productName,
              productCode: item.productCode,
              quantity: item.quantity,
              reservedQuantity: 0,
              availableQuantity: item.quantity,
              quarantinedQuantity: 0,
              blockedQuantity: 0,
              minimumStockLevel: 0,
            });
          } else {
            const newQuantity = (data.quantity ?? 0) + item.quantity;
            const reservedNow = InventoryTransactionService.num(data.reservedQuantity);
            const heldNow = InventoryTransactionService.num(data.quarantinedQuantity) + InventoryTransactionService.num(data.blockedQuantity);
            ctx.update(ref, { quantity: newQuantity, availableQuantity: newQuantity - reservedNow - heldNow });
          }
          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: ret.warehouseId,
            movementType: 'in',
            quantity: item.quantity,
            referenceType: 'sales_return',
            referenceId: id,
            notes: `Sales return ${ret.returnNumber} against delivery ${delivery.deliveryNumber}`,
          });
        }

        ctx.update(retRef, { status: 'posted', postedAt: Timestamp.now(), postedEntryId: jeRef.id, updatedAt: serverTimestamp() });
        ctx.addAuditEntry('SALES_RETURN_POSTED', COLLECTIONS.SALES_RETURNS, id, {
          returnNumber: ret.returnNumber,
          deliveryId: ret.deliveryId,
          items: ret.items,
        });
      },
      audit: {
        action: 'SALES_RETURN_POSTED',
        resource: COLLECTIONS.SALES_RETURNS,
        resourceId: id,
        metadata: { returnNumber: ret.returnNumber, deliveryId: ret.deliveryId, items: ret.items },
      },
    });
  }

  async cancelSalesReturn(id: string): Promise<void> {
    const ret = await this.salesReturns.getById(id);
    if (!ret) throw new Error('Sales return not found');
    if (ret.status === 'posted') throw new Error('Cannot cancel a posted sales return');
    if (ret.status === 'cancelled') throw new Error('Sales return is already cancelled');
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SALES_RETURNS, id);
        const snap = await ctx.get(ref);
        if (!snap.data()) throw new Error('Sales return not found');
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'SALES_RETURN_CANCELLED',
        resource: COLLECTIONS.SALES_RETURNS,
        resourceId: id,
        metadata: { returnNumber: ret.returnNumber },
      },
    });
  }
}

export const salesService = new SalesService();
