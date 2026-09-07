import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { StockLot, StockLotCreate, StockLotUpdate, StockLotListParams } from '../types/firebase';

export class LotService extends BaseService<StockLot> {
  constructor() {
    super(COLLECTIONS.STOCK_LOTS);
  }

  async createLot(data: StockLotCreate): Promise<StockLot> {
    const lotData = {
      ...data,
      quantity: data.quantity || 0,
      reservedQuantity: 0,
      availableQuantity: data.quantity || 0,
      status: data.status || 'active',
      qualityStatus: data.qualityStatus || 'pending',
    };
    return this.create(lotData as Partial<StockLot> & Record<string, unknown>);
  }

  async updateLot(id: string, data: StockLotUpdate): Promise<void> {
    const lot = await this.getById(id);
    if (!lot) throw new Error('Lot not found');
    await this.update(id, data as Partial<StockLot> & Record<string, unknown>);
  }

  async listLots(params: StockLotListParams): Promise<PaginatedResult<StockLot>> {
    const constraints: QueryConstraint[] = [];
    if (params.productId) constraints.push(where('productId', '==', params.productId));
    if (params.warehouseId) constraints.push(where('warehouseId', '==', params.warehouseId));
    if (params.status) constraints.push(where('status', '==', params.status));
    if (params.qualityStatus) constraints.push(where('qualityStatus', '==', params.qualityStatus));
    if (params.lotNumber) constraints.push(where('lotNumber', '==', params.lotNumber));
    if (params.search?.trim()) {
      const term = params.search.trim();
      // High sentinel (same convention as BaseEntityService) so the range
      // covers every string with the prefix.
      const hi = String.fromCharCode(0xf8ff);
      constraints.push(
        where('lotNumber', '>=', term),
        where('lotNumber', '<=', term + hi),
      );
    }
    return this.queryPaginated({
      constraints,
      orderByField: 'lotNumber',
      limitCount: params.limit ?? 50,
      cursor: params.startAfterId,
    });
  }

  async getLotByNumber(lotNumber: string): Promise<StockLot | null> {
    const lots = await this.query({
      constraints: [where('lotNumber', '==', lotNumber)],
      limitCount: 1,
    });
    return lots[0] ?? null;
  }

  async getLotsByProduct(productId: string, warehouseId?: string): Promise<StockLot[]> {
    const constraints: QueryConstraint[] = [where('productId', '==', productId)];
    if (warehouseId) constraints.push(where('warehouseId', '==', warehouseId));
    return this.query({
      constraints,
      orderByField: 'expiryDate',
      orderDirection: 'asc',
    });
  }

  async getExpiringLots(daysAhead: number = 30): Promise<StockLot[]> {
    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + daysAhead);
    return this.query({
      constraints: [
        where('status', '==', 'active'),
        where('expiryDate', '<=', expiryDate),
        where('expiryDate', '!=', null),
      ],
      orderByField: 'expiryDate',
      orderDirection: 'asc',
    });
  }

  async getLotsByWarehouse(warehouseId: string): Promise<StockLot[]> {
    return this.query({
      constraints: [where('warehouseId', '==', warehouseId)],
      orderByField: 'lotNumber',
    });
  }

  async updateLotQuantity(
    lotId: string,
    quantityChange: number,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const lot = await this.getById(lotId);
    if (!lot) throw new Error('Lot not found');
    const newQuantity = lot.quantity + quantityChange;
    if (newQuantity < 0) throw new Error('Insufficient quantity');
    const availableQuantity = newQuantity - lot.reservedQuantity;
    await this.updateWithAudit(
      lotId,
      {
        quantity: newQuantity,
        availableQuantity,
      },
      userId,
      userEmail,
    );
  }

  async reserveLotQuantity(
    lotId: string,
    quantity: number,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const lot = await this.getById(lotId);
    if (!lot) throw new Error('Lot not found');
    const available = lot.availableQuantity - quantity;
    if (available < 0) throw new Error('Insufficient available quantity');
    await this.updateWithAudit(
      lotId,
      {
        reservedQuantity: lot.reservedQuantity + quantity,
        availableQuantity: available,
      },
      userId,
      userEmail,
    );
  }

  async releaseLotQuantity(
    lotId: string,
    quantity: number,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const lot = await this.getById(lotId);
    if (!lot) throw new Error('Lot not found');
    const newReserved = lot.reservedQuantity - quantity;
    if (newReserved < 0) throw new Error('Cannot release more than reserved');
    await this.updateWithAudit(
      lotId,
      {
        reservedQuantity: newReserved,
        availableQuantity: lot.quantity - newReserved,
      },
      userId,
      userEmail,
    );
  }

  async quarantineLot(
    lotId: string,
    reason: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const lot = await this.getById(lotId);
    if (!lot) throw new Error('Lot not found');
    await this.updateWithAudit(
      lotId,
      {
        status: 'quarantine',
        qualityStatus: 'failed',
        qualityNotes: reason,
      },
      userId,
      userEmail,
    );
  }

  async markAsExpired(
    lotId: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const lot = await this.getById(lotId);
    if (!lot) throw new Error('Lot not found');
    await this.updateWithAudit(
      lotId,
      {
        status: 'expired',
      },
      userId,
      userEmail,
    );
  }
}

export const lotService = new LotService();
