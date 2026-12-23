import { doc, where, serverTimestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import { InventoryTransactionService } from './InventoryTransactionService';
import { runBusinessTransaction } from './TransactionContext';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
import type { StockLot, StockLotCreate, StockLotUpdate, StockLotListParams } from '../types/firebase';

/** Quantities are fractional; keep hold arithmetic exact to 6dp like the rest of the inventory module. */
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/**
 * Earliest-expiry-first, with lots that have NO expiry last.
 *
 * `expiryDate` is optional, so this cannot be a Firestore `orderBy`: ordering on
 * an absent field filters those documents out entirely (see
 * `LotService.getLotsByProduct`). Sorting here is what makes "no expiry sorts
 * last" true rather than aspirational.
 */
export function sortLotsByExpiry(lots: StockLot[]): StockLot[] {
  const time = (lot: StockLot): number => {
    // `expiryDate` is typed `Date` but a document read from Firestore carries a
    // Timestamp, and a legacy row could carry either, a string, or nothing. All
    // three are handled explicitly rather than cast: an unsound guard here sorts
    // stock by NaN, which is the same class of silent wrong answer the optional
    // field caused in the first place.
    const raw: unknown = lot.expiryDate;
    if (raw === null || raw === undefined) return Number.POSITIVE_INFINITY;
    if (raw instanceof Date) return Number.isFinite(raw.getTime()) ? raw.getTime() : Number.POSITIVE_INFINITY;
    if (typeof raw === 'object') {
      const toDate = (raw as { toDate?: unknown }).toDate;
      if (typeof toDate === 'function') {
        const d = (toDate as () => Date).call(raw);
        const t = d instanceof Date ? d.getTime() : Number.NaN;
        return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
      }
    }
    if (typeof raw === 'string' || typeof raw === 'number') {
      const t = new Date(raw).getTime();
      return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
    }
    return Number.POSITIVE_INFINITY;
  };
  return [...lots].sort((a, b) => {
    const delta = time(a) - time(b);
    // The server no longer orders this read, so the tie-break is what makes the
    // result deterministic — and stable across calls, which matters when a caller
    // compares two reads or splits a batch across them.
    if (delta !== 0) return delta;
    return String(a.lotNumber ?? '').localeCompare(String(b.lotNumber ?? ''));
  });
}

export class LotService extends BaseService<StockLot> {
  constructor() {
    super(COLLECTIONS.STOCK_LOTS);
  }

  /**
   * Every lot mutation is an inventory write, and `firestore.rules` already
   * requires `inventory:write` for it. The service-layer check exists so a
   * caller without the permission gets a clear, local refusal (and an Arabic
   * message through the UI) instead of a raw PERMISSION_DENIED from the
   * database -- the convention every other inventory service follows.
   */
  private async assertCanWrite(): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
  }

  async createLot(data: StockLotCreate): Promise<StockLot> {
    await this.assertCanWrite();
    if (!Number.isFinite(data.quantity) || data.quantity < 0) {
      throw new Error('Lot quantity must be a non-negative number');
    }

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
      data.productId,
      data.warehouseId,
    );
    const id = await runBusinessTransaction({
      operation: async (ctx) => {
        await InventoryTransactionService.ensureAndUpdateStock(
          ctx,
          stockLevelId,
          data.productId,
          data.warehouseId,
          data.quantity,
        );
        const ref = doc(ctx.collectionRef(COLLECTIONS.STOCK_LOTS));
         ctx.set(ref, {
           ...data,
           quantity: data.quantity,
           reservedQuantity: 0,
           availableQuantity: data.quantity,
           status: data.status ?? 'active',
          qualityStatus: data.qualityStatus ?? 'pending',
        });
        return ref.id;
      },
    });
    const lot = await this.getById(id);
    if (!lot) throw new Error('Lot not found');
    return lot;
  }

  async updateLot(id: string, data: StockLotUpdate): Promise<void> {
    await this.assertCanWrite();
    if ('quantity' in data || 'reservedQuantity' in data || 'quarantinedQuantity' in data || 'availableQuantity' in data) {
      throw new Error('Lot quantities cannot be edited directly; use inventory receive, consume, or transfer operations');
    }
    // I2: `LotsPage` drives quarantine from here, and a status-only write would
    // skip the quantity hold entirely — exactly the split this finding is about.
    // Route every hold/release status through the transactional path instead.
    if (data.status === 'quarantine' || data.status === 'recalled' || data.status === 'expired') {
      await this.applyLotHold(id, true, { status: data.status, ...(data.qualityStatus ? { qualityStatus: data.qualityStatus } : {}), ...(data.qualityNotes ? { qualityNotes: data.qualityNotes } : {}) });
      return;
    }
    if (data.status === 'active') {
      await this.applyLotHold(id, false, { status: 'active', ...(data.qualityStatus ? { qualityStatus: data.qualityStatus } : {}) });
      return;
    }
    const lot = await this.getById(id);
    if (!lot) throw new Error('Lot not found');
    await this.update(id, data as Partial<StockLot> & Record<string, unknown>);
  }

  async listLots(params: StockLotListParams): Promise<PaginatedResult<StockLot>> {
    const constraints: QueryConstraint[] = [];
    if (params.productId) constraints.push(where('productId', '==', params.productId));
    if (params.warehouseId) constraints.push(where('warehouseId', '==', params.warehouseId));
    if (params.status) constraints.push(where('status', '==', params.status));
    if (params.qualityStatus) constraints.push(where('qualityStatus', '==', params.qualityStatus));
    if (params.lotNumber) constraints.push(where('lotNumber', '==', params.lotNumber));
    if (params.search?.trim()) {
      const term = params.search.trim();
      // High sentinel (same convention as BaseEntityService) so the range
      // covers every string with the prefix.
      const hi = String.fromCharCode(0xf8ff);
      constraints.push(
        where('lotNumber', '>=', term),
        where('lotNumber', '<=', term + hi),
      );
    }
    return this.queryPaginated({
      constraints,
      orderByField: 'lotNumber',
      limitCount: params.limit ?? 50,
      cursor: params.startAfterId,
    });
  }

  async getLotByNumber(lotNumber: string): Promise<StockLot | null> {
    const lots = await this.query({
      constraints: [where('lotNumber', '==', lotNumber)],
      limitCount: 1,
    });
    return lots[0] ?? null;
  }

  async getStockLot(lotNumber: string, productId: string, warehouseId: string): Promise<StockLot | null> {
    const lots = await this.getLotsByProduct(productId, warehouseId);
    return lots.find((lot) => lot.lotNumber === lotNumber) ?? null;
  }

  async getLotsByProduct(productId: string, warehouseId?: string): Promise<StockLot[]> {
    const constraints: QueryConstraint[] = [where('productId', '==', productId)];
    if (warehouseId) constraints.push(where('warehouseId', '==', warehouseId));
    // Ordered by `lotNumber`, never by `expiryDate`.
    //
    // `expiryDate` is OPTIONAL (types/firebase/stock_lots.ts, and the rules'
    // validStockLotSchema does not require it), and a Firestore `orderBy` also
    // filters for the field's existence: every lot created without an expiry was
    // silently EXCLUDED from this read. The visible symptom was a product stocked
    // only in non-expiring lots appearing to have no lots at all, which then
    // failed as "Lot not found" on goods-receipt allocation, as "Insufficient
    // pickable (FEFO) stock" on delivery and pick, and rendered an EMPTY FEFO
    // panel while the UI claimed lots were available.
    //
    // `lotNumber` is the lot's identity, required by the schema and always
    // present, and `(productId, warehouseId, lotNumber)` is a deployed composite —
    // so this keeps the read on an index that exists and loses nothing.
    //
    // The expiry order is then applied in memory, because an `orderBy` cannot
    // express "lots without expiry sort last", which is what this method has
    // always claimed to do.
    const lots = await this.query({
      constraints,
      orderByField: 'lotNumber',
      orderDirection: 'asc',
    });
    return sortLotsByExpiry(lots);
  }

  async getExpiringLots(daysAhead: number = 30): Promise<StockLot[]> {
    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + daysAhead);
    return this.query({
      constraints: [
        where('status', '==', 'active'),
        where('expiryDate', '<=', expiryDate),
        where('expiryDate', '!=', null),
      ],
      orderByField: 'expiryDate',
      orderDirection: 'asc',
    });
  }

  async getLotsByWarehouse(warehouseId: string): Promise<StockLot[]> {
    return this.query({
      constraints: [where('warehouseId', '==', warehouseId)],
      orderByField: 'lotNumber',
    });
  }

  /** Expiry timestamp millis, or null when the lot has no expiry date. */
  static lotExpiryTime(lot: Pick<StockLot, 'expiryDate'>): number | null {
    const e = lot.expiryDate as unknown;
    if (!e) return null;
    if (e instanceof Date) return e.getTime();
    if (typeof e === 'object') {
      const o = e as { toDate?: () => Date; toMillis?: () => number; seconds?: number };
      if (typeof o.toMillis === 'function') return o.toMillis();
      if (typeof o.toDate === 'function') return o.toDate().getTime();
      if (typeof o.seconds === 'number') return o.seconds * 1000;
    }
    return null;
  }

  static isLotExpired(lot: Pick<StockLot, 'expiryDate' | 'status'>, asOf: Date = new Date()): boolean {
    if (lot.status === 'expired') return true;
    const exp = this.lotExpiryTime(lot);
    return exp != null && exp <= asOf.getTime();
  }

  /**
   * Pickability: only `active` lots with non-failed quality and no past
   * expiry may be reserved/issued/transferred. Quarantined, recalled,
   * expired and failed lots are unpickable. An explicit `overrideReason`
   * bypasses the block (requires INVENTORY_WRITE at the service boundary)
   * and must be audit-trailed by the caller path.
   */
  static assertLotPickable(
    lot: Pick<StockLot, 'lotNumber' | 'status' | 'qualityStatus' | 'quarantinedQuantity' | 'expiryDate'>,
    opts: { overrideReason?: string } = {},
  ): { overridden: boolean } {
    const blocks: string[] = [];
    if (lot.status !== 'active') blocks.push(`status is '${lot.status}'`);
    if (lot.qualityStatus === 'failed') blocks.push('quality status is failed');
    if (InventoryTransactionService.num(lot.quarantinedQuantity) > 0) blocks.push('lot has quarantined quantity');
    if (this.isLotExpired(lot)) blocks.push('lot is expired');
    if (blocks.length === 0) return { overridden: false };
    if (!opts.overrideReason?.trim()) {
      throw new Error(`Lot ${lot.lotNumber} is not pickable (${blocks.join('; ')}). Provide an override reason to proceed.`);
    }
    return { overridden: true };
  }

  /**
   * FEFO allocation: earliest-expiry-first across pickable lots with
   * available quantity. Lots without expiry sort last. Throws when
   * pickable stock cannot cover the requested quantity.
   */
  async pickFefoLots(
    productId: string,
    warehouseId: string,
    quantity: number,
    _asOf: Date = new Date(),
  ): Promise<Array<{ lotId: string; lotNumber: string; take: number }>> {
    if (!(quantity > 0)) throw new Error('FEFO quantity must be positive');
    const lots = await this.getLotsByProduct(productId, warehouseId);
    const candidates = lots
      .filter((l) => {
        try {
          LotService.assertLotPickable(l);
          return true;
        } catch {
          return false;
        }
      })
      .filter((l) => (l.availableQuantity ?? 0) > 0)
      .sort((a, b) => {
        const ea = LotService.lotExpiryTime(a) ?? Number.POSITIVE_INFINITY;
        const eb = LotService.lotExpiryTime(b) ?? Number.POSITIVE_INFINITY;
        return ea - eb;
      });
    const picks: Array<{ lotId: string; lotNumber: string; take: number }> = [];
    let remaining = quantity;
    for (const lot of candidates) {
      if (remaining <= 0) break;
      const take = Math.min(lot.availableQuantity, remaining);
      picks.push({ lotId: lot.id, lotNumber: lot.lotNumber, take });
      remaining -= take;
    }
    if (remaining > 1e-9) {
      const covered = quantity - remaining;
      throw new Error(`Insufficient pickable (FEFO) stock for ${productId} in ${warehouseId}: need ${quantity}, pickable ${covered}`);
    }
    return picks;
  }

  async updateLotQuantity(
    lotId: string,
    quantityChange: number,
    userId: string,
    userEmail: string,
    opts: { overrideReason?: string } = {},
  ): Promise<void> {
    await this.assertCanWrite();
    const initial = await this.getById(lotId);
    if (!initial) throw new Error('Lot not found');
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
      initial.productId,
      initial.warehouseId,
    );

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId);
        const snap = await ctx.get(ref);
        const lot = snap.data() as StockLot | undefined;
        if (!lot) throw new Error('Lot not found');
        const newQuantity = lot.quantity + quantityChange;
        if (newQuantity < 0) throw new Error('Insufficient quantity');
        let overridden = false;
        if (quantityChange < 0) {
          overridden = LotService.assertLotPickable(lot, opts).overridden;
        }
        const availableQuantity = newQuantity - InventoryTransactionService.num(lot.reservedQuantity) - InventoryTransactionService.num(lot.quarantinedQuantity);
        await InventoryTransactionService.ensureAndUpdateStock(
          ctx,
          stockLevelId,
          lot.productId,
          lot.warehouseId,
          quantityChange,
          lot.productName,
          lot.productCode,
        );
        ctx.update(ref, { quantity: newQuantity, availableQuantity, updatedBy: userId });
        InventoryTransactionService.createMovement(ctx, {
          productId: lot.productId,
          warehouseId: lot.warehouseId,
          movementType: quantityChange >= 0 ? 'in' : 'out',
          quantity: quantityChange,
          referenceType: 'lot_adjustment',
          referenceId: lotId,
          notes: `تسوية كمية التشغيلة ${lot.lotNumber}`,
        });
        if (overridden) {
          ctx.addAuditEntry('LOT_ISSUE_OVERRIDE', COLLECTIONS.STOCK_LOTS, lotId, {
            lotNumber: lot.lotNumber,
            quantityChange,
            overrideReason: opts.overrideReason?.trim() ?? '',
            userId,
            userEmail,
          });
        }
        return newQuantity;
      },
      audit: {
        action: 'LOT_QUANTITY_UPDATED',
        resource: COLLECTIONS.STOCK_LOTS,
        resourceId: lotId,
        metadata: { quantityChange },
        userId,
        userEmail,
      },
    });
  }

  async reserveLotQuantity(
    lotId: string,
    quantity: number,
    userId: string,
    userEmail: string,
    opts: { overrideReason?: string } = {},
  ): Promise<void> {
    await this.assertCanWrite();
    if (!(quantity > 0)) throw new Error('Reserved quantity must be positive');
    const initial = await this.getById(lotId);
    if (!initial) throw new Error('Lot not found');
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
      initial.productId,
      initial.warehouseId,
    );

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId);
        const snap = await ctx.get(ref);
        const lot = snap.data() as StockLot | undefined;
        if (!lot) throw new Error('Lot not found');
        const { overridden } = LotService.assertLotPickable(lot, opts);
        const available = InventoryTransactionService.num(lot.availableQuantity) - quantity;
        if (available < 0) throw new Error('Insufficient available quantity');
        await InventoryTransactionService.reserveStock(
          ctx,
          stockLevelId,
          lot.productId,
          quantity,
          lot.productName,
        );
        ctx.update(ref, {
          reservedQuantity: InventoryTransactionService.num(lot.reservedQuantity) + quantity,
          availableQuantity: available,
          updatedBy: userId,
        });
        if (overridden) {
          ctx.addAuditEntry('LOT_RESERVE_OVERRIDE', COLLECTIONS.STOCK_LOTS, lotId, {
            lotNumber: lot.lotNumber,
            quantity,
            overrideReason: opts.overrideReason?.trim() ?? '',
            userId,
            userEmail,
          });
        }
      },
      audit: {
        action: 'LOT_RESERVED',
        resource: COLLECTIONS.STOCK_LOTS,
        resourceId: lotId,
        metadata: { quantity },
        userId,
        userEmail,
      },
    });
  }

  async releaseLotQuantity(
    lotId: string,
    quantity: number,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await this.assertCanWrite();
    if (!(quantity > 0)) throw new Error('Release quantity must be positive');
    const initial = await this.getById(lotId);
    if (!initial) throw new Error('Lot not found');
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
      initial.productId,
      initial.warehouseId,
    );

    await runBusinessTransaction({
      operation: async (ctx) => {
        const lotRef = ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId);
        const lotSnap = await ctx.get(lotRef);
        const lot = lotSnap.data() as StockLot | undefined;
        if (!lot) throw new Error('Lot not found');
        const stockRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
        const stockSnap = await ctx.get(stockRef);
        const stock = stockSnap.data() as { reservedQuantity?: number; quantity?: number; quarantinedQuantity?: number; blockedQuantity?: number } | undefined;
        if (!stock) throw new Error('Stock level not found for lot release');
        const newReserved = InventoryTransactionService.num(lot.reservedQuantity) - quantity;
        const stockReserved = InventoryTransactionService.num(stock.reservedQuantity);
        if (newReserved < 0) throw new Error('Cannot release more than reserved');
        if (stockReserved < quantity) throw new Error('Aggregate stock has insufficient reserved quantity for lot release');
        const reservedQuantity = stockReserved - quantity;
        const held = InventoryTransactionService.num(stock.quarantinedQuantity) + InventoryTransactionService.num(stock.blockedQuantity);
        ctx.update(lotRef, {
          reservedQuantity: newReserved,
          availableQuantity: lot.quantity - newReserved - InventoryTransactionService.num(lot.quarantinedQuantity),
          updatedBy: userId,
        });
        ctx.update(stockRef, {
          reservedQuantity,
          availableQuantity: InventoryTransactionService.num(stock.quantity) - reservedQuantity - held,
        });
      },
      audit: {
        action: 'LOT_RELEASED',
        resource: COLLECTIONS.STOCK_LOTS,
        resourceId: lotId,
        metadata: { quantity },
        userId,
        userEmail,
      },
    });
  }

  /**
   * I2 — the quantity half of a lot status change.
   *
   * A lot's `status`/`qualityStatus` was previously written on its own, so
   * quarantining or expiring a lot left `stock_levels.availableQuantity`
   * untouched and the goods stayed fully issuable through the ten stock-level
   * consumers that read the LEVEL (not the lot). The qualitative verdict and the
   * quantitative hold now move together, in one transaction, so
   *
   *     available = quantity - reserved - quarantined
   *
   * holds on the lot AND on its stock level.
   *
   * `hold = true`  moves the whole unheld remainder into `quarantinedQuantity`.
   * `hold = false` releases back to `quantity - reservedQuantity`.
   *
   * The stock level takes only the DELTA, so a lot that already carries an
   * incoming-inspection hold (written by `postGoodsReceipt`) is not counted
   * twice — that is the "do not double-count an existing hold" rule.
   */
private async applyLotHold(
    lotId: string,
    hold: boolean,
    lotPatch: Partial<StockLot>,
  ): Promise<void> {
    await this.assertCanWrite();
    // The stock level id must be resolved OUTSIDE the transaction (the client
    // SDK has no transactional query) and through `resolveStockLevelId`, which
    // honours a legacy level stored under a non-deterministic id. Addressing it
    // by the deterministic id alone silently skipped the level update for such
    // documents, leaving the goods available while the lot was held.
    const initial = await this.getById(lotId);
    if (!initial) throw new Error('Lot not found');
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
      initial.productId,
      initial.warehouseId,
    );
    await runBusinessTransaction({
      operation: async (ctx) => {
        const lotRef = ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId);
        const lotSnap = await ctx.get(lotRef);
        const lot = lotSnap.data() as StockLot | undefined;
        if (!lot) throw new Error('Lot not found');

        const quantity = InventoryTransactionService.num(lot.quantity);
        const reserved = InventoryTransactionService.num(lot.reservedQuantity);
        const alreadyHeld = InventoryTransactionService.num(lot.quarantinedQuantity);
        // Holding puts the whole unheld remainder under hold; releasing removes
        // the hold entirely. Expressed as an absolute target rather than as
        // `quantity - reserved` for both cases, because that value is identical
        // whether a lot is held or not and would make a release compute a zero
        // delta and silently do nothing.
        const newHeld = hold ? Math.max(0, quantity - reserved) : 0;
        const delta = round6(newHeld - alreadyHeld);

        const levelRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
        const levelSnap = await ctx.get(levelRef);
        const level = levelSnap.data() as Record<string, unknown> | undefined;

        if (delta !== 0 && !level) {
          // An orphaned lot with no aggregate stock level: there is nothing to
          // mirror the hold onto. Refusing here would leave failed goods fully
          // issuable (the caller treats the throw as "quarantine skipped"), so
          // the lot verdict is still applied and the discrepancy is recorded
          // for reconciliation instead.
          ctx.addAuditEntry('LOT_HOLD_WITHOUT_STOCK_LEVEL', COLLECTIONS.STOCK_LOTS, lotId, {
            lotNumber: lot.lotNumber,
            productId: lot.productId,
            warehouseId: lot.warehouseId,
            hold,
            delta,
          });
        }

        if (delta !== 0 && level) {
          const levelQuantity = InventoryTransactionService.num(level.quantity);
          const levelReserved = InventoryTransactionService.num(level.reservedQuantity);
          const levelBlocked = InventoryTransactionService.num(level.blockedQuantity);
          const levelHeldBefore = InventoryTransactionService.num(level.quarantinedQuantity);
          const levelHeld = round6(levelHeldBefore + delta);
          const unheldNow = round6(InventoryTransactionService.availableOf({
            quantity: levelQuantity,
            reservedQuantity: levelReserved,
            quarantinedQuantity: levelHeldBefore,
            blockedQuantity: levelBlocked,
          }));
          if (delta > 0 && levelHeld > levelQuantity - levelReserved + 1e-9) {
            throw new Error(
              `Cannot hold ${delta} units of ${lot.productName ?? lot.productId}: the stock level only has ${unheldNow} unheld`,
            );
          }
          if (delta < 0 && levelHeld < 0) {
            throw new Error(
              `Cannot release ${Math.abs(delta)} units of ${lot.productName ?? lot.productId}: the stock level holds only ${levelHeldBefore}`,
            );
          }
          // `quantity` is deliberately NOT touched — the goods are still on hand,
          // they are simply no longer available.
          ctx.update(levelRef, {
            quarantinedQuantity: levelHeld,
            availableQuantity: round6(InventoryTransactionService.availableOf({
              quantity: levelQuantity,
              reservedQuantity: levelReserved,
              quarantinedQuantity: levelHeld,
              blockedQuantity: levelBlocked,
            })),
            ...(hold ? { holdReason: `Lot ${lot.lotNumber}` } : {}),
            updatedAt: serverTimestamp(),
          });
        }

        ctx.update(lotRef, {
          ...lotPatch,
          quarantinedQuantity: newHeld,
          availableQuantity: round6(Math.max(0, InventoryTransactionService.availableOf({
            quantity,
            reservedQuantity: reserved,
            quarantinedQuantity: newHeld,
          }))),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: hold ? 'LOT_QUARANTINED' : 'LOT_RELEASED',
        resource: COLLECTIONS.STOCK_LOTS,
        resourceId: lotId,
        metadata: { hold, status: lotPatch.status },
      },
    });
  }

async quarantineLot(
    lotId: string,
    reason: string,
    userId: string,
    userEmail: string,
    qualityStatus: StockLot['qualityStatus'] = 'failed',
  ): Promise<void> {
    void userId;
    void userEmail;
    // I2: the verdict AND the quantity hold move together, so the goods stop
    // being issuable through the stock-level consumers that never read the lot.
    await this.applyLotHold(lotId, true, {
      status: 'quarantine',
      qualityStatus,
      qualityNotes: reason,
    });
  }

  /**
   * Release a quarantine hold and return the units to availability. Only an
   * explicit QA action calls this — nothing releases automatically, so a
   * quarantined lot cannot quietly re-enter stock.
   */
  async releaseLotHold(
    lotId: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    void userId;
    void userEmail;
    await this.applyLotHold(lotId, false, { status: 'active' });
  }

  /** I2 — a recall is a hold for the same reason a quarantine is. */
  async recallLot(
    lotId: string,
    reason: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    void userId;
    void userEmail;
    await this.applyLotHold(lotId, true, { status: 'recalled', qualityNotes: reason });
  }

  async markAsExpired(
    lotId: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    void userId;
    void userEmail;
    // I2: expiry removes availability too. An expired lot is still on hand.
    await this.applyLotHold(lotId, true, { status: 'expired' });
  }
}

export const lotService = new LotService();
