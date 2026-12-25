/**
 * productionCostBasis -- which BOM an order costs against.
 *
 * The BOM document is mutable in place (`BomRevisionService.approveRevision`
 * overwrites `items`/`totalCost`), so an order that stored only `bomId` was
 * silently re-priced by any later formula change. The order's frozen
 * `bomSnapshot` is therefore authoritative, and the live BOM is a migration
 * fallback only. These tests pin that authority -- including that the live BOM
 * is never even read when a snapshot exists.
 */
import { describe, it, expect, vi } from 'vitest';
import { hasBomSnapshot, resolveOrderCostBasis } from '../productionCostBasis';
import type { BomItem } from '../../types/firebase/boms';

const items = [{ productId: 'p1', quantity: 2, unitCost: 5 }] as unknown as BomItem[];

const liveBom = {
  id: 'bom-live',
  name: 'Live BOM',
  version: 'v9',
  items: [{ productId: 'p1', quantity: 9, unitCost: 9 }] as unknown as BomItem[],
};

describe('hasBomSnapshot', () => {
  it('is true only for a snapshot carrying items', () => {
    expect(hasBomSnapshot({ bomSnapshot: undefined })).toBe(false);
    expect(hasBomSnapshot({ bomSnapshot: { items: [] } } as never)).toBe(false);
    expect(hasBomSnapshot({ bomSnapshot: { items } } as never)).toBe(true);
  });
});

describe('resolveOrderCostBasis', () => {
  it('prefers the frozen snapshot and never reads the live BOM', async () => {
    const loadLiveBom = vi.fn(async () => liveBom as never);

    const basis = await resolveOrderCostBasis(
      {
        bomId: 'bom-1',
        bomSnapshot: { bomId: 'bom-1', bomName: 'Frozen', bomVersion: 'v3', items },
      } as never,
      loadLiveBom,
    );

    expect(loadLiveBom).not.toHaveBeenCalled();
    expect(basis).toEqual({ bomId: 'bom-1', name: 'Frozen', version: 'v3', items, fromSnapshot: true });
  });

  it('keeps the snapshot figures even when the live BOM disagrees', async () => {
    const basis = await resolveOrderCostBasis(
      { bomId: 'bom-1', bomSnapshot: { bomName: 'Frozen', bomVersion: 'v3', items } } as never,
      async () => liveBom as never,
    );
    expect(basis.items).toEqual(items);
    expect(basis.items).not.toEqual(liveBom.items);
  });

  it("falls back to the order's bomId when the snapshot carries none", async () => {
    const basis = await resolveOrderCostBasis(
      { bomId: 'bom-1', bomSnapshot: { bomName: 'Frozen', bomVersion: 'v3', items } } as never,
      async () => liveBom as never,
    );
    expect(basis.bomId).toBe('bom-1');
  });

  it('uses the live BOM when there is no snapshot (pre-migration orders)', async () => {
    const loadLiveBom = vi.fn(async () => liveBom as never);

    const basis = await resolveOrderCostBasis({ bomId: 'bom-live' } as never, loadLiveBom);

    expect(loadLiveBom).toHaveBeenCalledTimes(1);
    expect(basis).toEqual({ bomId: 'bom-live', name: 'Live BOM', version: 'v9', items: liveBom.items, fromSnapshot: false });
  });

  it('throws when neither a snapshot nor a live BOM exists', async () => {
    await expect(resolveOrderCostBasis({ bomId: 'bom-gone' } as never, async () => null))
      .rejects.toThrow('BOM not found');
  });
});
