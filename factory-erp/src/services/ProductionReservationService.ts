import { where, serverTimestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { COLLECTIONS } from '../constants/collections';
import type { TransactionContext } from './TransactionContext';
import type { ProductionReservation } from '../types/firebase/production_reservations';

/**
 * ProductionReservationService — material reservation for production orders.
 *
 * THE PROBLEM IT SOLVES
 *
 * Nothing held stock between approval and completion. Ten approved orders for
 * the same component all showed full availability, the shop floor ran batch
 * one, and batches two through ten failed at COMPLETION — after the material had
 * been issued and the machine had run. The operator had no way to know which
 * orders were actually buildable, and the failure arrived far too late to plan
 * around.
 *
 * THE MODEL (mirrors the sales reservation ledger, deliberately)
 *
 * The reservation DOCUMENT is the ownership record; `stock_levels.reservedQuantity`
 * is the availability cache. Both are written on every path, and the two are
 * cross-checked on read:
 *
 *   - the counter stops a second order from reserving the same units;
 *   - the document is what makes releasing a SLICE safe later — you cannot
 *     subtract from a shared counter without knowing whose hold you are freeing.
 *
 * A counter-only design would be simpler and wrong: `completeProduction` runs
 * repeatedly against partial quantities, and `shortClose` deliberately keeps the
 * material it already issued while abandoning the remainder, so both need to
 * release an amount that belongs to THIS order.
 *
 * READ-BEFORE-WRITE
 *
 * The client SDK rejects a `get()` after any write inside a transaction. Every
 * read helper here therefore takes `ctx` and must be called in the READ phase;
 * the release/consume helpers take pre-read snapshots and only write. The
 * sequencing is commented at each call site in `ProductionService`.
 */
export class ProductionReservationService {
  private static instance: ProductionReservationService;

  private readonly reservations: BaseService<ProductionReservation>;

  private constructor() {
    this.reservations = new BaseService<ProductionReservation>(COLLECTIONS.PRODUCTION_RESERVATIONS);
  }

  static getInstance(): ProductionReservationService {
    if (!ProductionReservationService.instance) {
      ProductionReservationService.instance = new ProductionReservationService();
    }
    return ProductionReservationService.instance;
  }

  /**
   * Collision-free deterministic id: one reservation per (order, stock level).
   *
   * Length-prefixed so `(a, bc)` and `(ab, c)` cannot collide — the same scheme
   * `salesOrderReservationId` uses.
   */
  static reservationId(productionOrderId: string, stockLevelId: string): string {
    return `${productionOrderId.length}:${productionOrderId}:${stockLevelId.length}:${stockLevelId}`;
  }

  /** One prepared line: a component of the order, in a specific warehouse's stock level. */
  static preparedLine(productionOrderId: string, stockLevelId: string, productId: string, productName: string | undefined, quantity: number) {
    return {
      reservationId: ProductionReservationService.reservationId(productionOrderId, stockLevelId),
      productionOrderId,
      stockLevelId,
      productId,
      productName,
      quantity,
    };
  }

  /**
   * Re-verify that what we prepared outside the transaction still describes the
   * order's BOM.
   *
   * The prepared list is computed from the order + BOM read OUTSIDE the
   * transaction (stock level ids cannot be resolved inside one — the client SDK
   * has no transactional query). Between those two points the BOM could have been
   * revised, so the quantity we are about to reserve may no longer be the recipe.
   * Catching it here costs nothing; reserving the wrong amount would be
   * invisible until completion.
   */
  static assertPrepared(
    prepared: ReturnType<typeof ProductionReservationService.preparedLine>[],
    currentLines: Array<{ productId: string; requiredQty: number }>,
    orderLabel: string,
  ): void {
    const expected = new Map<string, number>();
    for (const line of currentLines) {
      expected.set(line.productId, (expected.get(line.productId) ?? 0) + line.requiredQty);
    }
    let drift: string | null = null;
    for (const line of prepared) {
      const want = expected.get(line.productId);
      if (want === undefined || Math.abs(want - line.quantity) > 1e-6) {
        drift = drift
          ? `${drift}, ${line.productName ?? line.productId} (reserved ${line.quantity}, recipe now ${want ?? 0})`
          : `${line.productName ?? line.productId} (reserved ${line.quantity}, recipe now ${want ?? 0})`;
      }
      expected.delete(line.productId);
    }
    for (const [productId, qty] of expected) {
      drift = drift ? `${drift}, ${productId} (${qty}, not reserved)` : `${productId} (${qty}, not reserved)`;
    }
    if (drift) {
      throw new Error(
        `The recipe for ${orderLabel} changed between preparing the material hold and committing it (${drift}). Retry the operation so the hold matches the current BOM.`,
      );
    }
  }

  /** A reservation document plus the stock-level snapshot it was validated against. */
  static reservationState(reservation: ProductionReservation | undefined, stock: Record<string, unknown> | undefined) {
    return { reservation, stock };
  }

  private static quantitiesEqual(expected: number, actual: number): boolean {
    // UoM defines no fixed quantity precision; tolerate only binary arithmetic roundoff.
    return Math.abs(expected - actual) <= Math.abs(expected) * Number.EPSILON * 4;
  }

  /**
   * How much of a reservation THIS order may still draw.
   *
   * Mirrors the sales `ownedReservedQuantity` gate, and is the second half of
   * the idempotency contract (the order's own status gate is the first): a
   * terminal reservation holding a non-zero balance is CORRUPTION, not something
   * to paper over, because the availability identity on `stock_levels` is already
   * relying on that number.
   */
  static ownedReservedQuantity(
    state: { reservation?: ProductionReservation; stock?: Record<string, unknown> },
    line: ReturnType<typeof ProductionReservationService.preparedLine>,
  ): number {
    const { reservation, stock } = state;
    if (!reservation) return 0;
    if (
      reservation.id !== line.reservationId
      || reservation.productionOrderId !== line.productionOrderId
      || reservation.productId !== line.productId
      || reservation.stockLevelId !== line.stockLevelId
    ) {
      throw new Error(`Reservation ownership mismatch for production order ${line.productionOrderId}, product ${line.productId}`);
    }
    const reservedQuantity = InventoryTransactionService.num(reservation.reservedQuantity);
    if (reservedQuantity < 0) {
      throw new Error(`Reserved quantity cannot be negative (resolved ${reservedQuantity}) — reconcile the reservation before continuing.`);
    }
    if (reservation.status !== 'active') {
      if (reservedQuantity !== 0) {
        throw new Error(`Material reservation is ${reservation.status} but still holds ${reservedQuantity}. Reconcile reserved stock before continuing.`);
      }
      return 0;
    }
    const sharedReservedQuantity = InventoryTransactionService.num(stock?.reservedQuantity);
    if (reservedQuantity > sharedReservedQuantity
      && !ProductionReservationService.quantitiesEqual(sharedReservedQuantity, reservedQuantity)) {
      throw new Error(`This order holds ${reservedQuantity} but its stock level only reports ${sharedReservedQuantity} reserved. Reconcile reserved stock before continuing.`);
    }
    return reservedQuantity;
  }

  /**
   * READ phase — load the reservation + stock level for each prepared line.
   * Batch in one `Promise.all` so a wide BOM does not serialise.
   */
  async readStates(
    ctx: TransactionContext,
    prepared: ReturnType<typeof ProductionReservationService.preparedLine>[],
  ): Promise<Map<string, ReturnType<typeof ProductionReservationService.reservationState>>> {
    const entries = await Promise.all(
      prepared.map(async (line) => {
        const [reservationSnap, stockSnap] = await Promise.all([
          ctx.get(ctx.docRef(COLLECTIONS.PRODUCTION_RESERVATIONS, line.reservationId)),
          ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, line.stockLevelId)),
        ]);
        return [
          line.productId,
          ProductionReservationService.reservationState(
            (reservationSnap.data() as ProductionReservation | undefined) ?? undefined,
            (stockSnap.data() as Record<string, unknown> | undefined) ?? undefined,
          ),
        ] as const;
      }),
    );
    return new Map(entries);
  }

  /**
   * WRITE phase — take the hold.
   *
   * `states` must come from `readStates` in the SAME transaction attempt, so the
   * counter we adjust is the one we validated. On an optimistic-concurrency retry
   * the whole body re-runs and re-reads, which is what makes two orders starting
   * at the same instant safe: the loser sees the winner's committed reservation
   * and is refused for insufficient availability.
   */
  reserve(
    ctx: TransactionContext,
    order: { id: string; orderNumber: string },
    prepared: ReturnType<typeof ProductionReservationService.preparedLine>[],
    states: Map<string, ReturnType<typeof ProductionReservationService.reservationState>>,
    warehouseId: string,
  ): void {
    for (const line of prepared) {
      const stock = states.get(line.productId)?.stock;
      if (!stock) {
        throw new Error(
          `No stock level for ${line.productName ?? line.productId} in this warehouse — the order cannot hold material it cannot draw from. Set the order's warehouse, or create the stock level first.`,
        );
      }
      const existing = states.get(line.productId)?.reservation;

      // Already held by this order (a retried start, or a second call): release
      // the difference rather than stacking a second hold on top.
      const heldNow = ProductionReservationService.ownedReservedQuantity({ reservation: existing, stock }, line);
      const targetQuantity = line.quantity;
      const delta = targetQuantity - heldNow;

      const quantityNow = InventoryTransactionService.num(stock.quantity);
      const reservedNow = InventoryTransactionService.num(stock.reservedQuantity);
      const heldNowQty = InventoryTransactionService.num(stock.quarantinedQuantity) + InventoryTransactionService.num(stock.blockedQuantity);
      const availableNow = quantityNow - reservedNow - heldNowQty;

      if (delta > 0 && availableNow < delta) {
        throw new Error(
          `Insufficient available stock to start: ${line.productName ?? line.productId} has ${availableNow} available in this warehouse and the order needs ${delta} more. Start the order that can be built, or receive more stock first.`,
        );
      }

      const reservedQuantity = reservedNow + delta;
      ctx.update(ctx.docRef(COLLECTIONS.STOCK_LEVELS, line.stockLevelId), {
        reservedQuantity,
        // Recomputed from the balance, never `available - delta`: the identity
        // `firestore.rules` asserts is exact, so the arithmetic has to be the
        // same one the rules re-derive.
        availableQuantity: quantityNow - reservedQuantity - heldNowQty,
      });

      if (existing) {
        ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_RESERVATIONS, line.reservationId), {
          reservedQuantity: targetQuantity,
          status: 'active',
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });
      } else {
        ctx.set(ctx.docRef(COLLECTIONS.PRODUCTION_RESERVATIONS, line.reservationId), {
          id: line.reservationId,
          productionOrderId: order.id,
          productionOrderNumber: order.orderNumber,
          productId: line.productId,
          productName: line.productName,
          warehouseId,
          stockLevelId: line.stockLevelId,
          originalQuantity: targetQuantity,
          reservedQuantity: targetQuantity,
          consumedQuantity: 0,
          releasedQuantity: 0,
          status: 'active',
        } as unknown as ProductionReservation);
      }
    }
  }

  /**
   * WRITE phase — give units back to the pool.
   *
   * `quantity <= 0` is a no-op, which is what makes a retried cancel or
   * short-close safe: the reservation is already terminal, the owned quantity is
   * 0, and nothing is written.
   */
  release(
    ctx: TransactionContext,
    prepared: ReturnType<typeof ProductionReservationService.preparedLine>[],
    states: Map<string, ReturnType<typeof ProductionReservationService.reservationState>>,
    quantityFor: (line: ReturnType<typeof ProductionReservationService.preparedLine>) => number,
    reason: ProductionReservation['releaseReason'],
  ): void {
    for (const line of prepared) {
      const state = states.get(line.productId);
      const reservation = state?.reservation;
      if (!reservation) continue;
      const stock = state?.stock;
      if (!stock) continue;

      const owned = ProductionReservationService.ownedReservedQuantity({ reservation, stock }, line);
      if (owned <= 0) continue;

      const requestedRelease = Math.max(0, Math.min(owned, quantityFor(line)));
      if (requestedRelease <= 0) continue;
      const fullyReleased = ProductionReservationService.quantitiesEqual(owned, requestedRelease);
      const releaseQuantity = fullyReleased ? owned : requestedRelease;
      const releasedQuantity = fullyReleased
        ? reservation.originalQuantity - InventoryTransactionService.num(reservation.consumedQuantity)
        : InventoryTransactionService.num(reservation.releasedQuantity) + releaseQuantity;

      const quantityNow = InventoryTransactionService.num(stock.quantity);
      const reservedNow = InventoryTransactionService.num(stock.reservedQuantity);
      const heldNowQty = InventoryTransactionService.num(stock.quarantinedQuantity) + InventoryTransactionService.num(stock.blockedQuantity);
      const reservedQuantity = Math.max(0, reservedNow - releaseQuantity);

      ctx.update(ctx.docRef(COLLECTIONS.STOCK_LEVELS, line.stockLevelId), {
        reservedQuantity,
        availableQuantity: quantityNow - reservedQuantity - heldNowQty,
      });
      ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_RESERVATIONS, line.reservationId), {
        reservedQuantity: fullyReleased ? 0 : owned - releaseQuantity,
        releasedQuantity,
        status: fullyReleased ? 'released' : reservation.status,
        releaseReason: reason,
        releasedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedBy: ctx.userId,
      });
    }
  }

  /**
   * WRITE phase — draw material against the hold.
   *
   * Returns, per product, how much of the draw was covered by THIS order's hold.
   * The caller subtracts that from the stock level's `reservedQuantity` in the
   * same commit, because leaving it would leak: the units are physically gone
   * yet still spoken for, permanently depressing availability for everyone else.
   *
   * A draw LARGER than the hold is refused rather than silently eating the
   * counter. That is the whole point of the ledger — it is exactly the case
   * where the order consumed stock another order was counting on.
   */
  consume(
    ctx: TransactionContext,
    prepared: ReturnType<typeof ProductionReservationService.preparedLine>[],
    states: Map<string, ReturnType<typeof ProductionReservationService.reservationState>>,
    quantityFor: (line: ReturnType<typeof ProductionReservationService.preparedLine>) => number,
  ): Map<string, number> {
    const covered = new Map<string, number>();
    for (const line of prepared) {
      const state = states.get(line.productId);
      const reservation = state?.reservation;
      if (!reservation) {
        covered.set(line.productId, 0);
        continue;
      }
      const stock = state?.stock;
      if (!stock) continue;

      const owned = ProductionReservationService.ownedReservedQuantity({ reservation, stock }, line);
      const requestedDraw = Math.max(0, quantityFor(line));
      if (requestedDraw <= 0) continue;
      const fullyConsumed = ProductionReservationService.quantitiesEqual(owned, requestedDraw);
      if (requestedDraw > owned && !fullyConsumed) {
        throw new Error(
          `Completion would draw ${requestedDraw} of ${reservation.productName ?? line.productId}, but only ${owned} is held for this order in this warehouse. Complete against the warehouse the order was started in, or raise the order's material hold.`,
        );
      }

      const draw = fullyConsumed ? owned : requestedDraw;
      const consumedQuantity = fullyConsumed
        ? reservation.originalQuantity - InventoryTransactionService.num(reservation.releasedQuantity)
        : InventoryTransactionService.num(reservation.consumedQuantity) + draw;
      const reservedQuantity = fullyConsumed ? 0 : owned - draw;

      ctx.update(ctx.docRef(COLLECTIONS.PRODUCTION_RESERVATIONS, line.reservationId), {
        reservedQuantity,
        consumedQuantity,
        status: fullyConsumed ? 'consumed' : reservation.status,
        ...(fullyConsumed ? { consumedAt: serverTimestamp(), releaseReason: 'consumed' as const } : {}),
        updatedAt: serverTimestamp(),
        updatedBy: ctx.userId,
      });
      covered.set(line.productId, owned > 0 ? draw : 0);
    }
    return covered;
  }

  /** Non-transactional read, for display (the order detail page / diagnostics). */
  async listByOrder(productionOrderId: string): Promise<ProductionReservation[]> {
    return this.reservations.query({
      constraints: [where('productionOrderId', '==', productionOrderId)],
      limitCount: 100,
    });
  }
}

export const productionReservationService = ProductionReservationService.getInstance();
