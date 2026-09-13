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

  /** Expiry timestamp millis, or null when the lot has no expiry date. */
  static lotExpiryTime(lot: Pick<StockLot, 'expiryDate'>): number | null {
    const e = lot.expiryDate as unknown;
    if (!e) return null;
    if (e instanceof Date) return e.getTime();
    if (typeof e === 'object') {
      const o = e as { toDate?: () => Date; toMillis?: () => number; seconds?: number };
      if (typeof o.toMillis === 'function') return o.toMillis();
      if (typeof o.toDate === 'function') return o.toDate().getTime();
      if (typeof o.seconds === 'number') return o.seconds * 1000;
    }
    return null;
  }

  static isLotExpired(lot: Pick<StockLot, 'expiryDate' | 'status'>, asOf: Date = new Date()): boolean {
    if (lot.status === 'expired') return true;
    const exp = this.lotExpiryTime(lot);
    return exp != null && exp <= asOf.getTime();
  }

  /**
   * Pickability: only `active` lots with non-failed quality and no past
   * expiry may be reserved/issued/transferred. Quarantined, recalled,
   * expired and failed lots are unpickable. An explicit `overrideReason`
   * bypasses the block (requires INVENTORY_WRITE at the service boundary)
   * and must be audit-trailed by the caller path.
   */
  static assertLotPickable(
    lot: Pick<StockLot, 'lotNumber' | 'status' | 'qualityStatus' | 'expiryDate'>,
    opts: { overrideReason?: string } = {},
  ): { overridden: boolean } {
    const blocks: string[] = [];
    if (lot.status !== 'active') blocks.push(`status is '${lot.status}'`);
    if (lot.qualityStatus === 'failed') blocks.push('quality status is failed');
    if (this.isLotExpired(lot)) blocks.push('lot is expired');
    if (blocks.length === 0) return { overridden: false };
    if (!opts.overrideReason?.trim()) {
      throw new Error(`Lot ${lot.lotNumber} is not pickable (${blocks.join('; ')}). Provide an override reason to proceed.`);
    }
    return { overridden: true };
  }

  /**
   * FEFO allocation: earliest-expiry-first across pickable lots with
   * available quantity. Lots without expiry sort last. Throws when
   * pickable stock cannot cover the requested quantity.
   */
  async pickFefoLots(
    productId: string,
    warehouseId: string,
    quantity: number,
    _asOf: Date = new Date(),
  ): Promise<Array<{ lotId: string; lotNumber: string; take: number }>> {
    if (!(quantity > 0)) throw new Error('FEFO quantity must be positive');
    const lots = await this.getLotsByProduct(productId, warehouseId);
    const candidates = lots
      .filter((l) => {
        try {
          LotService.assertLotPickable(l);
          return true;
        } catch {
          return false;
        }
      })
      .filter((l) => (l.availableQuantity ?? 0) > 0)
      .sort((a, b) => {
        const ea = LotService.lotExpiryTime(a) ?? Number.POSITIVE_INFINITY;
        const eb = LotService.lotExpiryTime(b) ?? Number.POSITIVE_INFINITY;
        return ea - eb;
      });
    const picks: Array<{ lotId: string; lotNumber: string; take: number }> = [];
    let remaining = quantity;
    for (const lot of candidates) {
      if (remaining <= 0) break;
      const take = Math.min(lot.availableQuantity, remaining);
      picks.push({ lotId: lot.id, lotNumber: lot.lotNumber, take });
      remaining -= take;
    }
    if (remaining > 1e-9) {
      const covered = quantity - remaining;
      throw new Error(`Insufficient pickable (FEFO) stock for ${productId} in ${warehouseId}: need ${quantity}, pickable ${covered}`);
    }
    return picks;
  }

  async updateLotQuantity(
    lotId: string,
    quantityChange: number,
    userId: string,
    userEmail: string,
    opts: { overrideReason?: string } = {},
  ): Promise<void> {
    const lot = await this.getById(lotId);
    if (!lot) throw new Error('Lot not found');
    const newQuantity = lot.quantity + quantityChange;
    if (newQuantity < 0) throw new Error('Insufficient quantity');
    let overridden = false;
    if (quantityChange < 0) {
      overridden = LotService.assertLotPickable(lot, opts).overridden;
    }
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
    if (overridden) {
      await this.audit('LOT_ISSUE_OVERRIDE', lotId, userId, userEmail, {
        lotNumber: lot.lotNumber,
        quantityChange,
        overrideReason: opts.overrideReason!.trim(),
      });
    }
  }

  async reserveLotQuantity(
    lotId: string,
    quantity: number,
    userId: string,
    userEmail: string,
    opts: { overrideReason?: string } = {},
  ): Promise<void> {
    const lot = await this.getById(lotId);
    if (!lot) throw new Error('Lot not found');
    const { overridden } = LotService.assertLotPickable(lot, opts);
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
    if (overridden) {
      await this.audit('LOT_RESERVE_OVERRIDE', lotId, userId, userEmail, {
        lotNumber: lot.lotNumber,
        quantity,
        overrideReason: opts.overrideReason!.trim(),
      });
    }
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
