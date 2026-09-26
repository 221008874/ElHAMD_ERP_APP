import { where, doc, serverTimestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { TransactionContext, BatchContext } from './TransactionContext';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { Warehouse } from '../types/firebase/warehouses';
import type { InventoryMovementType } from '../types/firebase/common';
import { settingsService } from './SettingsService';

const inventoryMovementTypes = new Set<InventoryMovementType>(['in', 'out', 'adjustment', 'transfer_in', 'transfer_out']);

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
};

export class InventoryTransactionService {
  private static stockLevels = new BaseService<StockLevel>(COLLECTIONS.STOCK_LEVELS);
  private static warehouses = new BaseService<Warehouse>(COLLECTIONS.WAREHOUSES);

  /**
   * Negative-stock policy: per-warehouse override wins, otherwise the global
   * `GeneralSettings.allowNegativeStock` (default false). Configuration read
   * (non-transactional), matching the previous settings-only behavior.
   */
  static async resolveNegativeStockAllowed(warehouseId?: string | null): Promise<boolean> {
    if (warehouseId) {
      const warehouse = await this.warehouses.getById(warehouseId).catch(() => null);
      if (warehouse?.allowNegativeStock !== undefined) return warehouse.allowNegativeStock;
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
    const newAvailable = newQuantity - reservedNow - heldNow;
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
    const availableQuantity = quantityNow - reservedQuantity - heldNow;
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
    const heldNow = this.num(data.quarantinedQuantity) + this.num(data.blockedQuantity);
    const reservedQuantity = Math.max(0, reservedNow - quantity);
    ctx.update(ref, { reservedQuantity, availableQuantity: quantityNow - reservedQuantity - heldNow });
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
      quantity: data.quantity,
      referenceType: data.referenceType,
      referenceId: data.referenceId,
      notes: data.notes ?? '',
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