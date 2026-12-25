import { where, doc, serverTimestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { TransactionContext, BatchContext } from './TransactionContext';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { Warehouse } from '../types/firebase/warehouses';
import type { InventoryMovementType } from '../types/firebase/common';
import { settingsService } from './SettingsService';

const inventoryMovementTypes = new Set<InventoryMovementType>(['in', 'out', 'adjustment', 'transfer_in', 'transfer_out']);

/**
 * Movement types whose magnitude leaves stock.
 *
 * Kept as one literal set because the SIGN DERIVATION below and the manual
 * movement guard in `InventoryService.createMovement` must agree: if a type is
 * added here and not there, the ledger and the stock level diverge again.
 */
const stockDecreasingMovementTypes = new Set<InventoryMovementType>(['out', 'transfer_out']);


type MovementData = {
  productId: string;
  warehouseId: string;
  movementType: InventoryMovementType;
  quantity: number;
  referenceType: string;
  referenceId: string;
  notes?: string;
  oldQuantity?: number;
  newQuantity?: number;
  /** Optional stock lot this movement is tied to (for lot traceability). */
  stockLotId?: string;
};

export class InventoryTransactionService {
  private static stockLevels = new BaseService<StockLevel>(COLLECTIONS.STOCK_LEVELS);
  private static warehouses = new BaseService<Warehouse>(COLLECTIONS.WAREHOUSES);

  /**
   * Negative-stock policy: per-warehouse override wins, otherwise the global
   * `GeneralSettings.allowNegativeStock` (default false). Configuration read
   * (non-transactional), matching the previous settings-only behavior.
   *
   * ── Fail-closed on a warehouse READ FAILURE ────────────────────────────────
   * The resolution order is deliberately three-way, and the three outcomes are
   * NOT interchangeable:
   *
   *   1. warehouse read succeeded, override explicitly true/false -> use it
   *   2. warehouse read succeeded, NO override (absent field)      -> inherit Global
   *   3. warehouse read FAILED                                    -> DENY (false)
   *
   * (3) used to be `.catch(() => null)`, which made a read failure
   * indistinguishable from (2): a permission error, an offline blip or a
   * malformed document silently downgraded to the global policy. That is a
   * fail-OPEN — the one direction that lets stock go negative precisely when the
   * system cannot tell you what the policy is. It is now denied and logged.
   *
   * Deliberately NOT a fallback to Global: the whole point is that we do not
   * know the answer. The write is refused, and the reason is reported rather than
   * swallowed, so the operator sees a configuration/permission problem instead
   * of a bare "insufficient stock".
   *
   * A failure reading the GLOBAL settings still propagates, which is also
   * fail-closed — an exception refuses the operation outright.
   */
  static async resolveNegativeStockAllowed(warehouseId?: string | null): Promise<boolean> {
    if (warehouseId) {
      let warehouse: Warehouse | null;
      try {
        warehouse = await this.warehouses.getById(warehouseId);
      } catch (error) {
        console.error(
          `Negative-stock policy: reading warehouse ${warehouseId} failed — denying negative stock `
          + '(fail-closed; not falling back to the global policy).',
          error,
        );
        return false;
      }
      // Only an ABSENT override means "inherit". A present `false` is a
      // deliberate "forbid at this warehouse" and must win over a permissive
      // global policy.
      if (warehouse?.allowNegativeStock !== undefined && warehouse?.allowNegativeStock !== null) {
        return warehouse.allowNegativeStock;
      }
    }
    const settings = await settingsService.getGeneralSettings();
    return settings?.allowNegativeStock ?? false;
  }

  /** Availability invariant: available = on-hand − reserved − quarantined − blocked. Missing fields read as 0 (legacy docs). */
  static num(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }

  static availableOf(data: {
    quantity?: unknown; reservedQuantity?: unknown; quarantinedQuantity?: unknown; blockedQuantity?: unknown;
  }): number {
    return this.num(data.quantity) - this.num(data.reservedQuantity) - this.num(data.quarantinedQuantity) - this.num(data.blockedQuantity);
  }

  /**
   * Rows whose stored `availableQuantity` disagrees with the invariant above.
   *
   * The counter is denormalized and later trusted, so a mismatch is either a
   * missed term in a writer or a corrupted balance. Reported, never repaired:
   * choosing which side is right automatically would hide the cause.
   */
  static availabilityMismatches(
    collection: string,
    rows: Array<{
      id: string;
      productId?: string;
      warehouseId?: string;
      availableQuantity?: unknown;
      quantity?: unknown;
      reservedQuantity?: unknown;
      quarantinedQuantity?: unknown;
      blockedQuantity?: unknown;
    }>,
    tolerance = 1e-6,
  ): Array<{
    collection: string;
    id: string;
    productId?: string;
    warehouseId?: string;
    stored: number | null;
    expected: number;
    delta: number;
  }> {
    const mismatches = [];
    for (const row of rows) {
      const expected = this.availableOf(row);
      const stored = typeof row.availableQuantity === 'number' && Number.isFinite(row.availableQuantity)
        ? row.availableQuantity
        : null;
      if (stored !== null && Math.abs(stored - expected) <= tolerance) continue;
      mismatches.push({
        collection,
        id: row.id,
        ...(row.productId ? { productId: row.productId } : {}),
        ...(row.warehouseId ? { warehouseId: row.warehouseId } : {}),
        stored,
        expected,
        delta: stored === null ? expected : stored - expected,
      });
    }
    return mismatches;
  }

  static stockLevelId(productId: string, warehouseId: string): string {
    return `${productId}_${warehouseId}`;
  }

  static aggregateByProduct<T extends { productId: string }>(
    lines: T[],
    quantityOf: (line: T) => number,
    withQuantity: (line: T, quantity: number) => T,
  ): T[] {
    const byProduct = new Map<string, T>();
    for (const line of lines) {
      const current = byProduct.get(line.productId);
      if (!current) {
        byProduct.set(line.productId, line);
        continue;
      }
      byProduct.set(line.productId, withQuantity(current, quantityOf(current) + quantityOf(line)));
    }
    return [...byProduct.values()];
  }

  static async resolveStockLevelId(
    productId: string,
    warehouseId: string,
  ): Promise<{ id: string; exists: boolean }> {
    const deterministicId = this.stockLevelId(productId, warehouseId);
    const deterministic = await this.stockLevels.getById(deterministicId);
    if (deterministic) return { id: deterministicId, exists: true };

    const results = await this.stockLevels.query({
      constraints: [
        where('productId', '==', productId),
        where('warehouseId', '==', warehouseId),
      ],
      limitCount: 1,
    });
    if (results.length > 0) {
      return { id: results[0]!.id, exists: true };
    }
    return { id: deterministicId, exists: false };
  }

  static async ensureAndUpdateStock(
    ctx: TransactionContext,
    stockLevelId: string,
    productId: string,
    warehouseId: string,
    delta: number,
    productName?: string,
    productCode?: string,
  ): Promise<{ quantity: number; availableQuantity: number }> {
    const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
    const snap = await ctx.get(ref);
    const data = snap.data();

    // Warehouse override first, then global setting (default false)
    const allowNegativeStock = await this.resolveNegativeStockAllowed(warehouseId);

    if (!data) {
      if (delta < 0 && !allowNegativeStock) {
        throw new Error(
          `Insufficient unreserved stock for product ${productName ?? productId}: have 0 available, need ${-delta}`
        );
      }
      ctx.set(ref, {
        productId,
        warehouseId,
        productName: productName ?? '',
        productCode: productCode ?? '',
        quantity: delta,
        reservedQuantity: 0,
        availableQuantity: delta,
        quarantinedQuantity: 0,
        blockedQuantity: 0,
        minimumStockLevel: 0,
      });
      return { quantity: delta, availableQuantity: delta };
    }

    const newQuantity = (data.quantity as number) + delta;
    const reservedNow = this.num(data.reservedQuantity);
    const heldNow = this.num(data.quarantinedQuantity) + this.num(data.blockedQuantity);
    const availableNow = typeof data.availableQuantity === 'number'
      ? data.availableQuantity
      : (data.quantity as number) - reservedNow - heldNow;

    // Out-movements must not silently consume reserved (committed-to-orders)
    // stock. Only the explicit allowNegativeStock override permits this.
    if (delta < 0 && !allowNegativeStock && availableNow < -delta) {
      throw new Error(
        `Insufficient unreserved stock for product ${productName ?? productId}: have ${availableNow} available, need ${-delta}`
      );
    }
    if (!allowNegativeStock && newQuantity < 0) {
      throw new Error(
        `Stock quantity cannot be negative for product ${productName ?? productId}. Current: ${data.quantity}, delta: ${delta}`
      );
    }
    // Recompute available from the source-of-truth balance (never blind -delta)
    // so the invariant available = quantity - reserved - quarantined - blocked holds.
    const newAvailable = this.availableOf({
      quantity: newQuantity,
      reservedQuantity: reservedNow,
      quarantinedQuantity: data.quarantinedQuantity,
      blockedQuantity: data.blockedQuantity,
    });
    ctx.update(ref, { quantity: newQuantity, availableQuantity: newAvailable });
    return { quantity: newQuantity, availableQuantity: newAvailable };
  }

  static async reserveStock(
    ctx: TransactionContext,
    stockLevelId: string,
    productId: string,
    quantity: number,
    productName?: string,
  ): Promise<{ quantity: number; reservedQuantity: number; availableQuantity: number }> {
    const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
    const snap = await ctx.get(ref);
    const data = snap.data();

    if (!data) {
      throw new Error(`Stock level not found for reservation (product ${productName ?? productId})`);
    }

    const quantityNow = this.num(data.quantity);
    const reservedNow = this.num(data.reservedQuantity);
    const heldNow = this.num(data.quarantinedQuantity) + this.num(data.blockedQuantity);
    const availableNow = typeof data.availableQuantity === 'number'
      ? data.availableQuantity
      : quantityNow - reservedNow - heldNow;

    if (availableNow < quantity) {
      throw new Error(
        `Insufficient available stock for ${productName ?? productId}: have ${availableNow}, need ${quantity}`
      );
    }

    const reservedQuantity = reservedNow + quantity;
    const availableQuantity = this.availableOf({
      quantity: quantityNow,
      reservedQuantity,
      quarantinedQuantity: data.quarantinedQuantity,
      blockedQuantity: data.blockedQuantity,
    });
    ctx.update(ref, { reservedQuantity, availableQuantity });
    return { quantity: quantityNow, reservedQuantity, availableQuantity };
  }

  static async releaseStock(ctx: TransactionContext, stockLevelId: string, quantity: number): Promise<void> {
    const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
    const snap = await ctx.get(ref);
    const data = snap.data();
    if (!data) return;

    const quantityNow = this.num(data.quantity);
    const reservedNow = this.num(data.reservedQuantity);
    const reservedQuantity = Math.max(0, reservedNow - quantity);
    ctx.update(ref, {
      reservedQuantity,
      availableQuantity: this.availableOf({
        quantity: quantityNow,
        reservedQuantity,
        quarantinedQuantity: data.quarantinedQuantity,
        blockedQuantity: data.blockedQuantity,
      }),
    });
  }

  /**
   * Move `quantity` units from available into quarantine or blocked hold.
   * Holds never change on-hand; they only reduce availability.
   */
  static async holdStock(
    ctx: TransactionContext,
    stockLevelId: string,
    quantity: number,
    kind: 'quarantine' | 'block',
    reason: string,
  ): Promise<{ quarantinedQuantity: number; blockedQuantity: number; availableQuantity: number }> {
    if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Hold quantity must be positive and finite');
    if (!reason?.trim()) throw new Error('A hold reason is required');
    const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
    const snap = await ctx.get(ref);
    const data = snap.data();
    if (!data) throw new Error('Stock level not found for hold');

    const quantityNow = this.num(data.quantity);
    const reservedNow = this.num(data.reservedQuantity);
    const quarantinedNow = this.num(data.quarantinedQuantity);
    const blockedNow = this.num(data.blockedQuantity);
    const availableNow = this.availableOf({ quantity: quantityNow, reservedQuantity: reservedNow, quarantinedQuantity: quarantinedNow, blockedQuantity: blockedNow });
    if (availableNow < quantity) {
      throw new Error(`Insufficient available stock to hold: have ${availableNow}, need ${quantity}`);
    }
    const field = kind === 'quarantine' ? 'quarantinedQuantity' : 'blockedQuantity';
    const next = {
      quarantinedQuantity: kind === 'quarantine' ? quarantinedNow + quantity : quarantinedNow,
      blockedQuantity: kind === 'block' ? blockedNow + quantity : blockedNow,
    };
    const availableQuantity = quantityNow - reservedNow - next.quarantinedQuantity - next.blockedQuantity;
    ctx.update(ref, { [field]: next[field], availableQuantity, holdReason: reason.trim() });
    return { ...next, availableQuantity };
  }

  /** Move `quantity` units from a hold back to available. */
  static async releaseHold(
    ctx: TransactionContext,
    stockLevelId: string,
    quantity: number,
    kind: 'quarantine' | 'block',
  ): Promise<{ quarantinedQuantity: number; blockedQuantity: number; availableQuantity: number }> {
    if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Release quantity must be positive and finite');
    const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
    const snap = await ctx.get(ref);
    const data = snap.data();
    if (!data) throw new Error('Stock level not found for hold release');

    const quantityNow = this.num(data.quantity);
    const reservedNow = this.num(data.reservedQuantity);
    const field = kind === 'quarantine' ? 'quarantinedQuantity' : 'blockedQuantity';
    const heldNow = this.num((data as Record<string, unknown>)[field]);
    if (heldNow < quantity) {
      throw new Error(`Insufficient ${kind} hold to release: have ${heldNow}, need ${quantity}`);
    }
    const next = {
      quarantinedQuantity: this.num(data.quarantinedQuantity) - (kind === 'quarantine' ? quantity : 0),
      blockedQuantity: this.num(data.blockedQuantity) - (kind === 'block' ? quantity : 0),
    };
    const availableQuantity = quantityNow - reservedNow - next.quarantinedQuantity - next.blockedQuantity;
    ctx.update(ref, { [field]: next[field], availableQuantity });
    return { ...next, availableQuantity };
  }

  static validateMovementData(data: MovementData): void {
    if (!inventoryMovementTypes.has(data.movementType)) {
      throw new Error('Invalid inventory movement type');
    }
    if (!Number.isFinite(data.quantity) || data.quantity === 0) {
      throw new Error('Inventory movement quantity must be finite and non-zero');
    }
    if (typeof data.productId !== 'string' || !data.productId.trim()) {
      throw new Error('Inventory movement product is required');
    }
    if (typeof data.warehouseId !== 'string' || !data.warehouseId.trim()) {
      throw new Error('Inventory movement warehouse is required');
    }
    if (typeof data.referenceType !== 'string' || !data.referenceType.trim()) {
      throw new Error('Inventory movement reference type is required');
    }
    if (typeof data.referenceId !== 'string' || !data.referenceId.trim()) {
      throw new Error('Inventory movement reference ID is required');
    }
  }

  /**
   * The signed delta a movement of this type represents.
   *
   *   in / transfer_in    -> positive (stock arrived)
   *   out / transfer_out  -> negative (stock left)
   *   adjustment          -> as given; the sign is the correction direction
   *
   * Single source of truth for both the ledger writer below and the manual
   * movement path in `InventoryService.createMovement`, so a stock change and
   * its ledger row can never be written with opposing signs.
   */
  static signedMovementQuantity(movementType: InventoryMovementType, quantity: number): number {
    // `adjustment` is the deliberate exception: for a stocktake variance or a
    // write-off the sign IS the information (which way it was corrected), so it
    // is passed through untouched rather than forced to a type-derived sign.
    if (movementType === 'adjustment') return quantity;
    const magnitude = Math.abs(quantity);
    return stockDecreasingMovementTypes.has(movementType) ? -magnitude : magnitude;
  }

  static createMovement(
    ctx: TransactionContext | BatchContext,
    data: MovementData,
  ) {
    this.validateMovementData(data);

    const ref = doc(ctx.collectionRef(COLLECTIONS.STOCK_MOVEMENTS));
    ctx.set(ref, {
      productId: data.productId,
      warehouseId: data.warehouseId,
      movementType: data.movementType,
      // Persist the SIGN the movement represents, derived from the movement
      // type rather than trusting whatever sign the caller happened to send.
      //
      // Almost every caller passes the natural positive magnitude with
      // movementType 'out' (deliveries, purchase returns, production issues,
      // lot issues, FEFO consumption), so the ledger recorded `+5` for a row
      // that had moved stock by -5 — rendered green "+5" under a "صادر" label.
      // The ledger row and the stock level must never contradict each other.
      //
      // `adjustment` is the deliberate exception: for a stocktake variance or a
      // write-off the sign IS the information (which way it was corrected), so
      // it is preserved as given rather than forced.
      quantity: InventoryTransactionService.signedMovementQuantity(
        data.movementType,
        data.quantity,
      ),
      referenceType: data.referenceType,
      referenceId: data.referenceId,
      notes: data.notes ?? '',
      ...(data.stockLotId ? { stockLotId: data.stockLotId } : {}),
      // Optional adjustment snapshot; omitted (not undefined — Firestore
      // rejects undefined values) when the caller has no before/after.
      ...(typeof data.oldQuantity === 'number' ? { oldQuantity: data.oldQuantity } : {}),
      ...(typeof data.newQuantity === 'number' ? { newQuantity: data.newQuantity } : {}),
      createdBy: ctx.userId,
      createdAt: serverTimestamp(),
    });
    return ref;
  }
}