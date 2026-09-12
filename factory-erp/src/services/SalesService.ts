import { where, Timestamp, doc, serverTimestamp } from 'firebase/firestore';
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
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import type { Customer } from '../types/firebase/customers';
import type { Quotation, QuotationCreate } from '../types/firebase/quotations';
import type { SalesOrder, SalesOrderCreate } from '../types/firebase/sales_orders';
import type { Delivery, DeliveryCreate } from '../types/firebase/deliveries';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';
import type { StockLevel } from '../types/firebase/stock_levels';

export class SalesService {
  readonly customers: BaseService<Customer>;
  readonly quotations: BaseService<Quotation>;
  readonly salesOrders: BaseService<SalesOrder>;
  readonly deliveries: BaseService<Delivery>;
  private readonly productsService: ProductsService;

  constructor() {
    this.customers = new BaseService<Customer>(COLLECTIONS.CUSTOMERS);
    this.quotations = new BaseService<Quotation>(COLLECTIONS.QUOTATIONS);
    this.salesOrders = new BaseService<SalesOrder>(COLLECTIONS.SALES_ORDERS);
    this.deliveries = new BaseService<Delivery>(COLLECTIONS.DELIVERIES);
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

    const quoteNumber = await documentNumberService.next('QTE');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.QUOTATIONS));
        const docData = {
          ...data,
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
        // Guard: a quotation can only be converted once. Re-read atomically to
        // prevent a double-click/concurrent request from creating two orders.
        const quoteRef = ctx.docRef(COLLECTIONS.QUOTATIONS, quotationId);
        const quoteSnap = await ctx.get(quoteRef);
        const quoteData = quoteSnap.data();
        if (!quoteData) throw new Error('Quotation not found');
        if (quoteData.status !== 'draft') throw new Error('Quotation already converted to a sales order');

        const orderRef = doc(ctx.collectionRef(COLLECTIONS.SALES_ORDERS));
        const orderData = {
          ...data,
          deliveryDate: data.deliveryDate ? Timestamp.fromDate(data.deliveryDate) : undefined,
          soNumber,
          status: 'pending' as const,
          orderedBy: ctx.userId,
        };
        ctx.set(orderRef, orderData);

        ctx.update(quoteRef, { status: 'approved', updatedAt: serverTimestamp() });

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

  async createDelivery(data: DeliveryCreate): Promise<Delivery> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    const deliveryNumber = await documentNumberService.next('DEL');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.DELIVERIES));
        const docData = { ...data, deliveryNumber, status: 'pending' as const };
        ctx.set(ref, docData);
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

  async confirmSalesOrder(id: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SALES_APPROVE);

    const order = await this.salesOrders.getById(id);
    if (!order) throw new Error('Sales order not found');
    if (order.status !== 'pending') throw new Error('Only pending sales orders can be confirmed');
    if (!order.warehouseId) throw new Error('Sales order must have a warehouse to reserve stock');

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

        ctx.update(ref, { status: 'approved', approvedBy: ctx.userId, updatedAt: serverTimestamp() });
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
        },
      },
    });
  }

  async cancelSalesOrder(id: string): Promise<void> {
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

        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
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
    if (delivery.status !== 'pending') throw new Error('Only pending deliveries can be completed');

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

    const soNumber = delivery.salesOrderId
      ? (await this.salesOrders.getById(delivery.salesOrderId))?.soNumber ?? ''
      : '';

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

    await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase — every read happens before any write (the real SDK
        // enforces read-before-write inside a transaction).
        const deliveryRef = ctx.docRef(COLLECTIONS.DELIVERIES, id);
        const deliverySnap = await ctx.get(deliveryRef);
        const deliveryData = deliverySnap.data();
        if (!deliveryData) throw new Error('Delivery not found');
        if (deliveryData.status !== 'pending') throw new Error('Only pending deliveries can be completed');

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
                `Insufficient stock for ${item.productName}: have ${data.quantity}, need ${item.quantity}`,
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

        // Upsert the journal's account balances within the same transaction —
        // it runs its own read-then-write phase, so it must come AFTER all
        // other reads and BEFORE the first write.
        await accountBalanceService.upsertBalances(period.id, salesLines, accounts, ctx);

        // Post the sales-delivery journal (Dr AR / Cr Rev, Dr COGS / Cr Inv) inline.
        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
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

        ctx.update(deliveryRef, { status: 'completed', updatedAt: serverTimestamp() });

        if (soRef && soData && (soData.status === 'pending' || soData.status === 'approved')) {
          ctx.update(soRef, { status: 'completed', updatedAt: serverTimestamp() });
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
}

export const salesService = new SalesService();
