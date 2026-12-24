import { describe, it, expect } from 'vitest';
import { applyProductIdFilter } from './stockLevelFilters';
import type { StockLevel } from '../../../types/firebase/stock_levels';

function level(productId: string, productName: string): StockLevel {
  return {
    id: `sl-${productId}`,
    productId,
    productName,
    productCode: `P-${productId}`,
    warehouseId: 'wh-1',
    quantity: 10,
    reservedQuantity: 0,
    availableQuantity: 10,
    minimumStockLevel: 2,
  } as StockLevel;
}

describe('applyProductIdFilter', () => {
  const rows = [level('p-1', 'مسمار'), level('p-2', 'مسمار طويل'), level('p-3', 'صامولة')];

  it('returns only rows with the exact productId', () => {
    expect(applyProductIdFilter(rows, 'p-2')).toEqual([rows[1]]);
  });

  it('returns rows unchanged when productId is empty, blank, null, or undefined', () => {
    expect(applyProductIdFilter(rows, '')).toBe(rows);
    expect(applyProductIdFilter(rows, '   ')).toBe(rows);
    expect(applyProductIdFilter(rows, null)).toBe(rows);
    expect(applyProductIdFilter(rows, undefined)).toBe(rows);
  });

  it('does not prefix-match: p-1 filter excludes p-10 sibling', () => {
    const withSibling = [...rows, level('p-10', 'مسمار كبير')];
    expect(applyProductIdFilter(withSibling, 'p-1')).toEqual([rows[0]]);
  });

  it('returns empty array when nothing matches', () => {
    expect(applyProductIdFilter(rows, 'p-9')).toEqual([]);
  });
});
