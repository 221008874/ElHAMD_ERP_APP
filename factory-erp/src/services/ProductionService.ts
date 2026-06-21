import { where, writeBatch, doc, collection, getDocs, query, addDoc, serverTimestamp, Timestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { db } from '../lib/firebase';
import { AuditService } from './AuditService';
import { COLLECTIONS } from '../constants/collections';
import type { Bom, BomCreate } from '../types/firebase/boms';
import type { ProductionOrder, ProductionOrderCreate } from '../types/firebase/production_orders';
import type { StockLevel } from '../types/firebase/stock_levels';

export interface ProductionDashboardSummary {
  activeBoms: number;
  pendingOrders: number;
  processingOrders: number;
  completedToday: number;
}

export interface ListParams {
  cursor?: unknown;
  pageSize?: number;
  status?: string;
}

export class ProductionService {
  readonly boms: BaseService<Bom>;
  readonly productionOrders: BaseService<ProductionOrder>;

  constructor() {
    this.boms = new BaseService<Bom>(COLLECTIONS.BOMS);
    this.productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
  }

  async getBomsByProduct(productId: string): Promise<Bom[]> {
    return this.boms.query({
      constraints: [where('productId', '==', productId)],
    });
  }

  async getActiveBoms(): Promise<Bom[]> {
    return this.boms.query({
      constraints: [where('status', '==', 'active')],
    });
  }

  async getOrdersByStatus(status: string): Promise<ProductionOrder[]> {
    return this.productionOrders.query({
      constraints: [where('status', '==', status)],
    });
  }

  async getOrdersByProduct(productId: string): Promise<ProductionOrder[]> {
    return this.productionOrders.query({
      constraints: [where('productId', '==', productId)],
    });
  }

  async createBom(
    data: BomCreate,
    userId: string,
    userEmail: string,
  ): Promise<Bom> {
    const result = await this.boms.create({ ...data, status: 'draft' });
    await AuditService.log({
      action: 'create',
      resource: COLLECTIONS.BOMS,
      resourceId: result.id,
      userId,
      userEmail,
      details: { data },
    });
    return result;
  }

  async createProductionOrder(
    data: ProductionOrderCreate,
    userId: string,
    userEmail: string,
  ): Promise<ProductionOrder> {
    const orderNumber = `PO-${Date.now()}`;
    const { startDate, ...rest } = data;
    const result = await this.productionOrders.create({
      ...rest,
      orderNumber,
      status: 'pending',
      producedQuantity: 0,
      startDate: startDate ? Timestamp.fromDate(startDate) : undefined,
    });
    await AuditService.log({
      action: 'create',
      resource: COLLECTIONS.PRODUCTION_ORDERS,
      resourceId: result.id,
      userId,
      userEmail,
      details: { data },
    });
    return result;
  }

  async approveProductionOrder(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (order.status !== 'pending') throw new Error('Only pending orders can be approved');

    await this.productionOrders.update(id, { status: 'approved' });
    await AuditService.log({
      action: 'APPROVED',
      resource: COLLECTIONS.PRODUCTION_ORDERS,
      resourceId: id,
      userId,
      userEmail,
      details: { previousStatus: order.status, newStatus: 'approved' },
    });
  }

  async startProduction(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (order.status !== 'approved') {
      throw new Error('Only approved orders can be started');
    }
    await this.productionOrders.update(id, { status: 'processing', startDate: Timestamp.fromDate(new Date()) });
    await AuditService.log({
      action: 'STARTED',
      resource: COLLECTIONS.PRODUCTION_ORDERS,
      resourceId: id,
      userId,
      userEmail,
      details: { previousStatus: order.status, newStatus: 'processing' },
    });
  }

  async completeProduction(
    id: string,
    producedQuantity: number,
    warehouseId: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (order.status !== 'processing') throw new Error('Only processing orders can be completed');

    const bom = await this.boms.getById(order.bomId);
    if (!bom) throw new Error('Associated BOM not found');

    const consumptionItems = bom.items.map((item) => {
      const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
      return { item, requiredQty: Math.round(item.quantity * producedQuantity * wasteMultiplier * 100) / 100 };
    });

    const stockLevels = await Promise.all(
      consumptionItems.map((ci) =>
        this.getOrCreateStockLevel(ci.item.productId, warehouseId, ci.item.productName, ci.item.productCode),
      ),
    );

    for (let i = 0; i < consumptionItems.length; i++) {
      const level = stockLevels[i];
      if (!level) throw new Error(`Stock level not found for product ${consumptionItems[i]!.item.productId}`);
      if (level.quantity < consumptionItems[i]!.requiredQty) {
        throw new Error(
          `Insufficient stock for ${consumptionItems[i]!.item.productName}: ` +
          `have ${level.quantity}, need ${consumptionItems[i]!.requiredQty}`,
        );
      }
    }

    const finishedLevel = await this.getOrCreateStockLevel(order.productId, warehouseId);

    const batch = writeBatch(db);

    const orderRef = doc(db, COLLECTIONS.PRODUCTION_ORDERS, id);
    batch.update(orderRef, {
      status: 'completed',
      producedQuantity,
      endDate: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (let i = 0; i < consumptionItems.length; i++) {
      const ci = consumptionItems[i]!;
      const level = stockLevels[i]!;
      const levelRef = doc(db, COLLECTIONS.STOCK_LEVELS, level.id);
      batch.update(levelRef, {
        quantity: level.quantity - ci.requiredQty,
        availableQuantity: level.availableQuantity - ci.requiredQty,
      });

      const movementRef = doc(collection(db, COLLECTIONS.STOCK_MOVEMENTS));
      batch.set(movementRef, {
        productId: ci.item.productId,
        warehouseId,
        movementType: 'out',
        quantity: ci.requiredQty,
        referenceType: 'production_order',
        referenceId: id,
        notes: `Consumed for production order ${order.orderNumber}`,
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const finishedMovementRef = doc(collection(db, COLLECTIONS.STOCK_MOVEMENTS));
    batch.set(finishedMovementRef, {
      productId: order.productId,
      warehouseId,
      movementType: 'in',
      quantity: producedQuantity,
      referenceType: 'production_order',
      referenceId: id,
      notes: `Produced from order ${order.orderNumber}`,
      createdBy: userId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const finishedLevelRef = doc(db, COLLECTIONS.STOCK_LEVELS, finishedLevel.id);
    batch.update(finishedLevelRef, {
      quantity: finishedLevel.quantity + producedQuantity,
      availableQuantity: finishedLevel.availableQuantity + producedQuantity,
    });

    await batch.commit();

    await AuditService.log({
      action: 'PRODUCTION_COMPLETED',
      resource: COLLECTIONS.PRODUCTION_ORDERS,
      resourceId: id,
      userId,
      userEmail,
      details: {
        orderNumber: order.orderNumber,
        producedQuantity,
        warehouseId,
        bomId: order.bomId,
        materialConsumed: consumptionItems.map((ci) => ({
          productId: ci.item.productId,
          productName: ci.item.productName,
          quantity: ci.requiredQty,
        })),
      },
    });
  }

  private async getOrCreateStockLevel(
    productId: string,
    warehouseId: string,
    productName?: string,
    productCode?: string,
  ): Promise<StockLevel> {
    const levelsRef = collection(db, COLLECTIONS.STOCK_LEVELS);
    const q = query(levelsRef,
      where('productId', '==', productId),
      where('warehouseId', '==', warehouseId),
    );
    const snapshot = await getDocs(q);
    if (snapshot.docs.length > 0) {
      return { id: snapshot.docs[0]!.id, ...snapshot.docs[0]!.data() } as StockLevel;
    }

    const docRef = await addDoc(levelsRef, {
      productId,
      warehouseId,
      productName: productName ?? '',
      productCode: productCode ?? '',
      quantity: 0,
      reservedQuantity: 0,
      availableQuantity: 0,
      minimumStockLevel: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: docRef.id,
      productId,
      warehouseId,
      productName: productName ?? '',
      productCode: productCode ?? '',
      quantity: 0,
      reservedQuantity: 0,
      availableQuantity: 0,
      minimumStockLevel: 0,
    } as StockLevel;
  }

  async activateBom(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const bom = await this.boms.getById(id);
    if (!bom) throw new Error('BOM not found');
    if (bom.status !== 'draft') throw new Error('Only draft BOMs can be activated');

    const existingActive = await this.boms.query({
      constraints: [
        where('productId', '==', bom.productId),
        where('status', '==', 'active'),
      ],
      limitCount: 1,
    });
    if (existingActive.length > 0) {
      throw new Error(
        `Product already has an active BOM (${existingActive[0]!.name} v${existingActive[0]!.version}). Archive it first.`,
      );
    }

    await this.boms.update(id, { status: 'active' });
    await AuditService.log({
      action: 'ACTIVATED',
      resource: COLLECTIONS.BOMS,
      resourceId: id,
      userId,
      userEmail,
      details: { previousStatus: bom.status, newStatus: 'active' },
    });
  }

  async archiveBom(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const bom = await this.boms.getById(id);
    if (!bom) throw new Error('BOM not found');
    if (bom.status === 'archived') throw new Error('BOM is already archived');

    await this.boms.update(id, { status: 'archived' });
    await AuditService.log({
      action: 'ARCHIVED',
      resource: COLLECTIONS.BOMS,
      resourceId: id,
      userId,
      userEmail,
      details: { previousStatus: bom.status, newStatus: 'archived' },
    });
  }

  async cancelProductionOrder(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const order = await this.productionOrders.getById(id);
    if (!order) throw new Error('Production order not found');
    if (order.status === 'completed' || order.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already cancelled order');
    }

    await this.productionOrders.update(id, { status: 'cancelled' });
    await AuditService.log({
      action: 'CANCELLED',
      resource: COLLECTIONS.PRODUCTION_ORDERS,
      resourceId: id,
      userId,
      userEmail,
      details: { previousStatus: order.status, newStatus: 'cancelled' },
    });
  }

  async listBoms(params: ListParams = {}): Promise<PaginatedResult<Bom>> {
    const constraints: QueryConstraint[] = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    return this.boms.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  async listProductionOrders(params: ListParams = {}): Promise<PaginatedResult<ProductionOrder>> {
    const constraints: QueryConstraint[] = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    return this.productionOrders.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  async getDashboardSummary(): Promise<ProductionDashboardSummary> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [activeBoms, pendingOrders, processingOrders, completedToday] = await Promise.all([
      this.boms.count([where('status', '==', 'active')]),
      this.productionOrders.count([where('status', '==', 'pending')]),
      this.productionOrders.count([where('status', '==', 'processing')]),
      this.productionOrders.count([
        where('status', '==', 'completed'),
        where('endDate', '>=', today),
      ]),
    ]);

    return { activeBoms, pendingOrders, processingOrders, completedToday };
  }
}

export const productionService = new ProductionService();
