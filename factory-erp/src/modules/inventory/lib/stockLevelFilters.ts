import type { StockLevel } from '../../../types/firebase/stock_levels';

/**
 * Exact client-side product filter for StockLevelsPage deep links
 * (?productId=). The server query only supports a productName prefix search,
 * so the exact productId match is applied here over the fetched page rows.
 * Empty/blank productId disables the filter (returns rows unchanged).
 */
export function applyProductIdFilter(levels: StockLevel[], productId: string | null | undefined): StockLevel[] {
  if (!productId || !productId.trim()) return levels;
  return levels.filter((s) => s.productId === productId);
}
