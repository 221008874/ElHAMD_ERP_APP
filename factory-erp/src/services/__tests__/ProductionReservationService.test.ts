/**
 * ProductionReservationService -- the material-hold ledger.
 *
 * Nothing held stock between approving a production order and completing it, so
 * ten approved orders for the same component all looked buildable and nine of
 * them failed at COMPLETION, after the material had been issued. The service has
 * two halves:
 *
 *   - pure decision helpers (`reservationId`, `assertPrepared`,
 *     `ownedReservedQuantity`) that decide whether a hold may be taken, given
 *     back or drawn against;
 *   - write-phase methods (`reserve`, `release`, `consume`) that take a
 *     pre-read state map and only stage writes.
 *
 * Both halves are exercised here against a recording fake context: the point is
 * the ARITHMETIC and the refusals, not Firestore.
 */
import { describe, it, expect, vi } from 'vitest';
import type { TransactionContext } from '../TransactionContext';

vi.mock('firebase/firestore', () => ({
  where: (field: string, _op: string, value: unknown) => ({ field, op: '==', value }),
  serverTimestamp: () => ({ __sentinel: 'serverTimestamp' }),
  // BaseService imports these at module scope.
  collection: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  addDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  setDoc: vi.fn(),
  query: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  startAfter: vi.fn(),
  getCountFromServer: vi.fn(),
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

// `num` is the only thing this service needs from the inventory module, and the
// real one drags the whole inventory engine in.
vi.mock('../InventoryTransactionService', () => ({
  InventoryTransactionService: {
    num: (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0),
    // The service recomputes availability from the balance's components; the
    // mock must expose the same helper or every write path throws.
    availableOf: (data: {
      quantity?: unknown; reservedQuantity?: unknown; quarantinedQuantity?: unknown; blockedQuantity?: unknown;
    }) =>
      (typeof data.quantity === 'number' && Number.isFinite(data.quantity) ? data.quantity : 0)
      - (typeof data.reservedQuantity === 'number' && Number.isFinite(data.reservedQuantity) ? data.reservedQuantity : 0)
      - (typeof data.quarantinedQuantity === 'number' && Number.isFinite(data.quarantinedQuantity) ? data.quarantinedQuantity : 0)
      - (typeof data.blockedQuantity === 'number' && Number.isFinite(data.blockedQuantity) ? data.blockedQuantity : 0),
  },
}));

const { ProductionReservationService } = await import('../ProductionReservationService');

const ORDER = { id: 'po-1', orderNumber: 'PO-0001' };

function fakeCtx() {
  const updates: Array<[string, Record<string, unknown>]> = [];
  const sets: Array<[string, Record<string, unknown>]> = [];
  const ctx = {
    userId: 'user-1',
    docRef: (collection: string, id: string) => ({ path: `${collection}/${id}` }),
    update: (ref: { path: string }, data: Record<string, unknown>) => updates.push([ref.path, data]),
    set: (ref: { path: string }, data: Record<string, unknown>) => sets.push([ref.path, data]),
  } as unknown as TransactionContext;
  return { ctx, updates, sets };
}

type Reservation = Parameters<typeof ProductionReservationService.reservationState>[0];
type Stock = Parameters<typeof ProductionReservationService.reservationState>[1];

const line = (productId: string, quantity: number, productName?: string) =>
  ProductionReservationService.preparedLine('po-1', `sl-${productId}`, productId, productName, quantity);

const states = (entries: Array<[string, { reservation?: Reservation; stock?: Stock }]>) =>
  new Map(entries) as Map<string, ReturnType<typeof ProductionReservationService.reservationState>>;

// Identity fields are enforced by `ownedReservedQuantity`, so write-phase
// fixtures must describe the same (order, product, stock level) as `line('p1', ...)`.
const withIdentity = (overrides: Record<string, unknown>) => {
  const own = line('p1', 0);
  return {
    id: own.reservationId,
    productionOrderId: own.productionOrderId,
    productId: own.productId,
    stockLevelId: own.stockLevelId,
    ...overrides,
  } as Reservation;
};

describe('reservationId', () => {
  it('is deterministic per (order, stock level)', () => {
    expect(ProductionReservationService.reservationId('po-1', 'sl-1'))
      .toBe(ProductionReservationService.reservationId('po-1', 'sl-1'));
  });

  it('cannot collide for segmented ids (length-prefixed)', () => {
    expect(ProductionReservationService.reservationId('a', 'bc'))
      .not.toBe(ProductionReservationService.reservationId('ab', 'c'));
  });
});

describe('assertPrepared', () => {
  const recipe = [{ productId: 'p1', requiredQty: 5 }, { productId: 'p2', requiredQty: 2 }];

  it('accepts a prepared list that still matches the recipe', () => {
    expect(() => ProductionReservationService.assertPrepared([line('p1', 5), line('p2', 2)], recipe, 'PO-0001'))
      .not.toThrow();
  });

  it('refuses when a reserved quantity no longer matches the recipe', () => {
    expect(() => ProductionReservationService.assertPrepared([line('p1', 4, 'Bolt'), line('p2', 2)], recipe, 'PO-0001'))
      .toThrow(/recipe for PO-0001 changed.*Bolt \(reserved 4, recipe now 5\)/);
  });

  it('refuses a reserved product the recipe no longer contains', () => {
    expect(() => ProductionReservationService.assertPrepared([line('p1', 5), line('p9', 1, 'Ghost')], recipe, 'PO-0001'))
      .toThrow(/Ghost \(reserved 1, recipe now 0\)/);
  });

  it('refuses a recipe product that was never reserved', () => {
    expect(() => ProductionReservationService.assertPrepared([line('p1', 5)], recipe, 'PO-0001'))
      .toThrow(/p2 \(2, not reserved\)/);
  });
});

describe('ownedReservedQuantity', () => {
  const ownLine = line('p1', 0);
  const reservationOf = (overrides: Record<string, unknown>) => ({
    id: ownLine.reservationId,
    productionOrderId: ownLine.productionOrderId,
    productId: ownLine.productId,
    stockLevelId: ownLine.stockLevelId,
    ...overrides,
  }) as Reservation;
  const active = reservationOf({ status: 'active', reservedQuantity: 3 });

  it('returns the held quantity for an active reservation', () => {
    expect(ProductionReservationService.ownedReservedQuantity({ reservation: active, stock: { reservedQuantity: 3 } }, ownLine)).toBe(3);
  });

  it('returns 0 when nothing is held and there is no ledger entry', () => {
    expect(ProductionReservationService.ownedReservedQuantity({ stock: { reservedQuantity: 0 } }, ownLine)).toBe(0);
  });

  it('owns nothing when the order has no ledger entry, even if the shared counter is set', () => {
    // The stock counter is shared with sales reservations and other production
    // orders, so it is NOT evidence that THIS order holds anything.
    expect(ProductionReservationService.ownedReservedQuantity({ stock: { reservedQuantity: 4 } }, ownLine)).toBe(0);
  });

  it('returns 0 for a terminal reservation whose counter is clear', () => {
    expect(ProductionReservationService.ownedReservedQuantity({
      reservation: reservationOf({ status: 'released' }),
      stock: { reservedQuantity: 0 },
    }, ownLine)).toBe(0);
  });

  it('refuses a terminal reservation that still holds stock (corruption)', () => {
    expect(() => ProductionReservationService.ownedReservedQuantity({
      reservation: reservationOf({ status: 'consumed', reservedQuantity: 2 }),
      stock: { reservedQuantity: 2 },
    }, ownLine)).toThrow(/Material reservation is consumed but still holds 2 reserved/);
  });

  it('ignores another reservation\'s hold on the same stock level', () => {
    // 5 held by this order, 3 by another order on the same level.
    expect(ProductionReservationService.ownedReservedQuantity({
      reservation: reservationOf({ status: 'active', reservedQuantity: 5 }),
      stock: { reservedQuantity: 8 },
    }, ownLine)).toBe(5);
  });

  it('refuses a negative counter', () => {
    expect(() => ProductionReservationService.ownedReservedQuantity({ stock: { reservedQuantity: -1 } }, ownLine))
      .toThrow(/Reserved quantity cannot be negative/);
  });

  it('refuses a reservation belonging to another order or stock level', () => {
    expect(() => ProductionReservationService.ownedReservedQuantity({
      reservation: reservationOf({ productionOrderId: 'po-2', status: 'active', reservedQuantity: 3 }),
      stock: { reservedQuantity: 3 },
    }, ownLine)).toThrow(/ownership mismatch/);
  });

  it('refuses an active hold larger than the backing shared counter', () => {
    expect(() => ProductionReservationService.ownedReservedQuantity({
      reservation: reservationOf({ status: 'active', reservedQuantity: 5 }),
      stock: { reservedQuantity: 3 },
    }, ownLine)).toThrow(/Reconcile reserved stock/);
  });

  it('tolerates a ULP-scale shared counter shortfall but not a real one', () => {
    expect(ProductionReservationService.ownedReservedQuantity({
      reservation: reservationOf({ status: 'active', reservedQuantity: 0.1 + 0.2 }),
      stock: { reservedQuantity: 0.3 },
    }, ownLine)).toBe(0.1 + 0.2);
    expect(() => ProductionReservationService.ownedReservedQuantity({
      reservation: reservationOf({ status: 'active', reservedQuantity: 0.300000000001 }),
      stock: { reservedQuantity: 0.3 },
    }, ownLine)).toThrow(/Reconcile reserved stock/);
  });
});

describe('reserve (write phase)', () => {
  const stock = { quantity: 10, reservedQuantity: 1, quarantinedQuantity: 0, blockedQuantity: 0 };

  it('stages a new hold: counter up, availability recomputed from the balance', () => {
    const { ctx, updates, sets } = fakeCtx();
    const prepared = [line('p1', 3)];

    ProductionReservationService.getInstance().reserve(ctx, ORDER, prepared, states([['p1', { stock }]]), 'wh-1');

    expect(updates).toEqual([['stock_levels/sl-p1', { reservedQuantity: 4, availableQuantity: 6 }]]);
    expect(sets).toHaveLength(1);
    expect(sets[0]![1]).toMatchObject({
      productionOrderId: 'po-1',
      productionOrderNumber: 'PO-0001',
      productId: 'p1',
      reservedQuantity: 3,
      originalQuantity: 3,
      consumedQuantity: 0,
      releasedQuantity: 0,
      status: 'active',
    });
  });

  it('is idempotent on a retry: only the DELTA is held, the document is updated', () => {
    const { ctx, updates, sets } = fakeCtx();
    const prepared = [line('p1', 3)];
    const existing = withIdentity({ status: 'active', reservedQuantity: 3 });

    ProductionReservationService.getInstance().reserve(
      ctx, ORDER, prepared, states([['p1', { reservation: existing, stock: { ...stock, reservedQuantity: 3 } }]]), 'wh-1',
    );

    expect(updates[0]).toEqual(['stock_levels/sl-p1', { reservedQuantity: 3, availableQuantity: 7 }]);
    // The ledger document is updated too (same quantities), never re-created.
    expect(updates[1]![1]).toMatchObject({ reservedQuantity: 3, status: 'active' });
    expect(sets).toHaveLength(0);
  });

  it('refuses to over-reserve beyond available stock', () => {
    const { ctx } = fakeCtx();
    const prepared = [line('p1', 20, 'Bolt')];
    expect(() => ProductionReservationService.getInstance().reserve(ctx, ORDER, prepared, states([['p1', { stock }]]), 'wh-1'))
      .toThrow(/Insufficient available stock.*Bolt has 9 available/);
  });

  it('refuses when the order has no stock level in that warehouse', () => {
    const { ctx } = fakeCtx();
    expect(() => ProductionReservationService.getInstance().reserve(ctx, ORDER, [line('p1', 1)], states([]), 'wh-1'))
      .toThrow(/No stock level for p1/);
  });
});

describe('release (write phase)', () => {
  const activeReservation = withIdentity({ status: 'active', originalQuantity: 5, reservedQuantity: 5, releasedQuantity: 0 });

  it('gives back the requested slice and keeps the rest held', () => {
    const { ctx, updates } = fakeCtx();
    const prepared = [line('p1', 5)];

    ProductionReservationService.getInstance().release(
      ctx, prepared, states([['p1', { reservation: activeReservation, stock: { quantity: 10, reservedQuantity: 5 } }]]),
      () => 2, 'cancelled',
    );

    expect(updates[0]).toEqual(['stock_levels/sl-p1', { reservedQuantity: 3, availableQuantity: 7 }]);
    expect(updates[1]![1]).toMatchObject({ reservedQuantity: 3, releasedQuantity: 2, status: 'active', releaseReason: 'cancelled' });
  });

  it('marks the reservation released once the whole hold is gone', () => {
    const { ctx, updates } = fakeCtx();
    ProductionReservationService.getInstance().release(
      ctx, [line('p1', 5)], states([['p1', { reservation: activeReservation, stock: { quantity: 10, reservedQuantity: 5 } }]]),
      () => 5, 'cancelled',
    );
    expect(updates[1]![1]).toMatchObject({ reservedQuantity: 0, status: 'released' });
  });

  it('marks this hold released while another order still reserves the shared stock', () => {
    const { ctx, updates } = fakeCtx();
    ProductionReservationService.getInstance().release(
      ctx, [line('p1', 5)], states([['p1', { reservation: activeReservation, stock: { quantity: 10, reservedQuantity: 8 } }]]),
      () => 5, 'cancelled',
    );
    expect(updates[0]![1]).toMatchObject({ reservedQuantity: 3, availableQuantity: 7 });
    expect(updates[1]![1]).toMatchObject({ reservedQuantity: 0, releasedQuantity: 5, status: 'released' });
  });

  it('is a no-op on a retry (nothing owned)', () => {
    const { ctx, updates } = fakeCtx();
    ProductionReservationService.getInstance().release(
      ctx, [line('p1', 5)],
      states([['p1', { reservation: withIdentity({ status: 'released' }), stock: { reservedQuantity: 0 } }]]),
      () => 5, 'cancelled',
    );
    expect(updates).toEqual([]);
  });
});

describe('consume (write phase)', () => {
  const reservation = withIdentity({ status: 'active', originalQuantity: 5, reservedQuantity: 5, consumedQuantity: 0, productName: 'Bolt' });

  it('draws against the hold and reports what it covered', () => {
    const { ctx, updates } = fakeCtx();
    const covered = ProductionReservationService.getInstance().consume(
      ctx, [line('p1', 5)], states([['p1', { reservation, stock: { reservedQuantity: 5 } }]]), () => 2,
    );

    expect(covered.get('p1')).toBe(2);
    expect(updates[0]![1]).toMatchObject({ reservedQuantity: 3, consumedQuantity: 2, status: 'active' });
  });

  it('marks the reservation consumed when the hold is exhausted', () => {
    const { ctx, updates } = fakeCtx();
    ProductionReservationService.getInstance().consume(
      ctx, [line('p1', 5)], states([['p1', { reservation, stock: { reservedQuantity: 5 } }]]), () => 5,
    );
    expect(updates[0]![1]).toMatchObject({ reservedQuantity: 0, consumedQuantity: 5, status: 'consumed', releaseReason: 'consumed' });
  });

  it('refuses a draw larger than the hold instead of eating the shared counter', () => {
    const { ctx } = fakeCtx();
    expect(() => ProductionReservationService.getInstance().consume(
      ctx, [line('p1', 5, 'Bolt')], states([['p1', { reservation, stock: { reservedQuantity: 5 } }]]), () => 6,
    )).toThrow(/Completion would draw 6 of Bolt, but only 5 is held/);
  });

  it('reports zero coverage for a product with no reservation', () => {
    const { ctx } = fakeCtx();
    const covered = ProductionReservationService.getInstance().consume(
      ctx, [line('p1', 5)], states([['p1', { stock: { reservedQuantity: 0 } }]]), () => 2,
    );
    expect(covered.get('p1')).toBe(0);
  });

  it('draws only this order\'s share when another reservation holds the same stock level', () => {
    const { ctx, updates } = fakeCtx();
    const covered = ProductionReservationService.getInstance().consume(
      ctx, [line('p1', 5)], states([['p1', { reservation, stock: { reservedQuantity: 8 } }]]), () => 2,
    );
    expect(covered.get('p1')).toBe(2);
    // 5 owned − 2 drawn = 3. The other order's 3 reserved units stay untouched
    // (the counter is 8, not this order's 5).
    expect(updates[0]![1]).toMatchObject({ reservedQuantity: 3, consumedQuantity: 2, status: 'active' });
  });

  it('posts nothing against an already-consumed reservation (falls back to available stock)', () => {
    const { ctx, updates } = fakeCtx();
    const covered = ProductionReservationService.getInstance().consume(
      ctx,
      [line('p1', 5)],
      states([['p1', { reservation: withIdentity({ status: 'consumed', reservedQuantity: 0 }), stock: { reservedQuantity: 3 } }]]),
      () => 2,
    );
    expect(covered.get('p1')).toBe(0);
    expect(updates).toEqual([]);
  });
});
