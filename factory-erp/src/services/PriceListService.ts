import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { PriceListEntry } from '../types/firebase/price_lists';

export class PriceListService extends BaseService<PriceListEntry> {
  constructor() {
    super(COLLECTIONS.PRICE_LISTS);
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
