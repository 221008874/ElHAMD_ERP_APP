import { where, Timestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { PriceListEntry, PriceListEntryCreate } from '../types/firebase/price_lists';
import { tryToMillis, type DateLike } from './dateCompatibility';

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

  /** Coerce a Firestore Timestamp | Date | number | string to millis. */
  private effectiveTime(value: unknown, fallback: number): number {
    return tryToMillis(value as DateLike) ?? fallback;
  }

  /**
   * Effective unit price for MANY products at once.
   *
   * `getEffectivePrice` runs two queries per product, so pricing an N-line
   * quotation cost 2N reads. This does two queries per 30 products (`in` is
   * capped at 30, the same chunk the other services use) with identical
   * semantics: customer-specific entries win over the default '*', a row only
   * applies inside its effective window, and overlapping rows resolve to the
   * latest `effectiveFrom`.
   */
  async getEffectivePrices(customerId: string, productIds: string[], asOf: Date = new Date()): Promise<Map<string, number | null>> {
    const unique = [...new Set(productIds.filter((id) => !!id))];
    const result = new Map<string, number | null>();
    if (unique.length === 0) return result;
    const asOfTime = asOf.getTime();
    const byProduct = new Map<string, PriceListEntry[]>();
    for (const cid of [customerId, '*']) {
      for (let i = 0; i < unique.length; i += 30) {
        const chunk = unique.slice(i, i + 30);
        const rows = await this.query({
          constraints: [
            where('customerId', '==', cid),
            where('productId', 'in', chunk),
            where('isActive', '==', true),
          ],
        });
        for (const row of rows) {
          const list = byProduct.get(row.productId) ?? [];
          list.push(row);
          byProduct.set(row.productId, list);
        }
      }
    }
    const best = (rows: PriceListEntry[]): number | null => {
      const candidates = rows.filter((e) => {
        const from = this.effectiveTime(e.effectiveFrom, Number.NEGATIVE_INFINITY);
        const to = this.effectiveTime(e.effectiveTo, Number.POSITIVE_INFINITY);
        return from <= asOfTime && asOfTime <= to;
      });
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => this.effectiveTime(b.effectiveFrom, 0) - this.effectiveTime(a.effectiveFrom, 0));
      return candidates[0]!.unitPrice;
    };
    for (const productId of unique) {
      const rows = byProduct.get(productId) ?? [];
      const price = best(rows.filter((e) => e.customerId === customerId)) ?? best(rows.filter((e) => e.customerId === '*'));
      result.set(productId, price);
    }
    return result;
  }

  /** Resolve the effective unit price for a customer+product at a given date. Falls back to null if no entry matches. */
  async getEffectivePrice(customerId: string, productId: string, asOf: Date = new Date()): Promise<number | null> {
    return (await this.getEffectivePrices(customerId, [productId], asOf)).get(productId) ?? null;
  }
}

export const priceListService = new PriceListService();
