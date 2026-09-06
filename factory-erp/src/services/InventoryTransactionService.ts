import { where, doc, collection, serverTimestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import { db } from '../lib/firebase';
import type { TransactionContext, BatchContext } from './TransactionContext';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { InventoryMovementType } from '../types/firebase/common';
import { settingsService } from './SettingsService';

export class InventoryTransactionService {
  private static stockLevels = new BaseService<StockLevel>(COLLECTIONS.STOCK_LEVELS);

  static async resolveStockLevelId(
    productId: string,
    warehouseId: string,
  ): Promise<{ id: string; exists: boolean }> {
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
    const ref = doc(collection(db, COLLECTIONS.STOCK_LEVELS));
    return { id: ref.id, exists: false };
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

    // Fetch setting for negative stock allowance (default false)
    const settings = await settingsService.getGeneralSettings();
    const allowNegativeStock = settings?.allowNegativeStock ?? false;

    if (!data) {
      ctx.set(ref, {
        productId,
        warehouseId,
        productName: productName ?? '',
        productCode: productCode ?? '',
        quantity: delta,
        reservedQuantity: 0,
        availableQuantity: delta,
        minimumStockLevel: 0,
      });
      return { quantity: delta, availableQuantity: delta };
    }

    const newQuantity = (data.quantity as number) + delta;
    const reservedNow = typeof data.reservedQuantity === 'number' ? data.reservedQuantity : 0;
    const availableNow = typeof data.availableQuantity === 'number'
      ? data.availableQuantity
      : (data.quantity as number) - reservedNow;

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
    // so the invariant available = quantity - reserved always holds.
    const newAvailable = newQuantity - reservedNow;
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

    const quantityNow = typeof data.quantity === 'number' ? data.quantity : 0;
    const reservedNow = typeof data.reservedQuantity === 'number' ? data.reservedQuantity : 0;
    const availableNow = typeof data.availableQuantity === 'number'
      ? data.availableQuantity
      : quantityNow - reservedNow;

    if (availableNow < quantity) {
      throw new Error(
        `Insufficient available stock for ${productName ?? productId}: have ${availableNow}, need ${quantity}`
      );
    }

    const reservedQuantity = reservedNow + quantity;
    ctx.update(ref, { reservedQuantity, availableQuantity: quantityNow - reservedQuantity });
    return { quantity: quantityNow, reservedQuantity, availableQuantity: quantityNow - reservedQuantity };
  }

  static async releaseStock(ctx: TransactionContext, stockLevelId: string, quantity: number): Promise<void> {
    const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
    const snap = await ctx.get(ref);
    const data = snap.data();
    if (!data) return;

    const quantityNow = typeof data.quantity === 'number' ? data.quantity : 0;
    const reservedNow = typeof data.reservedQuantity === 'number' ? data.reservedQuantity : 0;
    const reservedQuantity = Math.max(0, reservedNow - quantity);
    ctx.update(ref, { reservedQuantity, availableQuantity: quantityNow - reservedQuantity });
  }

  static createMovement(
    ctx: TransactionContext | BatchContext,
    data: {
      productId: string;
      warehouseId: string;
      movementType: InventoryMovementType;
      quantity: number;
      referenceType: string;
      referenceId: string;
      notes?: string;
    },
  ) {
    const ref = doc(ctx.collectionRef(COLLECTIONS.STOCK_MOVEMENTS));
    ctx.set(ref, {
      productId: data.productId,
      warehouseId: data.warehouseId,
      movementType: data.movementType,
      quantity: data.quantity,
      referenceType: data.referenceType,
      referenceId: data.referenceId,
      notes: data.notes ?? '',
      createdBy: ctx.userId,
      createdAt: serverTimestamp(),
    });
    return ref;
  }
}