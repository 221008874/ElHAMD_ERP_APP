/**
 * IN-FLIGHT BOM-SNAPSHOT BACKFILL — the migration decision, asserted as pure logic.
 *
 * Scope of this file: `decideForOrder`, which is the whole safety argument of the
 * migration. The Firestore plumbing around it is ordinary, but every branch that
 * could do damage is a pure decision, so every branch is tested here directly.
 *
 * Why the properties matter individually:
 *
 *   - A COMPLETED order's material issue is already posted to the ledger. Writing
 *     a snapshot there would not be a migration, it would be a historical ledger
 *     rewrite — and `firestore.rules` refuses it anyway, so a script that tried
 *     would fail mid-run and leave the migration half-done.
 *   - Overwriting an existing snapshot would silently RE-PRICE an order. The
 *     `already has a bomSnapshot` skip is what makes a rerun safe.
 *   - Freezing an unpriced basis only defers the failure: `MaterialCostingService`
 *     refuses a missing cost at completion, so an order snapshotted with one could
 *     never complete. Refusing it here converts a stuck order into a clear log
 *     line naming the bad BOM line.
 */
import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { decideForOrder } from '../../../scripts/backfill-production-order-bom-snapshots';

const NOW = Timestamp.fromDate(new Date('2026-10-05T12:00:00Z'));

function item(over: Record<string, unknown> = {}) {
  return {
    productId: 'prod-pgpr',
    productCode: 'PGPR',
    productName: 'PGPR',
    quantity: 0.05,
    unit: 'kg',
    unitCost: 550,
    wastePercentage: 2,
    ...over,
  };
}

function bom(over: Record<string, unknown> = {}) {
  return {
    id: 'bom-1',
    name: 'Foundation Cream',
    version: '1.0',
    items: [item(), item({ productId: 'prod-glycerin', unitCost: 0 })],
    totalCost: 28.1,
    ...over,
  };
}

function order(over: Record<string, unknown> = {}) {
  return { orderNumber: 'PO-0001', productId: 'prod-fg', bomId: 'bom-1', quantity: 100, ...over };
}

describe('backfill decideForOrder — scope', () => {
  it.each(['pending', 'approved', 'processing', 'partially_completed'] as const)(
    'writes a snapshot for an in-flight order in status %s',
    (status) => {
      const decision = decideForOrder(order({ status }), bom(), 'bom-1', NOW);
      expect(decision.kind).toBe('write');
    },
  );

  it.each(['completed', 'cancelled'] as const)(
    'refuses a terminal order in status %s — its posted cost is never rewritten',
    (status) => {
      const decision = decideForOrder(order({ status }), bom(), 'bom-1', NOW);
      expect(decision.kind).toBe('skip');
      if (decision.kind === 'skip') expect(decision.reason).toMatch(/terminal/);
    },
  );

  it('refuses an order whose status is neither in-flight nor terminal', () => {
    const decision = decideForOrder(order({ status: 'draft' }), bom(), 'bom-1', NOW);
    expect(decision.kind).toBe('skip');
  });

  it('refuses an order with no status at all rather than guessing', () => {
    const decision = decideForOrder(order(), bom(), 'bom-1', NOW);
    expect(decision.kind).toBe('skip');
  });
});

describe('backfill decideForOrder — idempotence', () => {
  it('skips an order that already has a snapshot instead of re-pricing it', () => {
    const decision = decideForOrder(
      order({ status: 'processing', bomSnapshot: { bomId: 'bom-1', totalCost: 28.1 } }),
      // A DIFFERENT, cheaper BOM — exactly what an overwrite would silently adopt.
      bom({ items: [item({ unitCost: 1 })], totalCost: 0.05 }),
      'bom-1',
      NOW,
    );
    expect(decision.kind).toBe('skip');
    if (decision.kind === 'skip') expect(decision.reason).toMatch(/never overwritten/);
  });

  it('treats a null snapshot as absent (Firestore stores an unset key as absent, not null)', () => {
    const decision = decideForOrder(order({ status: 'pending', bomSnapshot: null }), bom(), 'bom-1', NOW);
    expect(decision.kind).toBe('write');
  });
});

describe('backfill decideForOrder — the snapshot it writes', () => {
  it('records BOM identity, version, every line, the total and the run time', () => {
    const decision = decideForOrder(order({ status: 'pending' }), bom(), 'bom-1', NOW);
    expect(decision.kind).toBe('write');
    if (decision.kind !== 'write') return;

    const s = decision.snapshot;
    expect(s.bomId).toBe('bom-1');
    expect(s.bomName).toBe('Foundation Cream');
    expect(s.bomVersion).toBe('1.0');
    expect(s.items).toHaveLength(2);
    expect(s.snapshottedAt).toBe(NOW);

    // The whole point: the BOM's own costs, including the declared zero.
    const items = s.items as { productId: string; unitCost: number }[];
    expect(items[0]!.unitCost).toBe(550);
    expect(items[1]!.unitCost).toBe(0);
  });

  it('DERIVES the total from the items rather than copying the BOM document total', () => {
    // A stale or wrong stored total must not be frozen into an order's cost basis.
    const decision = decideForOrder(
      order({ status: 'pending' }),
      bom({ totalCost: 999999 }),
      'bom-1',
      NOW,
    );
    expect(decision.kind).toBe('write');
    if (decision.kind !== 'write') return;
    // 0.05*550*1.02 = 28.05, plus the zero-cost glycerin line.
    expect(decision.snapshot.totalCost).toBe(28.05);
  });

  it('carries no product master cost — the snapshot is BOM-only by construction', () => {
    const decision = decideForOrder(order({ status: 'pending' }), bom(), 'bom-1', NOW);
    expect(decision.kind).toBe('write');
    if (decision.kind !== 'write') return;
    // There is nowhere for a master price to enter: only the BOM's own fields.
    expect(Object.keys(decision.snapshot).sort()).toEqual(
      ['bomId', 'bomName', 'bomVersion', 'items', 'snapshottedAt', 'totalCost'].sort(),
    );
  });

  it('falls back to the order bomId when the BOM document has no stored id', () => {
    const { id: _dropped, ...withoutId } = bom();
    const decision = decideForOrder(order({ status: 'pending' }), withoutId, 'bom-1', NOW);
    expect(decision.kind).toBe('write');
    if (decision.kind === 'write') expect(decision.snapshot.bomId).toBe('bom-1');
  });
});

describe('backfill decideForOrder — refuses to freeze an unusable basis', () => {
  it('skips when the BOM does not exist — a missing basis is not a zero basis', () => {
    const decision = decideForOrder(order({ status: 'processing' }), null, 'bom-missing', NOW);
    expect(decision.kind).toBe('skip');
    if (decision.kind === 'skip') expect(decision.reason).toMatch(/not found/);
  });

  it('skips when the order has no bomId at all', () => {
    const decision = decideForOrder(order({ status: 'processing', bomId: '' }), bom(), '', NOW);
    expect(decision.kind).toBe('skip');
  });

  it('skips an empty BOM — a BOM always has at least one component line', () => {
    const decision = decideForOrder(order({ status: 'pending' }), bom({ items: [] }), 'bom-1', NOW);
    expect(decision.kind).toBe('skip');
  });

  it('skips a BOM whose line is missing its cost, naming the line', () => {
    const { unitCost: _dropped, ...unpriced } = item();
    const decision = decideForOrder(order({ status: 'pending' }), bom({ items: [unpriced] }), 'bom-1', NOW);
    expect(decision.kind).toBe('skip');
    if (decision.kind === 'skip') expect(decision.reason).toMatch(/unit cost is required/);
  });

  it('skips a BOM whose line has a null cost', () => {
    const decision = decideForOrder(
      order({ status: 'pending' }),
      bom({ items: [item({ unitCost: null })] }),
      'bom-1',
      NOW,
    );
    expect(decision.kind).toBe('skip');
  });

  it('skips a BOM with a negative cost', () => {
    const decision = decideForOrder(
      order({ status: 'pending' }),
      bom({ items: [item({ unitCost: -5 })] }),
      'bom-1',
      NOW,
    );
    expect(decision.kind).toBe('skip');
  });

  it('skips a BOM with a non-finite cost (NaN would freeze as an unusable basis)', () => {
    const decision = decideForOrder(
      order({ status: 'pending' }),
      bom({ items: [item({ unitCost: Number.NaN })] }),
      'bom-1',
      NOW,
    );
    expect(decision.kind).toBe('skip');
  });

  it('skips a BOM whose line has a non-positive quantity', () => {
    const decision = decideForOrder(
      order({ status: 'pending' }),
      bom({ items: [item({ quantity: 0 })] }),
      'bom-1',
      NOW,
    );
    expect(decision.kind).toBe('skip');
  });

  it('skips a BOM whose line has no component product', () => {
    const decision = decideForOrder(
      order({ status: 'pending' }),
      bom({ items: [item({ productId: '' })] }),
      'bom-1',
      NOW,
    );
    expect(decision.kind).toBe('skip');
  });

  it('ACCEPTS an explicitly free component (unit cost 0) — a declared zero is a real cost', () => {
    const decision = decideForOrder(
      order({ status: 'pending' }),
      bom({ items: [item({ productId: 'prod-glycerin', unitCost: 0 })] }),
      'bom-1',
      NOW,
    );
    expect(decision.kind).toBe('write');
    if (decision.kind === 'write') {
      expect((decision.snapshot.items as { unitCost: number }[])[0]!.unitCost).toBe(0);
      expect(decision.snapshot.totalCost).toBe(0);
    }
  });
});
