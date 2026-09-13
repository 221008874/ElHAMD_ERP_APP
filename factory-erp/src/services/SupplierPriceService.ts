import { where, Timestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { SupplierPrice, SupplierPriceCreate } from '../types/firebase/supplier_prices';

export class SupplierPriceService extends BaseService<SupplierPrice> {
  constructor() {
    super(COLLECTIONS.SUPPLIER_PRICES);
  }

  async createPrice(data: SupplierPriceCreate): Promise<SupplierPrice> {
    if (!(data.unitPrice > 0)) throw new Error('Supplier unit price must be positive');
    if (data.effectiveFrom && data.effectiveTo && data.effectiveTo.getTime() <= data.effectiveFrom.getTime()) {
      throw new Error('Price effectiveTo must be after effectiveFrom');
    }
    return this.create({
      ...data,
      effectiveFrom: data.effectiveFrom ? Timestamp.fromDate(data.effectiveFrom) : undefined,
      effectiveTo: data.effectiveTo ? Timestamp.fromDate(data.effectiveTo) : undefined,
      isActive: true,
    } as Partial<SupplierPrice> & Record<string, unknown>);
  }

  async setActive(id: string, isActive: boolean): Promise<void> {
    const entry = await this.getById(id);
    if (!entry) throw new Error('Supplier price not found');
    await this.update(id, { isActive } as Partial<SupplierPrice> & Record<string, unknown>);
  }

  private windowOf(e: SupplierPrice, asOfTime: number): boolean {
    const from = e.effectiveFrom ? (e.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (e.effectiveFrom as unknown as Date)?.getTime?.() ?? -Infinity : -Infinity;
    const to = e.effectiveTo ? (e.effectiveTo as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (e.effectiveTo as unknown as Date)?.getTime?.() ?? Infinity : Infinity;
    return from <= asOfTime && asOfTime <= to;
  }

  /** Latest valid price for one supplier×product (most recent effectiveFrom). */
  async getLatestPrice(supplierId: string, productId: string, asOf: Date = new Date()): Promise<SupplierPrice | null> {
    const entries = await this.query({
      constraints: [where('supplierId', '==', supplierId), where('productId', '==', productId), where('isActive', '==', true)],
    });
    const asOfTime = asOf.getTime();
    const valid = entries.filter((e) => this.windowOf(e, asOfTime));
    if (valid.length === 0) return null;
    const effTime = (e: SupplierPrice) => e.effectiveFrom
      ? (e.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime()
        ?? (e.effectiveFrom as unknown as Date)?.getTime?.() ?? 0
      : 0;
    const createdTime = (e: SupplierPrice) => e.createdAt
      ? (e.createdAt as unknown as { toDate?: () => Date })?.toDate?.()?.getTime()
        ?? (e.createdAt as unknown as Date)?.getTime?.() ?? 0
      : 0;
    valid.sort((a, b) => (effTime(b) - effTime(a)) || (createdTime(b) - createdTime(a)));
    return valid[0]!;
  }

  /** Best (lowest) valid price across suppliers for one product. */
  async getBestPrice(productId: string, asOf: Date = new Date()): Promise<SupplierPrice | null> {
    const entries = await this.query({
      constraints: [where('productId', '==', productId), where('isActive', '==', true)],
    });
    const asOfTime = asOf.getTime();
    const valid = entries.filter((e) => this.windowOf(e, asOfTime));
    if (valid.length === 0) return null;
    valid.sort((a, b) => a.unitPrice - b.unitPrice);
    return valid[0]!;
  }

  /** Full price history for supplier×product, newest first (never rewritten). */
  async getPriceHistory(supplierId: string, productId: string): Promise<SupplierPrice[]> {
    const entries = await this.query({
      constraints: [where('supplierId', '==', supplierId), where('productId', '==', productId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
    return entries;
  }
}

export const supplierPriceService = new SupplierPriceService();
