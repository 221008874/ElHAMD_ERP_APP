import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Bom, BomCreate, BomUpdate } from '../types/firebase/boms';
import type { ProductionOrder, ProductionOrderCreate, ProductionOrderUpdate } from '../types/firebase/production_orders';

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
    return this.boms.createWithAudit(
      { ...data, status: 'draft' },
      userId,
      userEmail,
    );
  }

  async createProductionOrder(
    data: ProductionOrderCreate,
    userId: string,
    userEmail: string,
  ): Promise<ProductionOrder> {
    const orderNumber = `PO-${Date.now()}`;
    return this.productionOrders.createWithAudit(
      { ...data, orderNumber, status: 'pending', producedQuantity: 0 },
      userId,
      userEmail,
    );
  }

  async startProduction(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await this.productionOrders.updateWithAudit(
      id,
      { status: 'processing' } as ProductionOrderUpdate,
      userId,
      userEmail,
    );
  }

  async completeProduction(
    id: string,
    producedQuantity: number,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await this.productionOrders.updateWithAudit(
      id,
      { status: 'completed', producedQuantity } as ProductionOrderUpdate,
      userId,
      userEmail,
    );
  }
}

export const productionService = new ProductionService();
