/**
 * Product classification helpers.
 *
 * The one property that matters: a context offers its own types, and a LEGACY
 * row (no type yet) is never hidden anywhere until it is classified.
 */
import { describe, it, expect } from 'vitest';
import { filterProductsForUse, itemTypesForUse } from './products';

const rows = [
  { id: 'rm', itemType: 'raw_material' as const },
  { id: 'sf', itemType: 'semi_finished' as const },
  { id: 'fg', itemType: 'finished_product' as const },
  { id: 'legacy' },
];

describe('filterProductsForUse', () => {
  it('offers only what a production order can MAKE', () => {
    // A sub-assembly is produced too; a raw material is not.
    expect(filterProductsForUse(rows, 'producible').map((r) => r.id)).toEqual(['sf', 'fg', 'legacy']);
  });

  it('offers only what a BOM can CONSUME', () => {
    expect(filterProductsForUse(rows, 'consumable').map((r) => r.id)).toEqual(['rm', 'sf', 'legacy']);
  });

  it('offers only what can be SOLD', () => {
    expect(filterProductsForUse(rows, 'sellable').map((r) => r.id)).toEqual(['fg', 'legacy']);
  });

  it('offers only what can be PURCHASED', () => {
    expect(filterProductsForUse(rows, 'purchasable').map((r) => r.id)).toEqual(['rm', 'legacy']);
  });

  it('never hides a legacy unclassified row', () => {
    for (const use of ['producible', 'consumable', 'sellable', 'purchasable'] as const) {
      expect(filterProductsForUse([{ id: 'legacy' }], use)).toHaveLength(1);
    }
  });

  it('treats an explicit null like absent', () => {
    expect(filterProductsForUse([{ id: 'x', itemType: null }], 'sellable')).toHaveLength(1);
  });

  it('exposes the type set of each use', () => {
    expect(itemTypesForUse('consumable')).toEqual(['raw_material', 'semi_finished']);
    expect(itemTypesForUse('sellable')).toEqual(['finished_product']);
  });
});
