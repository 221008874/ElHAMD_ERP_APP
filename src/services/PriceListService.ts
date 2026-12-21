import { where, Timestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { PriceListEntry, PriceListEntryCreate } from '../types/firebase/price_lists';

export class PriceListService extends BaseService<PriceListEntry> {
  constructor() {
    super(COLLECTIONS.PRICE_LISTS);
  }

  async createEntry(data: PriceListEntryCreate): Promise<PriceListEntry> {
    if (!(data.unitPrice > 0)) throw new Error('Unit price must be positive');
    if (data.effectiveFrom && data.effectiveTo && data.effectiveTo.getTime() <= data.effectiveFrom.getTime()) {
      throw new Error('Price effectiveTo must be after effectiveFrom');
    }
    return this.create({
      ...data,
      effectiveFrom: data.effectiveFrom ? Timestamp.fromDate(data.effectiveFrom) : undefined,
      effectiveTo: data.effectiveTo ? Timestamp.fromDate(data.effectiveTo) : undefined,
      isActive: true,
    } as Partial<PriceListEntry> & Record<string, unknown>);
  }

  async setActive(id: string, isActive: boolean): Promise<void> {
    const entry = await this.getById(id);
    if (!entry) throw new Error('Price list entry not found');
    await this.update(id, { isActive } as Partial<PriceListEntry> & Record<string, unknown>);
  }

  /** Resolve the effective unit price for a customer+product at a given date. Falls back to null if no entry matches. */
  async getEffectivePrice(customerId: string, productId: string, asOf: Date = new Date()): Promise<number | null> {
    const asOfTime = asOf.getTime();
    // Try customer-specific first, then default '*'
    for (const cid of [customerId, '*']) {
      const entries = await this.query({
        constraints: [where('customerId', '==', cid), where('productId', '==', productId), where('isActive', '==', true)],
      });
      const candidates = entries.filter((e) => {
        const from = e.effectiveFrom ? (e.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (e.effectiveFrom as unknown as Date)?.getTime?.() ?? -Infinity : -Infinity;
        const to = e.effectiveTo ? (e.effectiveTo as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (e.effectiveTo as unknown as Date)?.getTime?.() ?? Infinity : Infinity;
        return from <= asOfTime && asOfTime <= to;
      });
      if (candidates.length === 1) return candidates[0]!.unitPrice;
      if (candidates.length > 1) {
        candidates.sort((a, b) => {
          const aFrom = a.effectiveFrom ? (a.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? 0 : 0;
          const bFrom = b.effectiveFrom ? (b.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? 0 : 0;
          return bFrom - aFrom;
        });
        return candidates[0]!.unitPrice;
      }
    }
    return null;
  }
}

export const priceListService = new PriceListService();
