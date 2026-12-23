import { where, documentId, doc, serverTimestamp, Timestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { settingsService } from './SettingsService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { notifyUsers } from './NotificationFanout';
import { assertNotInFuture, assertOnOrAfter, tryToMillis, type DateLike } from './dateCompatibility';
import { assertParentExists } from './parentDocument';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { Product } from '../types/firebase/products';
import type { StockBinBalance, StockBinBalanceListParams } from '../types/firebase/stock_bin_balances';
import type { Stocktake, StocktakeCreate, StocktakeCount } from '../types/firebase/stocktakes';
import type { WarehouseBin } from '../types/firebase/warehouse_bins';
import type { StockMovement, StockMovementCreate } from '../types/firebase/stock_movements';
import type { Warehouse } from '../types/firebase/warehouses';
import type { StockTransfer, StockTransferCreate } from '../types/firebase/stock_transfers';
import type { StockLot, StockLotCreate } from '../types/firebase/stock_lots';
import type { SerialNumber, SerialNumberCreate } from '../types/firebase/serial_numbers';
import type { GoodsReceipt } from '../types/firebase/goods_receipts';
import type { InventoryMovementType, TransferStatus } from '../types/firebase/common';
import { lotService, LotService } from './LotService';
import { serialNumberService } from './SerialNumberService';
import type { PreparedInventoryAdjustment } from './inventoryAdjustmentPosting';

/**
 * The accounting-posting half of an inventory adjustment is loaded ON DEMAND.
 *
 * It pulls in the journal, balance and fiscal-period engines, which an
 * inventory-only operation (a movement, a transfer, a zero-valued count) never
 * touches. Keeping it out of this module's static graph means stock screens do
 * not pay for the accounting engine, and inventory-only deployments never load
 * it at all.
 */
type InventoryAdjustmentPosting = typeof import('./inventoryAdjustmentPosting');
const loadInventoryAdjustmentPosting = (): Promise<InventoryAdjustmentPosting> =>
  import('./inventoryAdjustmentPosting');
import { canonicalValue } from '../lib/canonicalValue';

const domainOwnedManualMovementTypes = new Set<InventoryMovementType>(['adjustment', 'transfer_in', 'transfer_out']);

function validateTransferData(data: StockTransferCreate): void {
  if (typeof data.sourceWarehouseId !== 'string' || !data.sourceWarehouseId.trim()) {
    throw new Error('Source warehouse is required');
  }
  if (typeof data.destinationWarehouseId !== 'string' || !data.destinationWarehouseId.trim()) {
    throw new Error('Destination warehouse is required');
  }
  if (data.sourceWarehouseId.trim() === data.destinationWarehouseId.trim()) {
    throw new Error('Source and destination warehouses must be different');
  }
  if (!Array.isArray(data.items) || data.items.length === 0) {
    throw new Error('Transfer must contain at least one item');
  }
  for (const item of data.items) {
    if (typeof item?.productId !== 'string' || !item.productId.trim()) {
      throw new Error('Transfer item product is required');
    }
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      throw new Error('Transfer item quantity must be a positive finite number');
    }
  }
}

export interface InventorySummary {
  totalProducts: number;
  totalItems: number;
  lowStockCount: number;
  /**
   * `null` means the count query FAILED (permission denied, offline, missing
   * index), which is not the same as zero. `0` is a real, healthy reading.
   *
   * The distinction matters because a negative stock level is a serious data
   * fault: it is what a stock balance is supposed to make impossible, and it
   * blocks posting. Silently coercing a failed read to 0 turned "I could not
   * check" into "there are none", which is the worst possible answer to give an
   * inventory manager.
   */
  negativeStockCount: number | null;
  cycleDueCount: number;
  cycleOverdueCount: number;
  /** True when the ABC-class fetch failed, so the cycle counts are unknown. */
  cycleCountsAvailable: boolean;
  /**
   * How many stock-level documents the cross-field scan actually read.
   *
   * `totalProducts`, `totalItems` and `lowStockCount` are computed from these
   * documents because Firestore cannot express a cross-field comparison or a
   * distinct count. The scan is paged and capped (see `readStockLevels`), so
   * these three numbers describe `levelsScanned` rows — not necessarily every
   * level in the company.
   */
  levelsScanned: number;
  /**
   * True when the scan hit its cap and stopped early.
   *
   * A consumer MUST NOT present the three counts above as whole-company figures
   * when this is true. This flag exists so "based on the first 2000 levels" can
   * be said out loud instead of being indistinguishable from the truth — the
   * same reasoning as `negativeStockCount: null` versus `0`.
   */
  levelsTruncated: boolean;
}

/** The result of a bounded, paging scan of `stock_levels`. */
export interface StockLevelsScan {
  levels: StockLevel[];
  scanned: number;
  truncated: boolean;
}

/**
 * Page size for the stock-level scan. Big enough that a normal company is one
 * round trip, small enough that a pathological one cannot pull the world.
 */
const STOCK_SCAN_PAGE = 500;

/**
 * Safety stop for the stock-level scan, NOT a design ceiling.
 *
 * Reached only by a company with more productأ—warehouse combinations than the
 * scan is allowed to read in one request. At that point the correct fix is the
 * denormalised `belowMinimum` flag (making low-stock a server query) plus a
 * maintained totals aggregate — both of which delete this scan — not a bigger
 * number here.
 */
export const STOCK_SCAN_MAX = 2000;

export interface MovementFilters {
  productId?: string;
  warehouseId?: string;
  movementType?: InventoryMovementType;
  referenceId?: string;
  referenceType?: string;
  fromDate?: Date;
  toDate?: Date;
  search?: string;
  pageSize?: number;
  cursor?: unknown;
}

export interface CycleCountDue {
  productId: string;
  productName?: string;
  productCode?: string;
  warehouseId: string;
  abcClass: 'A' | 'B' | 'C';
  frequencyDays: number;
  lastCountedAt: Date | null;
  daysSinceCount: number | null;
  dueInDays: number;
  overdue: boolean;
}

type LotState = Pick<StockLot, 'quantity' | 'reservedQuantity' | 'quarantinedQuantity' | 'availableQuantity' | 'lotNumber' | 'status' | 'qualityStatus' | 'expiryDate'>;

function nextLotState(
  lot: LotState,
  movementType: InventoryMovementType,
  quantity: number,
  opts: { overrideReason?: string },
): { quantity: number; availableQuantity: number; overridden: boolean } {
  const currentQuantity = InventoryTransactionService.num(lot.quantity);
  const reservedQuantity = InventoryTransactionService.num(lot.reservedQuantity);
  const quarantinedQuantity = InventoryTransactionService.num(lot.quarantinedQuantity);
  const currentAvailable = typeof lot.availableQuantity === 'number'
    ? lot.availableQuantity
    : currentQuantity - reservedQuantity - quarantinedQuantity;
  let overridden = false;
  let nextQuantity: number;
  if (movementType === 'in' || movementType === 'transfer_in') {
    nextQuantity = currentQuantity + quantity;
  } else if (movementType === 'out' || movementType === 'transfer_out') {
    overridden = LotService.assertLotPickable(lot, opts).overridden;
    if (currentAvailable < quantity) {
      throw new Error(`Insufficient available quantity in lot ${lot.lotNumber}. Available: ${currentAvailable}, Requested: ${quantity}`);
    }
    nextQuantity = currentQuantity - quantity;
  } else {
    nextQuantity = currentQuantity + quantity;
  }
  if (nextQuantity < 0) throw new Error(`Insufficient quantity in lot ${lot.lotNumber}`);
  return {
    quantity: nextQuantity,
    availableQuantity: InventoryTransactionService.availableOf({ quantity: nextQuantity, reservedQuantity, quarantinedQuantity }),
    overridden,
  };
}

export class InventoryService {
  readonly stockLevels: BaseService<StockLevel>;
  readonly stockMovements: BaseService<StockMovement>;
  readonly stockTransfers: BaseService<StockTransfer>;
  readonly binBalances: BaseService<StockBinBalance>;
  readonly stocktakes: BaseService<Stocktake>;

  constructor() {
    this.stockLevels = new BaseService<StockLevel>(COLLECTIONS.STOCK_LEVELS);
    this.stockMovements = new BaseService<StockMovement>(COLLECTIONS.STOCK_MOVEMENTS);
    this.stockTransfers = new BaseService<StockTransfer>(COLLECTIONS.STOCK_TRANSFERS);
    this.binBalances = new BaseService<StockBinBalance>(COLLECTIONS.STOCK_BIN_BALANCES);
    this.stocktakes = new BaseService<Stocktake>(COLLECTIONS.STOCKTAKES);
  }

  /** Deterministic balance id so bin writes are ctx.get-able (no queries in txn). */
  static binBalanceId(productId: string, binId: string): string {
    return `${productId}_${binId}`;
  }

  /**
   * Deterministic lot id for a NEW lot: (product, warehouse, lotNumber), each
   * part length-prefixed so the encoding cannot collide. See `receiveLot` for
   * why a lot's id must not be auto-generated (Firestore has no unique
   * constraints, so concurrent first receipts would duplicate one batch).
   */
  static deterministicLotId(productId: string, warehouseId: string, lotNumber: string): string {
    return `lot_${[productId, warehouseId, lotNumber].map((part) => `${part.length}:${part}`).join('_')}`;
  }

  async updateStockQuantity(productId: string, warehouseId: string, delta: number, productName?: string, productCode?: string): Promise<StockLevel> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, warehouseId);

    return runBusinessTransaction({
      operation: async (ctx) => {
        const { quantity, availableQuantity } = await InventoryTransactionService.ensureAndUpdateStock(
          ctx, stockLevelId, productId, warehouseId, delta, productName, productCode,
        );
        return {
          id: stockLevelId,
          productId,
          warehouseId,
          productName: productName ?? '',
          productCode: productCode ?? '',
          quantity,
          availableQuantity,
          reservedQuantity: 0,
          quarantinedQuantity: 0,
          blockedQuantity: 0,
          minimumStockLevel: 0,
        } as StockLevel;
      },
      // A quantity delta is a stock-affecting write: without this entry the
      // balance moved with no trace of who moved it or by how much, while every
      // sibling inventory operation was audited.
      audit: {
        action: 'STOCK_UPDATED',
        resource: COLLECTIONS.STOCK_LEVELS,
        resourceId: stockLevelId,
        metadata: { productId, warehouseId, delta, productName: productName ?? null, productCode: productCode ?? null },
      },
    });
  }

  async getStockLevelsByProduct(productId: string): Promise<StockLevel[]> {
    return this.stockLevels.query({
      constraints: [where('productId', '==', productId)],
    });
  }

  async getStockLevelsByWarehouse(warehouseId: string): Promise<StockLevel[]> {
    return this.stockLevels.query({
      constraints: [where('warehouseId', '==', warehouseId)],
    });
  }

  /**
   * The ONE audited way to scan stock levels in bulk.
   *
   * Why it exists: three of the inventory's own questions cannot be expressed as
   * a Firestore query at all —
   *   - `quantity <= minimumStockLevel` is a comparison across two fields;
   *   - "distinct productId" has no server-side equivalent;
   *   - `sum(quantity)` across levels has no client-SDK aggregation.
   * So the level documents are genuinely needed, and the old code reached for
   * `getAll()` — an unbounded read whose result silently became the dashboard's
   * numbers. That is the worst of both worlds: an unbounded read on a hot page,
   * and a KPI that cannot be distinguished from a complete one.
   *
   * What this does instead: pages the collection with a real `limit`, stops at
   * `max`, and REPORTS whether it stopped early. Every caller must pass that
   * flag on to whatever displays the number, so a capped scan reads as "based on
   * the first N" instead of as a fact about the whole warehouse.
   *
   * `STOCK_SCAN_MAX` is a safety stop, not a design ceiling. The real fix for a
   * company big enough to reach it is a denormalised `belowMinimum` flag (making
   * low-stock a server query) plus a maintained `inventory_totals` aggregate
   * document updated in the same transaction as the stock movement — both of
   * which remove the scan entirely. Until then the number is bounded AND honest.
   */
  async readStockLevels(options: { max?: number } = {}): Promise<StockLevelsScan> {
    const max = options.max ?? STOCK_SCAN_MAX;
    const levels: StockLevel[] = [];
    let cursor: unknown;
    let hasMore = true;
    while (hasMore && levels.length < max) {
      const page: PaginatedResult<StockLevel> = await this.stockLevels.queryPaginated({
        limitCount: Math.min(STOCK_SCAN_PAGE, max - levels.length),
        cursor,
      });
      levels.push(...page.data);
      hasMore = page.hasMore;
      if (!page.hasMore) break;
      cursor = page.lastCursor;
      if (!cursor) break; // defensive: no cursor means we cannot advance safely
    }
    return { levels, scanned: levels.length, truncated: hasMore && levels.length >= max };
  }

  async getLowStock(): Promise<StockLevel[]> {
    // `quantity <= minimumStockLevel` is cross-field, so the predicate runs here.
    const { levels } = await this.readStockLevels();
    return levels.filter((s) => s.quantity <= s.minimumStockLevel);
  }

  async getNegativeStock(): Promise<StockLevel[]> {
    return this.stockLevels.query({
      constraints: [where('quantity', '<', 0)],
    });
  }

  async getStockSummary(): Promise<InventorySummary> {
    // Firestore has no distinct-count and no cross-field comparison, so
    // `totalProducts` (distinct productId) and `lowStockCount`
    // (quantity <= minimumStockLevel) are not expressible as aggregations and
    // still need the levels themselves. Everything else is a count/aggregate
    // query, the levels are read exactly ONCE (they used to be downloaded
    // twice: once here, once inside getDueCycleCounts), and the ABC class map
    // is a single bounded product fetch instead of one getById per product.
    //
    // The levels come from `readStockLevels`, which pages with a limit and
    // reports truncation, so a capped scan cannot masquerade as a whole-warehouse
    // reading (see `levelsTruncated` on InventorySummary).
    const [scan, negativeStockCount, settings] = await Promise.all([
      this.readStockLevels(),
      // A failure here is recorded as `null` (unknown), NOT coerced to 0. A 0
      // here would be read as "no stock level has a negative quantity", i.e. a
      // clean bill of health on the single most important data-integrity check
      // in the inventory module.
      this.stockLevels.count([where('quantity', '<', 0)]).catch(() => null),
      settingsService.getGeneralSettings().catch(() => null),
    ]);
    const levels = scan.levels;

    const uniqueProducts = new Set<string>();
    let totalItems = 0;
    let lowStockCount = 0;
    for (const level of levels) {
      uniqueProducts.add(level.productId);
      totalItems += level.quantity;
      if (level.quantity <= level.minimumStockLevel) lowStockCount += 1;
    }

    // Distinguishes "the cycle counts are genuinely zero" from "the ABC-class
    // fetch failed", so the dashboard can show an em dash instead of a
    // reassuring 0 it cannot stand behind.
    const dueCounts = await InventoryService.loadAbcClassByProduct([...uniqueProducts])
      .then((classByProduct) => ({ rows: this.computeDueCycleCounts(levels, settings, new Date(), classByProduct), available: true }))
      .catch(() => ({ rows: [] as CycleCountDue[], available: false }));
    return {
      totalProducts: uniqueProducts.size,
      totalItems,
      lowStockCount,
      levelsScanned: scan.scanned,
      levelsTruncated: scan.truncated,
      negativeStockCount,
      cycleDueCount: dueCounts.rows.length,
      cycleOverdueCount: dueCounts.rows.filter((d) => d.overdue).length,
      cycleCountsAvailable: dueCounts.available,
    };
  }

  async setMinimumStockLevel(id: string, minimum: number): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    if (!Number.isFinite(minimum) || minimum < 0) {
      throw new Error('Minimum stock level must be a non-negative number');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, id);
        const snap = await ctx.get(ref);
        if (!snap.data()) throw new Error('Stock level not found');
        ctx.update(ref, { minimumStockLevel: minimum });
      },
      audit: {
        action: 'STOCK_MINIMUM_UPDATED',
        resource: COLLECTIONS.STOCK_LEVELS,
        resourceId: id,
        metadata: { minimum },
      },
    });
  }

  async listStockLevels(options?: {
    search?: string;
    cursor?: unknown;
    pageSize?: number;
    warehouseId?: string;
    lowStockOnly?: boolean;
  }): Promise<PaginatedResult<StockLevel>> {
    // Firestore cannot express `quantity <= minimumStockLevel` as a query
    // (inequality across two fields), so the low-stock view filters here.
    //
    // `hasMore: scan.truncated` is the honesty channel: the page already treats
    // `hasMore` as "there is more than you are seeing", so a capped scan tells
    // the user the list is partial instead of passing for the whole warehouse.
    if (options?.lowStockOnly) {
      const search = options.search?.trim().toLowerCase();
      const scan = await this.readStockLevels();
      let result = scan.levels.filter((s) => s.quantity <= s.minimumStockLevel);
      if (options.warehouseId) {
        result = result.filter((s) => s.warehouseId === options.warehouseId);
      }
      if (search) {
        result = result.filter(
          (s) =>
            (s.productName ?? '').toLowerCase().includes(search) ||
            (s.productCode ?? '').toLowerCase().includes(search) ||
            s.productId.toLowerCase().includes(search),
        );
      }
      return { data: result, hasMore: scan.truncated };
    }

    const constraints: QueryConstraint[] = [];
    if (options?.warehouseId) {
      constraints.push(where('warehouseId', '==', options.warehouseId));
    }
    if (options?.search) {
      constraints.push(
        where('productName', '>=', options.search),
        where('productName', '<=', options.search + '\uf8ff'),
      );
    }
    return this.stockLevels.queryPaginated({
      constraints,
      orderByField: 'productName',
      limitCount: options?.pageSize ?? 20,
      cursor: options?.cursor,
    });
  }

  async createMovement(data: StockMovementCreate): Promise<StockMovement> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    InventoryTransactionService.validateMovementData(data);
    if (domainOwnedManualMovementTypes.has(data.movementType)) {
      throw new Error(`Movement type ${data.movementType} must be created through its inventory workflow`);
    }

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(data.productId, data.warehouseId);

    return runBusinessTransaction({
      operation: async (ctx) => {
        // A manual movement must affect stock, otherwise the ledger records
        // activity the stock levels never reflect.
        //
        // The stock delta is DERIVED FROM THE MOVEMENT TYPE, never from the sign
        // the caller happened to send. Previously the raw `data.quantity` was
        // passed straight through, so a caller that sent the natural positive
        // quantity with movementType 'out' silently INFLATED stock, and because
        // `delta < 0` was never true the insufficient-stock and
        // negative-quantity guards in ensureAndUpdateStock were unreachable from
        // this path. The UI happens to pre-sign ('out' -> negative) and the lot
        // path already normalises, so deriving it here is a no-op for correct
        // callers and closes the hole for every other caller.
        //
        // Uses the same helper as the ledger writer so the stock change and its
        // `stock_movements` row are guaranteed to carry the same sign.
        const signedDelta = InventoryTransactionService.signedMovementQuantity(
          data.movementType,
          data.quantity,
        );
        await InventoryTransactionService.ensureAndUpdateStock(
          ctx, stockLevelId, data.productId, data.warehouseId,
          signedDelta,
        );

        const ref = doc(ctx.collectionRef(COLLECTIONS.STOCK_MOVEMENTS));
        const docData = {
          ...data,
          // Persist the SAME sign that was applied to the stock level. Storing
          // the caller's raw sign let the movement ledger disagree with the
          // balance it produced: an 'out' movement sent as `quantity: 5` moved
          // stock by -5 but was recorded as +5. The ledger row and the stock
          // level must never contradict each other.
          quantity: signedDelta,
          notes: data.notes ?? '',
          createdBy: ctx.userId,
          createdAt: serverTimestamp(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as StockMovement;
      },
      audit: {
        action: 'CREATE_MOVEMENT',
        resource: COLLECTIONS.STOCK_MOVEMENTS,
        resourceId: (r) => r.id,
        metadata: { data },
      },
    });
  }

  async listMovements(filters: MovementFilters = {}): Promise<PaginatedResult<StockMovement>> {
    const constraints: QueryConstraint[] = [];
    if (filters.productId) {
      constraints.push(where('productId', '==', filters.productId));
    }
    if (filters.warehouseId) {
      constraints.push(where('warehouseId', '==', filters.warehouseId));
    }
    if (filters.movementType) {
      constraints.push(where('movementType', '==', filters.movementType));
    }
    if (filters.referenceId) {
      constraints.push(where('referenceId', '==', filters.referenceId));
    }
    if (filters.referenceType) {
      constraints.push(where('referenceType', '==', filters.referenceType));
    }

    if (filters.search?.trim()) {
      // WI-4 (Spark): prefix search on referenceId — no full-collection read.
      // Other text matches (notes/product) are intentionally out of scope:
      // substring search cannot be served by an index.
      const term = filters.search.trim();
      const searchConstraints: QueryConstraint[] = [
        where('referenceId', '>=', term),
        where('referenceId', '<=', term + '\uf8ff'),
      ];
      if (filters.movementType) {
        searchConstraints.push(where('movementType', '==', filters.movementType));
      }
      return this.stockMovements.queryPaginated({
        constraints: searchConstraints,
        orderByField: 'referenceId',
        orderDirection: 'asc',
        limitCount: filters.pageSize ?? 20,
        cursor: filters.cursor,
      });
    }

    return this.stockMovements.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: filters.pageSize ?? 20,
      cursor: filters.cursor,
    });
  }

  async createTransfer(data: StockTransferCreate): Promise<StockTransfer> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_TRANSFER);
    validateTransferData(data);

    // Issued OUTSIDE the batch — same pattern as GR `grNumber` / PO `poNumber`:
    // the counter runs in its own transaction (gaps on retry are acceptable,
    // uniqueness is guaranteed). `ST` is taken by stocktakes, so transfers use `TRF`.
    const transferNumber = await documentNumberService.next('TRF');

    // BatchContext is write-only, so parent validation reads happen here.
    const warehouses = new BaseService<Warehouse>(COLLECTIONS.WAREHOUSES);
    const [srcWh, dstWh] = await Promise.all([
      warehouses.getById(data.sourceWarehouseId),
      warehouses.getById(data.destinationWarehouseId),
    ]);
    if (!srcWh || srcWh.isActive === false) throw new Error(`Invalid Source warehouse reference: ${data.sourceWarehouseId}`);
    if (!dstWh || dstWh.isActive === false) throw new Error(`Invalid Destination warehouse reference: ${data.destinationWarehouseId}`);

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.STOCK_TRANSFERS));
        const docData = {
          sourceWarehouseId: data.sourceWarehouseId,
          destinationWarehouseId: data.destinationWarehouseId,
          items: data.items,
          status: 'draft' as const,
          notes: data.notes,
          transferNumber,
          createdBy: ctx.userId,
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as StockTransfer;
      },
      audit: {
        action: 'TRANSFER_CREATED',
        resource: COLLECTIONS.STOCK_TRANSFERS,
        resourceId: (r) => r.id,
        metadata: { transferNumber, data },
      },
    });
  }

  async approveTransfer(id: string): Promise<void> {
    const transfer = await this.stockTransfers.getById(id);
    if (!transfer) throw new Error('Transfer not found');

    const authCtx = await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    if (transfer.createdBy === authCtx.userId) {
      throw new Error('Cannot approve your own transfer');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCK_TRANSFERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Transfer not found');
        if (data.status !== 'draft') throw new Error('Only draft transfers can be approved');

        ctx.update(ref, {
          status: 'approved',
          approvedBy: ctx.userId,
          approvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'TRANSFER_APPROVED',
        resource: COLLECTIONS.STOCK_TRANSFERS,
        resourceId: id,
      },
    });
  }

  async completeTransfer(id: string): Promise<void> {
    const transfer = await this.stockTransfers.getById(id);
    if (!transfer) throw new Error('Transfer not found');
    if (transfer.status !== 'approved') throw new Error('Only approved transfers can be completed');

    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const aggregatedItems = InventoryTransactionService.aggregateByProduct(
      transfer.items,
      (item) => item.quantity,
      (item, quantity) => ({ ...item, quantity }),
    );
    const preFetched = await Promise.all(
      aggregatedItems.map(async (item) => {
        const src = await InventoryTransactionService.resolveStockLevelId(item.productId, transfer.sourceWarehouseId);
        const dst = await InventoryTransactionService.resolveStockLevelId(item.productId, transfer.destinationWarehouseId);
        return { ...item, srcLevelId: src.id, dstLevelId: dst.id };
      }),
    );

    await runBusinessTransaction({
      operation: async (ctx) => {
        const transferRef = ctx.docRef(COLLECTIONS.STOCK_TRANSFERS, id);
        const transferSnap = await ctx.get(transferRef);
        const currentTransfer = transferSnap.data() as StockTransfer | undefined;
        if (!currentTransfer) throw new Error('Transfer not found');
        if (currentTransfer.status !== 'approved') throw new Error('Only approved transfers can be completed');
        validateTransferData(currentTransfer);
        if (
          currentTransfer.sourceWarehouseId !== transfer.sourceWarehouseId
          || currentTransfer.destinationWarehouseId !== transfer.destinationWarehouseId
          || canonicalValue(currentTransfer.items) !== canonicalValue(transfer.items)
        ) {
          throw new Error('Transfer changed after validation; refresh and retry');
        }

        // READ phase — every transactional read happens before the first
        // write (the real client SDK rejects read-after-write inside a
        // transaction). ensureAndUpdateStock reads the dst level internally,
        // so dst snapshots are pre-read here instead of letting it read
        // after the src update below.
        // NOTE: settingsService read here is non-transactional config (same as
        // before); the destination-warehouse override resolves the same way.
        const allowNegativeStock = await InventoryTransactionService.resolveNegativeStockAllowed(transfer.destinationWarehouseId);
        const reads = await Promise.all(
          preFetched.map(async (item) => {
            const srcSnap = await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.srcLevelId));
            // Same-warehouse transfer resolves both ends to one level; read it once.
            const dstSnap =
              item.dstLevelId === item.srcLevelId
                ? null
                : await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.dstLevelId));
            return { item, srcData: srcSnap.data(), dstData: dstSnap?.data() };
          })
        );

        // WRITE phase — no ctx.get beyond this point.
        for (const { item, srcData, dstData } of reads) {
          if (!srcData) throw new Error(`Source stock level not found for product ${item.productId}`);

          const srcQuantity = srcData.quantity as number;
          const srcReserved = InventoryTransactionService.num(srcData.reservedQuantity);
          const srcHeld = InventoryTransactionService.num(srcData.quarantinedQuantity) + InventoryTransactionService.num(srcData.blockedQuantity);
          const srcAvailable = typeof srcData.availableQuantity === 'number'
            ? srcData.availableQuantity
            : srcQuantity - srcReserved - srcHeld;

          if (srcAvailable < item.quantity) {
            throw new Error(
              `Insufficient source stock for ${item.productName}: have ${srcAvailable} available, need ${item.quantity}`,
            );
          }

          if (item.dstLevelId === item.srcLevelId) {
            // Same-warehouse transfer is a net-zero stock movement: skip both
            // level updates (previously this always threw read-after-write on
            // the real SDK inside ensureAndUpdateStock).
          } else {
            const srcRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.srcLevelId);
            // Transfers move unreserved stock only; reserved stock stays
            // committed to its sales order. Invariant: available = quantity - reserved - holds.
            ctx.update(srcRef, {
              quantity: srcQuantity - item.quantity,
              availableQuantity: InventoryTransactionService.availableOf({
                quantity: srcQuantity - item.quantity,
                reservedQuantity: srcReserved,
                quarantinedQuantity: srcData.quarantinedQuantity,
                blockedQuantity: srcData.blockedQuantity,
              }),
            });

            // Inline ensureAndUpdateStock for the dst level (always a positive
            // delta here); its internal ctx.get was the read-after-write
            // violation, so it runs against the pre-read dst snapshot.
            const dstRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.dstLevelId);
            if (!dstData) {
              ctx.set(dstRef, {
                productId: item.productId,
                warehouseId: transfer.destinationWarehouseId,
                productName: item.productName ?? '',
                productCode: '',
                quantity: item.quantity,
                reservedQuantity: 0,
                availableQuantity: item.quantity,
                quarantinedQuantity: 0,
                blockedQuantity: 0,
                minimumStockLevel: 0,
              });
            } else {
              const dstQuantity = dstData.quantity as number;
              const dstReserved = InventoryTransactionService.num(dstData.reservedQuantity);
              const newQuantity = dstQuantity + item.quantity;
              if (!allowNegativeStock && newQuantity < 0) {
                throw new Error(
                  `Stock quantity cannot be negative for product ${item.productName}. Current: ${dstData.quantity}, delta: ${item.quantity}`
                );
              }
              ctx.update(dstRef, {
                quantity: newQuantity,
                availableQuantity: InventoryTransactionService.availableOf({
                  quantity: newQuantity,
                  reservedQuantity: dstReserved,
                  quarantinedQuantity: dstData.quarantinedQuantity,
                  blockedQuantity: dstData.blockedQuantity,
                }),
              });
            }
          }
        }

        for (const item of transfer.items) {
          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: transfer.sourceWarehouseId,
            movementType: 'transfer_out',
            quantity: item.quantity,
            referenceType: 'stock_transfers',
            referenceId: id,
            notes: `تحويل صادر إلى ${transfer.destinationWarehouseId}`,
          });

          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: transfer.destinationWarehouseId,
            movementType: 'transfer_in',
            quantity: item.quantity,
            referenceType: 'stock_transfers',
            referenceId: id,
            notes: `تحويل وارد من ${transfer.sourceWarehouseId}`,
          });
        }

        const completedAt = Timestamp.now();
        assertNotInFuture(completedAt, 'Completion date');
        assertOnOrAfter(completedAt, transfer.createdAt, 'Completion date', 'Transfer creation date');

        ctx.update(transferRef, {
          status: 'completed',
          completedBy: ctx.userId,
          completedAt,
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'TRANSFER_COMPLETED',
        resource: COLLECTIONS.STOCK_TRANSFERS,
        resourceId: id,
        metadata: { transferId: id, items: transfer.items },
      },
    });
  }

  async cancelTransfer(id: string, reason?: string): Promise<void> {
    const transfer = await this.stockTransfers.getById(id);
    if (!transfer) throw new Error('Transfer not found');
    if (transfer.status === 'completed') throw new Error('Cannot cancel completed transfer');

    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCK_TRANSFERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Transfer not found');

        ctx.update(ref, {
          status: 'cancelled',
          ...(reason !== undefined ? { cancelReason: reason } : {}),
          cancelledBy: ctx.userId,
          cancelledAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'TRANSFER_CANCELLED',
        resource: COLLECTIONS.STOCK_TRANSFERS,
        resourceId: id,
      },
    });
  }

  async listTransfers(options?: {
    cursor?: unknown;
    pageSize?: number;
    status?: TransferStatus;
    search?: string;
  }): Promise<PaginatedResult<StockTransfer>> {
    const constraints: QueryConstraint[] = [];
    if (options?.status) {
      constraints.push(where('status', '==', options.status));
    }

    if (options?.search?.trim()) {
      // WI-4 (Spark): prefix search on notes — no full-collection read.
      const term = options.search.trim();
      const searchConstraints: QueryConstraint[] = [
        where('notes', '>=', term),
        where('notes', '<=', term + '\uf8ff'),
      ];
      if (options?.status) {
        searchConstraints.push(where('status', '==', options.status));
      }
      return this.stockTransfers.queryPaginated({
        constraints: searchConstraints,
        orderByField: 'notes',
        orderDirection: 'asc',
        limitCount: options?.pageSize ?? 20,
        cursor: options?.cursor,
      });
    }

    return this.stockTransfers.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: options?.pageSize ?? 20,
      cursor: options?.cursor,
    });
  }

  async createAdjustment(
    productId: string,
    warehouseId: string,
    newQuantity: number,
    reason: string,
    notes?: string,
    productName?: string,
    productCode?: string,
  ): Promise<void> {
    // A stock adjustment changes inventory VALUE, so it posts a journal entry:
    // the same permission set every other posting stock operation requires.
    await AuthorizationService.requireAllPermissions([
      Permissions.INVENTORY_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);
    if (!Number.isFinite(newQuantity) || newQuantity < 0) {
      throw new Error('Adjusted quantity must be a non-negative finite number');
    }

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, warehouseId);

    const adjustmentRef = await documentNumberService.next('ADJ');

    // The journal amount is `quantity delta × the product's inventory cost`. It
    // is computed from a read taken BEFORE the transaction and re-verified
    // inside it (below), because the entry's account, period and number must be
    // resolved outside a transaction while the delta depends on live stock.
    const product = await new BaseService<Product>(COLLECTIONS.PRODUCTS).getById(productId);
    const levelBefore = await this.stockLevels.getById(stockLevelId);
    const oldQuantityForAmount = InventoryTransactionService.num(levelBefore?.quantity);
    const unitCost = InventoryTransactionService.num(product?.costPrice);
    const adjustmentAmount = (newQuantity - oldQuantityForAmount) * unitCost;
    // Nothing of value moved → nothing to post, and no accounting engine loaded.
    const posting = Math.abs(adjustmentAmount) < 0.005 ? null : await loadInventoryAdjustmentPosting();
    const preparedEntry: PreparedInventoryAdjustment | null = posting
      ? await posting.prepareInventoryAdjustment({
        amount: adjustmentAmount,
        reference: adjustmentRef,
        sourceDocumentId: adjustmentRef,
        productName: productName ?? product?.name,
        reason,
        costCenterId: (product as unknown as { costCenterId?: string } | null)?.costCenterId,
      })
      : null;

    await runBusinessTransaction({
      operation: async (ctx) => {
        await assertParentExists(ctx, COLLECTIONS.PRODUCTS, productId, 'Product', { requireActive: true });
        await assertParentExists(ctx, COLLECTIONS.WAREHOUSES, warehouseId, 'Warehouse', { requireActive: true });
        const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
        const snap = await ctx.get(ref);
        const data = snap.data();

        const oldQuantity = data ? (data.quantity as number) : 0;
        const delta = newQuantity - oldQuantity;
        // The amount above was priced from a pre-transaction read; booking it
        // against a different balance would post a value that does not match
        // the stock. Refuse and let the operator retry (same policy as the
        // production completion's cost-basis drift check).
        if (Math.abs(oldQuantity - oldQuantityForAmount) > 1e-9) {
          throw new Error(
            `Stock for ${productName ?? productId} changed while the adjustment was being prepared (${oldQuantityForAmount} → ${oldQuantity}) — retry so the journal value matches the stock.`,
          );
        }

        // READ phase: period/accounts re-validation and balance pre-reads.
        const adjustmentState = preparedEntry && posting
          ? await posting.readInventoryAdjustmentState(ctx, preparedEntry)
          : null;

        // WRITE phase.
        if (!data) {
          ctx.set(ref, {
            productId,
            warehouseId,
            productName: productName ?? '',
            productCode: productCode ?? '',
            quantity: newQuantity,
            reservedQuantity: 0,
            availableQuantity: newQuantity,
            quarantinedQuantity: 0,
            blockedQuantity: 0,
            minimumStockLevel: 0,
          });
        } else {
          const reservedQuantity = InventoryTransactionService.num(data.reservedQuantity);
          const heldQuantity = InventoryTransactionService.num(data.quarantinedQuantity) + InventoryTransactionService.num(data.blockedQuantity);
          if (newQuantity < reservedQuantity + heldQuantity) {
            throw new Error(
              `Cannot adjust below committed stock: ${reservedQuantity} reserved + ${heldQuantity} held, new quantity ${newQuantity}`,
            );
          }
          // Seed docs predate availableQuantity; reconstruct it from quantity - reserved - holds
          // rather than letting the update write NaN. The invariant is recomputed from its
          // components (not `oldAvailable + delta`) so an already-inconsistent stored value
          // is healed by the next adjustment instead of being carried forward forever.
          ctx.update(ref, {
            quantity: newQuantity,
            availableQuantity: InventoryTransactionService.availableOf({
              quantity: newQuantity,
              reservedQuantity,
              quarantinedQuantity: data.quarantinedQuantity,
              blockedQuantity: data.blockedQuantity,
            }),
          });
        }

        InventoryTransactionService.createMovement(ctx, {
          productId,
          warehouseId,
          movementType: 'adjustment',
          quantity: delta,
          referenceType: 'stock_adjustment',
          referenceId: adjustmentRef,
          notes: `سبب التسوية: ${reason}${notes ? `. ${notes}` : ''}`,
          oldQuantity,
          newQuantity,
        });

        if (preparedEntry && adjustmentState && posting) {
          await posting.writeInventoryAdjustment(ctx, preparedEntry, adjustmentState.balanceSnapshots);
        }

        return { stockLevelId, oldQuantity };
      },
      audit: {
        action: 'STOCK_ADJUSTED',
        resource: COLLECTIONS.STOCK_LEVELS,
        resourceId: (r: { stockLevelId: string; oldQuantity: number }) => r.stockLevelId,
        metadata: (r: { stockLevelId: string; oldQuantity: number }) => ({
          productId, warehouseId, oldQuantity: r.oldQuantity, newQuantity, reason, notes,
          unitCost,
          journalValue: preparedEntry?.amount ?? 0,
        }),
      },
    });
  }

  /**
   * Move units from available into quarantine (QA/NCR) or blocked hold.
   * On-hand is untouched; only availability drops.
   */
  async holdStock(
    productId: string,
    warehouseId: string,
    quantity: number,
    kind: 'quarantine' | 'block',
    reason: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, warehouseId);
    await runBusinessTransaction({
      operation: async (ctx) => {
        await InventoryTransactionService.holdStock(ctx, stockLevelId, quantity, kind, reason);
      },
      audit: {
        action: kind === 'quarantine' ? 'STOCK_QUARANTINED' : 'STOCK_BLOCKED',
        resource: COLLECTIONS.STOCK_LEVELS,
        resourceId: stockLevelId,
        metadata: { productId, warehouseId, quantity, kind, reason },
      },
    });
  }

  /** Return held units to available. */
  async releaseHold(
    productId: string,
    warehouseId: string,
    quantity: number,
    kind: 'quarantine' | 'block',
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, warehouseId);
    await runBusinessTransaction({
      operation: async (ctx) => {
        await InventoryTransactionService.releaseHold(ctx, stockLevelId, quantity, kind);
      },
      audit: {
        action: 'STOCK_HOLD_RELEASED',
        resource: COLLECTIONS.STOCK_LEVELS,
        resourceId: stockLevelId,
        metadata: { productId, warehouseId, quantity, kind },
      },
    });
  }

  /** Bin balances filtered by product / warehouse / bin (plain query, no txn). */
  async getBinBalances(params: StockBinBalanceListParams = {}): Promise<StockBinBalance[]> {
    const constraints: QueryConstraint[] = [];
    if (params.productId) constraints.push(where('productId', '==', params.productId));
    if (params.warehouseId) constraints.push(where('warehouseId', '==', params.warehouseId));
    if (params.binId) constraints.push(where('binId', '==', params.binId));
    return this.binBalances.query({ constraints, orderByField: 'binId' });
  }

  private async requireReceivableBin(binId: string, warehouseId: string): Promise<WarehouseBin> {
    const bins = new BaseService<WarehouseBin>(COLLECTIONS.WAREHOUSE_BINS);
    const bin = await bins.getById(binId);
    if (!bin) throw new Error('Bin not found');
    if (bin.warehouseId !== warehouseId) throw new Error(`Bin ${bin.code} does not belong to warehouse ${warehouseId}`);
    if (bin.isActive === false) throw new Error(`Bin ${bin.code} is inactive`);
    if (bin.isReceivable === false) throw new Error(`Bin ${bin.code} is not receivable`);
    return bin;
  }

  private async requirePickableBin(binId: string, warehouseId: string): Promise<WarehouseBin> {
    const bins = new BaseService<WarehouseBin>(COLLECTIONS.WAREHOUSE_BINS);
    const bin = await bins.getById(binId);
    if (!bin) throw new Error('Bin not found');
    if (bin.warehouseId !== warehouseId) throw new Error(`Bin ${bin.code} does not belong to warehouse ${warehouseId}`);
    if (bin.isActive === false) throw new Error(`Bin ${bin.code} is inactive`);
    if (bin.isPickable === false) throw new Error(`Bin ${bin.code} is not pickable`);
    return bin;
  }

  /**
   * A bin is a LOCATION inside a stock level, never a second stock ledger: the
   * sum of a product's bin balances in a warehouse cannot exceed what that
   * warehouse holds on hand. Enforced per bin (the only bound a transaction can
   * check without querying), so a put-away can never invent stock.
   */
  private static assertBinFitsStock(
    stock: StockLevel | undefined,
    binCode: string,
    binQuantityAfter: number,
    productId: string,
  ): void {
    const onHand = InventoryTransactionService.num(stock?.quantity);
    if (binQuantityAfter - onHand > 1e-9) {
      throw new Error(
        `Bin ${binCode} would hold ${binQuantityAfter} of ${productId}, but the warehouse has only ${onHand} on hand. Receive stock before putting it away, or move it between bins.`,
      );
    }
  }

  /** Putaway: add quantity to a receivable bin, enforcing bin capacity. */
  async putawayToBin(productId: string, warehouseId: string, binId: string, quantity: number): Promise<void> {
    if (!(quantity > 0)) throw new Error('Putaway quantity must be positive');
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    const bin = await this.requireReceivableBin(binId, warehouseId);
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, warehouseId);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const binRef = ctx.docRef(COLLECTIONS.WAREHOUSE_BINS, binId);
        const binSnap = await ctx.get(binRef);
        const binData = binSnap.data() as WarehouseBin | undefined;
        if (!binData) throw new Error('Bin not found');
        const occupancy = binData.currentOccupancy ?? 0;
        if (binData.capacity != null && occupancy + quantity - binData.capacity > 1e-9) {
          throw new Error(`Bin ${binData.code} capacity exceeded: occupancy ${occupancy} + ${quantity} > capacity ${binData.capacity}`);
        }

        const balanceId = InventoryService.binBalanceId(productId, binId);
        const balRef = ctx.docRef(COLLECTIONS.STOCK_BIN_BALANCES, balanceId);
        const balSnap = await ctx.get(balRef);
        const balData = balSnap.data() as StockBinBalance | undefined;
        // READ phase: the stock level this bin belongs to. A bin cannot hold
        // more than the warehouse has on hand (see assertBinFitsStock).
        const stockSnap = await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId));
        InventoryService.assertBinFitsStock(
          stockSnap.data() as StockLevel | undefined,
          binData.code,
          (balData?.quantity ?? 0) + quantity,
          productId,
        );

        if (!balData) {
          ctx.set(balRef, {
            productId, warehouseId, binId, zoneId: binData.zoneId,
            quantity,
            createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          });
        } else {
          ctx.update(balRef, { quantity: (balData.quantity ?? 0) + quantity, updatedAt: serverTimestamp() });
        }
        ctx.update(binRef, { currentOccupancy: occupancy + quantity, updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'BIN_PUTAWAY',
        resource: COLLECTIONS.STOCK_BIN_BALANCES,
        resourceId: InventoryService.binBalanceId(productId, binId),
        metadata: { productId, warehouseId, binId, quantity, binCode: bin.code },
      },
    });
  }

  /**
   * Put-away for one goods-receipt line into a receivable bin, with the
   * per-product progress persisted on the GR document in the SAME
   * transaction as the bin write.
   *
   * Server-side progress (`putAway` on the GR) is shared across
   * users/devices and survives refresh — unlike client-only tracking.
   * The in-transaction re-read of the GR makes concurrent confirms
   * serialize: the second transaction sees the first one's progress, so
   * the total can never exceed the received quantity and the same stock
   * is never decremented twice.
   */
  async putawayGoodsReceiptItem(grId: string, productId: string, binId: string, quantity: number): Promise<Record<string, number>> {
    if (!(quantity > 0)) throw new Error('Putaway quantity must be positive');
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const grs = new BaseService<GoodsReceipt>(COLLECTIONS.GOODS_RECEIPTS);
    const gr = await grs.getById(grId);
    if (!gr) throw new Error('Goods receipt not found');
    if (gr.status !== 'posted') throw new Error('Put-away is only allowed for posted goods receipts');
    if (!(gr.items ?? []).some((it) => it.productId === productId)) {
      throw new Error('Product is not on this goods receipt');
    }
    const bin = await this.requireReceivableBin(binId, gr.warehouseId);
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, gr.warehouseId);

    return runBusinessTransaction({
      operation: async (ctx) => {
        const grRef = ctx.docRef(COLLECTIONS.GOODS_RECEIPTS, grId);
        const grSnap = await ctx.get(grRef);
        const fresh = grSnap.data() as GoodsReceipt | undefined;
        if (!fresh) throw new Error('Goods receipt not found');
        if (fresh.status !== 'posted') throw new Error('Put-away is only allowed for posted goods receipts');
        const line = (fresh.items ?? []).find((it) => it.productId === productId);
        if (!line) throw new Error('Product is not on this goods receipt');
        const done = { ...((fresh as unknown as { putAway?: Record<string, number> }).putAway ?? {}) };
        const already = done[productId] ?? 0;
        const remaining = line.quantity - already;
        if (!(remaining > 0)) throw new Error('This line is already fully put away');
        if (quantity - remaining > 1e-9) {
          throw new Error(`Put-away exceeds remaining quantity: remaining ${remaining}, requested ${quantity}`);
        }

        const binRef = ctx.docRef(COLLECTIONS.WAREHOUSE_BINS, binId);
        const binSnap = await ctx.get(binRef);
        const binData = binSnap.data() as WarehouseBin | undefined;
        if (!binData) throw new Error('Bin not found');
        if (binData.warehouseId !== fresh.warehouseId) throw new Error(`Bin ${binData.code} does not belong to warehouse ${fresh.warehouseId}`);
        if (binData.isActive === false) throw new Error(`Bin ${binData.code} is inactive`);
        if (binData.isReceivable === false) throw new Error(`Bin ${binData.code} is not receivable`);
        const occupancy = binData.currentOccupancy ?? 0;
        if (binData.capacity != null && occupancy + quantity - binData.capacity > 1e-9) {
          throw new Error(`Bin ${binData.code} capacity exceeded: occupancy ${occupancy} + ${quantity} > capacity ${binData.capacity}`);
        }

        const balanceId = InventoryService.binBalanceId(productId, binId);
        const balRef = ctx.docRef(COLLECTIONS.STOCK_BIN_BALANCES, balanceId);
        const balSnap = await ctx.get(balRef);
        const balData = balSnap.data() as StockBinBalance | undefined;
        // READ phase: a bin is a location inside the stock level, never a
        // second ledger (see assertBinFitsStock).
        const stockSnap = await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId));
        InventoryService.assertBinFitsStock(
          stockSnap.data() as StockLevel | undefined,
          binData.code,
          (balData?.quantity ?? 0) + quantity,
          productId,
        );

        if (!balData) {
          ctx.set(balRef, {
            productId, warehouseId: fresh.warehouseId, binId, zoneId: binData.zoneId,
            quantity,
            createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          });
        } else {
          ctx.update(balRef, { quantity: (balData.quantity ?? 0) + quantity, updatedAt: serverTimestamp() });
        }
        ctx.update(binRef, { currentOccupancy: occupancy + quantity, updatedAt: serverTimestamp() });

        done[productId] = Math.round((already + quantity) * 10000) / 10000;
        ctx.update(grRef, { putAway: done, updatedAt: serverTimestamp() });
        return done;
      },
      audit: {
        action: 'BIN_PUTAWAY',
        resource: COLLECTIONS.STOCK_BIN_BALANCES,
        resourceId: InventoryService.binBalanceId(productId, binId),
        metadata: { productId, warehouseId: gr.warehouseId, binId, quantity, binCode: bin.code, goodsReceiptId: grId },
      },
    });
  }

  /**
   * Pick: remove quantity from a pickable bin (never below zero).
   *
   * A LOCATION move, not a stock issue: the units stay on the warehouse's stock
   * level, they simply leave the bin. Stock leaving the warehouse goes through
   * a delivery / transfer / production issue, which is what writes the movement
   * ledger and the level. Bin balances are a sub-location view, bounded by
   * `assertBinFitsStock` at put-away time.
   */
  async pickFromBin(productId: string, warehouseId: string, binId: string, quantity: number): Promise<void> {
    if (!(quantity > 0)) throw new Error('Pick quantity must be positive');
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    const bin = await this.requirePickableBin(binId, warehouseId);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const balanceId = InventoryService.binBalanceId(productId, binId);
        const balRef = ctx.docRef(COLLECTIONS.STOCK_BIN_BALANCES, balanceId);
        const balSnap = await ctx.get(balRef);
        const balData = balSnap.data() as StockBinBalance | undefined;
        const onHand = balData?.quantity ?? 0;
        if (onHand < quantity) {
          throw new Error(`Insufficient bin stock in ${bin.code} for ${productId}: have ${onHand}, need ${quantity}`);
        }
        const binRef = ctx.docRef(COLLECTIONS.WAREHOUSE_BINS, binId);
        const binSnap = await ctx.get(binRef);
        const occupancy = ((binSnap.data() as WarehouseBin | undefined)?.currentOccupancy ?? 0);
        ctx.update(balRef, { quantity: onHand - quantity, updatedAt: serverTimestamp() });
        ctx.update(binRef, { currentOccupancy: Math.max(0, occupancy - quantity), updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'BIN_PICK',
        resource: COLLECTIONS.STOCK_BIN_BALANCES,
        resourceId: InventoryService.binBalanceId(productId, binId),
        metadata: { productId, warehouseId, binId, quantity, binCode: bin.code },
      },
    });
  }

  /** Move quantity between two bins of the same warehouse atomically. */
  async moveBetweenBins(productId: string, warehouseId: string, fromBinId: string, toBinId: string, quantity: number): Promise<void> {
    if (!(quantity > 0)) throw new Error('Move quantity must be positive');
    if (fromBinId === toBinId) throw new Error('Source and destination bins must differ');
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    const [fromBin] = await Promise.all([
      this.requirePickableBin(fromBinId, warehouseId),
      this.requireReceivableBin(toBinId, warehouseId),
    ]);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const fromBalRef = ctx.docRef(COLLECTIONS.STOCK_BIN_BALANCES, InventoryService.binBalanceId(productId, fromBinId));
        const toBalRef = ctx.docRef(COLLECTIONS.STOCK_BIN_BALANCES, InventoryService.binBalanceId(productId, toBinId));
        const fromBinRef = ctx.docRef(COLLECTIONS.WAREHOUSE_BINS, fromBinId);
        const toBinRef = ctx.docRef(COLLECTIONS.WAREHOUSE_BINS, toBinId);
        const [fromBalSnap, toBalSnap, fromBinSnap, toBinSnap] = await Promise.all([
          ctx.get(fromBalRef), ctx.get(toBalRef), ctx.get(fromBinRef), ctx.get(toBinRef),
        ]);
        const fromQty = ((fromBalSnap.data() as StockBinBalance | undefined)?.quantity ?? 0);
        if (fromQty < quantity) {
          throw new Error(`Insufficient bin stock in ${fromBin.code} for ${productId}: have ${fromQty}, need ${quantity}`);
        }
        const toBinData = toBinSnap.data() as WarehouseBin | undefined;
        if (!toBinData) throw new Error('Destination bin not found');
        const toOccupancy = toBinData.currentOccupancy ?? 0;
        if (toBinData.capacity != null && toOccupancy + quantity - toBinData.capacity > 1e-9) {
          throw new Error(`Bin ${toBinData.code} capacity exceeded: occupancy ${toOccupancy} + ${quantity} > capacity ${toBinData.capacity}`);
        }
        const toQty = ((toBalSnap.data() as StockBinBalance | undefined)?.quantity ?? 0);
        const toZoneId = toBinData.zoneId;
        if (toQty === 0 && !(toBalSnap.data())) {
          ctx.set(toBalRef, {
            productId, warehouseId, binId: toBinId, zoneId: toZoneId,
            quantity,
            createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          });
        } else {
          ctx.update(toBalRef, { quantity: toQty + quantity, updatedAt: serverTimestamp() });
        }
        ctx.update(fromBalRef, { quantity: fromQty - quantity, updatedAt: serverTimestamp() });
        const fromOccupancy = ((fromBinSnap.data() as WarehouseBin | undefined)?.currentOccupancy ?? 0);
        ctx.update(fromBinRef, { currentOccupancy: Math.max(0, fromOccupancy - quantity), updatedAt: serverTimestamp() });
        ctx.update(toBinRef, { currentOccupancy: toOccupancy + quantity, updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'BIN_MOVE',
        resource: COLLECTIONS.STOCK_BIN_BALANCES,
        resourceId: InventoryService.binBalanceId(productId, toBinId),
        metadata: { productId, warehouseId, fromBinId, toBinId, quantity },
      },
    });
  }

  // ── Stocktakes (cycle count / full count) ──────────────────────────

  /**
   * Batch-read product masters by id, chunked to Firestore's 30-value `in`
   * limit. The single read site for both stocktake creation and approval.
   */
  private async fetchProductsByIds(productIds: string[]): Promise<Map<string, Product>> {
    const byId = new Map<string, Product>();
    const products = new BaseService<Product>(COLLECTIONS.PRODUCTS);
    const PRODUCT_ID_CHUNK = 30;
    const idChunks: string[][] = [];
    for (let i = 0; i < productIds.length; i += PRODUCT_ID_CHUNK) {
      idChunks.push(productIds.slice(i, i + PRODUCT_ID_CHUNK));
    }
    const fetched = (
      await Promise.all(
        idChunks.map((ids) => products.query({ constraints: [where(documentId(), 'in', ids)] })),
      )
    ).flat();
    for (const product of fetched) byId.set(product.id, product);
    return byId;
  }

  /** Create a draft stocktake scoped to explicit products or all stocked products. */
  async createStocktake(data: StocktakeCreate): Promise<Stocktake> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    if (!data.warehouseId) throw new Error('A warehouse is required');

    const levels = await this.getStockLevelsByWarehouse(data.warehouseId);
    const scoped = data.productIds?.length
      ? levels.filter((l) => data.productIds!.includes(l.productId))
      : levels;
    const lines = scoped.map((l) => ({
      productId: l.productId,
      productCode: l.productCode,
      productName: l.productName,
      frozenQty: 0,
    }));
    // Explicit product ids with no level yet still get a line (counted as new).
    for (const pid of data.productIds ?? []) {
      if (!lines.some((l) => l.productId === pid)) {
        lines.push({ productId: pid, productCode: undefined, productName: undefined, frozenQty: 0 });
      }
    }
    if (lines.length === 0) throw new Error('Stocktake scope is empty: no products in this warehouse');

    const takeNumber = await documentNumberService.next('ST');

    // BatchContext is write-only, so parent validation reads happen here.
    const warehouses = new BaseService<Warehouse>(COLLECTIONS.WAREHOUSES);
    const wh = await warehouses.getById(data.warehouseId);
    if (!wh || wh.isActive === false) throw new Error(`Invalid Warehouse reference: ${data.warehouseId}`);
    const productIds = [...new Set(lines.map((l) => l.productId))];
    // H6: validate product parents with one documentId `in` query per 30 ids
    // (Firestore's per-query value limit), chunks issued in parallel.
    const byId = await this.fetchProductsByIds(productIds);
    for (const pid of productIds) {
      const p = byId.get(pid);
      if (!p || p.isActive === false) throw new Error(`Invalid Product reference: ${pid}`);
    }

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.STOCKTAKES));
        const docData = {
          takeNumber,
          warehouseId: data.warehouseId,
          status: 'draft' as const,
          lines,
          notes: data.notes ?? '',
          createdBy: ctx.userId,
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as Stocktake;
      },
      audit: {
        action: 'STOCKTAKE_CREATED',
        resource: COLLECTIONS.STOCKTAKES,
        resourceId: (r) => r.id,
        metadata: { takeNumber, warehouseId: data.warehouseId, lines: lines.length },
      },
    });
  }

  /** Freeze: snapshot current on-hand per line. Counts are variances against this. */
  async freezeStocktake(id: string): Promise<void> {
    const take = await this.stocktakes.getById(id);
    if (!take) throw new Error('Stocktake not found');
    if (take.status !== 'draft') throw new Error('Only draft stocktakes can be frozen');
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const preFetched = await Promise.all(
      take.lines.map(async (line) => {
        const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(line.productId, take.warehouseId);
        return { ...line, stockLevelId };
      }),
    );

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCKTAKES, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as Stocktake | undefined;
        if (!data) throw new Error('Stocktake not found');
        if (data.status !== 'draft') throw new Error('Only draft stocktakes can be frozen');

        const reads = await Promise.all(
          preFetched.map(async (line) => ({
            line,
            level: (await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, line.stockLevelId))).data() as StockLevel | undefined,
          })),
        );
        const lines = reads.map(({ line, level }) => ({
          productId: line.productId,
          productCode: line.productCode,
          productName: line.productName,
          frozenQty: level?.quantity ?? 0,
        }));
        ctx.update(ref, { lines, status: 'frozen', frozenAt: serverTimestamp(), updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'STOCKTAKE_FROZEN',
        resource: COLLECTIONS.STOCKTAKES,
        resourceId: id,
        metadata: { takeNumber: take.takeNumber },
      },
    });
  }

  /** Record blind counts; each line gets variance = counted − frozen. */
  async recordStocktakeCounts(id: string, counts: StocktakeCount[]): Promise<void> {
    const take = await this.stocktakes.getById(id);
    if (!take) throw new Error('Stocktake not found');
    if (take.status !== 'frozen') throw new Error('Counts can only be recorded on a frozen stocktake');
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const countByProduct = new Map(counts.map((c) => [c.productId, c.countedQty]));
    for (const [pid, qty] of countByProduct) {
      if (!take.lines.some((l) => l.productId === pid)) {
        throw new Error(`Product ${pid} is not in this stocktake's scope`);
      }
      if (!Number.isFinite(qty) || qty < 0) {
        throw new Error(`Invalid counted quantity for ${pid}: must be a non-negative number`);
      }
    }
    if (take.lines.some((line) => !countByProduct.has(line.productId))) {
      throw new Error('All stocktake lines must be counted before status can become counted');
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCKTAKES, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as Stocktake | undefined;
        if (!data) throw new Error('Stocktake not found');
        if (data.status !== 'frozen') throw new Error('Counts can only be recorded on a frozen stocktake');
        if (data.lines.some((line) => !countByProduct.has(line.productId))) {
          throw new Error('All stocktake lines must be counted before status can become counted');
        }
        const lines = data.lines.map((line) => {
          const countedQty = countByProduct.get(line.productId);
          if (countedQty === undefined) {
            throw new Error('All stocktake lines must be counted before status can become counted');
          }
          return { ...line, countedQty, variance: countedQty - line.frozenQty };
        });
        ctx.update(ref, { lines, status: 'counted', countedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'STOCKTAKE_COUNTED',
        resource: COLLECTIONS.STOCKTAKES,
        resourceId: id,
        metadata: { takeNumber: take.takeNumber, countedLines: countByProduct.size },
      },
    });
  }

  /** Approve: post every non-zero variance as an adjustment (qty → counted). */
  async approveStocktake(id: string): Promise<void> {
    const take = await this.stocktakes.getById(id);
    if (!take) throw new Error('Stocktake not found');
    if (take.status !== 'counted') throw new Error('Only counted stocktakes can be approved');
    if (take.lines.some((line) => line.countedQty === undefined)) {
      throw new Error('All stocktake lines must have counted quantities before approval');
    }
    const authCtx = await AuthorizationService.requireAllPermissions([
      Permissions.INVENTORY_WRITE,
      // Approving a count changes inventory VALUE, so it posts a journal entry.
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    if (take.createdBy && take.createdBy === authCtx.userId) {
      throw new Error('Cannot approve your own stocktake');
    }

    const stockLevelIds = new Map(
      await Promise.all(
        take.lines.map(async (line) => {
          const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(line.productId, take.warehouseId);
          return [line.productId, stockLevelId] as const;
        }),
      ),
    );

    // Value the variance at each product's inventory cost. Read BEFORE the
    // transaction (the entry's accounts, period and number must be resolved
    // outside one) and re-verified inside against the actual variance.
    const productIds = [...new Set(take.lines.map((line) => line.productId))];
    const productsById = await this.fetchProductsByIds(productIds);
    const unitCostOf = (productId: string) => InventoryTransactionService.num(productsById.get(productId)?.costPrice);
    const plannedAmount = take.lines.reduce(
      (sum, line) => sum + ((line.countedQty ?? 0) - line.frozenQty) * unitCostOf(line.productId),
      0,
    );
    const posting = Math.abs(plannedAmount) < 0.005 ? null : await loadInventoryAdjustmentPosting();
    const preparedEntry: PreparedInventoryAdjustment | null = posting
      ? await posting.prepareInventoryAdjustment({
        amount: plannedAmount,
        reference: take.takeNumber,
        sourceDocumentId: id,
        reason: 'stocktake',
      })
      : null;

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCKTAKES, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as Stocktake | undefined;
        if (!data) throw new Error('Stocktake not found');
        if (data.status !== 'counted') throw new Error('Only counted stocktakes can be approved');
        if (data.lines.some((line) => line.countedQty === undefined)) {
          throw new Error('All stocktake lines must have counted quantities before approval');
        }

        const reads = await Promise.all(
          data.lines.map(async (line) => {
            const stockLevelId = stockLevelIds.get(line.productId);
            if (!stockLevelId) throw new Error('Stocktake scope changed after counting');
            const level = (await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId))).data() as StockLevel | undefined;
            return { line, stockLevelId, level };
          }),
        );

        const adjustments = reads.map(({ line, stockLevelId, level }) => {
          const countedQty = line.countedQty;
          if (countedQty === undefined) {
            throw new Error('All stocktake lines must have counted quantities before approval');
          }
          const currentQty = InventoryTransactionService.num(level?.quantity);
          if (currentQty !== line.frozenQty) {
            throw new Error(
              `Cannot approve stocktake: stock changed after freeze for ${line.productName ?? line.productId}: frozen ${line.frozenQty}, current ${currentQty}`,
            );
          }
          const reservedNow = InventoryTransactionService.num(level?.reservedQuantity);
          const heldNow = InventoryTransactionService.num(level?.quarantinedQuantity) + InventoryTransactionService.num(level?.blockedQuantity);
          if (countedQty < reservedNow + heldNow) {
            throw new Error(
              `Cannot approve count for ${line.productName ?? line.productId}: counted ${countedQty} is below committed ${reservedNow + heldNow}`,
            );
          }
          return { line, stockLevelId, level, countedQty, currentQty, variance: countedQty - currentQty, reservedNow, heldNow };
        });

        // The journal amount was priced from a pre-transaction read of the
        // counted lines; refuse if the variance it will book differs.
        const actualAmount = adjustments.reduce((sum, a) => sum + a.variance * unitCostOf(a.line.productId), 0);
        if (preparedEntry && Math.abs(actualAmount - preparedEntry.amount) > 0.005) {
          throw new Error(
            `Stocktake variance changed while the approval was prepared (${preparedEntry.amount} → ${actualAmount}) — retry so the journal value matches the adjustment.`,
          );
        }

        // READ phase: period/accounts re-validation and balance pre-reads.
        const adjustmentState = preparedEntry && posting
          ? await posting.readInventoryAdjustmentState(ctx, preparedEntry)
          : null;

        // WRITE phase.
        for (const { line, stockLevelId, level, countedQty, currentQty, variance, reservedNow } of adjustments) {
          if (!variance) {
            if (level) {
              ctx.update(ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId), {
                lastCountedAt: Timestamp.now(),
              });
            }
            continue;
          }
          const levelRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
          if (!level) {
            ctx.set(levelRef, {
              productId: line.productId,
              warehouseId: data.warehouseId,
              productName: line.productName ?? '',
              productCode: line.productCode ?? '',
              quantity: countedQty,
              reservedQuantity: 0,
              availableQuantity: countedQty,
              quarantinedQuantity: 0,
              blockedQuantity: 0,
              minimumStockLevel: 0,
              lastCountedAt: Timestamp.now(),
            });
          } else {
            ctx.update(levelRef, {
              quantity: countedQty,
              availableQuantity: InventoryTransactionService.availableOf({ quantity: countedQty, reservedQuantity: reservedNow, quarantinedQuantity: level.quarantinedQuantity, blockedQuantity: level.blockedQuantity }),
              lastCountedAt: Timestamp.now(),
            });
          }
          InventoryTransactionService.createMovement(ctx, {
            productId: line.productId,
            warehouseId: data.warehouseId,
            movementType: 'adjustment',
            quantity: variance,
            referenceType: 'stocktake',
            referenceId: id,
            notes: `جرد ${data.takeNumber}: المعدود ${countedQty} مقابل الرصيد الحالي ${currentQty}`,
            oldQuantity: currentQty,
            newQuantity: countedQty,
          });
        }

        if (preparedEntry && adjustmentState && posting) {
          await posting.writeInventoryAdjustment(ctx, preparedEntry, adjustmentState.balanceSnapshots);
        }

        ctx.update(ref, { status: 'approved', approvedBy: ctx.userId, approvedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'STOCKTAKE_APPROVED',
        resource: COLLECTIONS.STOCKTAKES,
        resourceId: id,
        metadata: { takeNumber: take.takeNumber },
      },
    });

    // Fan out: the counter learns their count posted; accounting tracks adjustments.
    //
    // TWO audiences, so TWO calls. The fanout contract is explicitly either/or
    // (`docs/FIRESTORE-RULES.md:381`), so passing both in one request delivered to
    // the counter ONLY and silently dropped the accounting audience — the
    // accounting team that owns the stock adjustments was never told.
    if (take.createdBy) {
      await notifyUsers({
        userIds: [take.createdBy],
        title: 'تم اعتماد جرد',
        message: `تم اعتماد الجرد ${take.takeNumber} وترحيل فروقات المخزون.`,
        type: 'success',
        link: '/inventory/stocktakes',
      });
    }
    await notifyUsers({
      permissions: [Permissions.ACCOUNTING_WRITE],
      title: 'تم اعتماد جرد',
      message: `تم اعتماد الجرد ${take.takeNumber} وترحيل فروقات المخزون.`,
      type: 'success',
      link: '/inventory/stocktakes',
    });
  }

  /** Paginated stocktake list, newest first, optionally filtered by status. */
  async listStocktakes(options?: {
    cursor?: unknown;
    pageSize?: number;
    status?: Stocktake['status'];
  }): Promise<PaginatedResult<Stocktake>> {
    const constraints: QueryConstraint[] = [];
    if (options?.status) constraints.push(where('status', '==', options.status));
    return this.stocktakes.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: options?.pageSize ?? 20,
      cursor: options?.cursor,
    });
  }

  async cancelStocktake(id: string, reason?: string): Promise<void> {
    const take = await this.stocktakes.getById(id);
    if (!take) throw new Error('Stocktake not found');
    if (take.status === 'approved') throw new Error('Cannot cancel an approved stocktake');
    if (take.status === 'cancelled') throw new Error('Stocktake is already cancelled');
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCKTAKES, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as Stocktake | undefined;
        if (!data) throw new Error('Stocktake not found');
        if (data.status === 'approved' || data.status === 'cancelled') {
          throw new Error('Cannot cancel an approved or already-cancelled stocktake');
        }
        ctx.update(ref, {
          status: 'cancelled',
          ...(reason !== undefined ? { cancelReason: reason } : {}),
          cancelledBy: ctx.userId,
          cancelledAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'STOCKTAKE_CANCELLED',
        resource: COLLECTIONS.STOCKTAKES,
        resourceId: id,
        metadata: { takeNumber: take.takeNumber },
      },
    });
  }

  /**
   * Reconciliation report for the denormalized availability counters.
   *
   * `availableQuantity` is a cache of `quantity − reserved − quarantined −
   * blocked`, maintained by every stock writer. Nothing at the database level
   * enforces the identity, so one writer that forgets a term persists a wrong
   * figure that later reads TRUST (`InventoryTransactionService.availableOf`
   * documents the invariant; the write sites are now routed through it).
   *
   * Read-only on purpose: it never repairs, because a mismatch can mean either
   * the counter or the underlying quantity is wrong, and choosing automatically
   * would hide the cause. Bounded page of stock levels AND lots (lots carry no
   * `blockedQuantity`, which `availableOf` treats as 0).
   */
  async reconcileAvailability(options: { limit?: number } = {}): Promise<Array<{
    collection: string;
    id: string;
    productId?: string;
    warehouseId?: string;
    stored: number | null;
    expected: number;
    delta: number;
  }>> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_READ);
    const limitCount = Math.min(Math.max(1, options.limit ?? 500), 1000);
    const lots = new BaseService<StockLot>(COLLECTIONS.STOCK_LOTS);
    const [levels, lotRows] = await Promise.all([
      this.stockLevels.query({ limitCount }),
      lots.query({ limitCount }),
    ]);
    return [
      ...InventoryTransactionService.availabilityMismatches(COLLECTIONS.STOCK_LEVELS, levels),
      ...InventoryTransactionService.availabilityMismatches(COLLECTIONS.STOCK_LOTS, lotRows),
    ];
  }

  // ── ABC cycle counting ───────────────────────────────────────

  static readonly DEFAULT_CYCLE_DAYS = { A: 30, B: 90, C: 180 } as const;

  private static cycleDaysFor(
    abcClass: string | undefined,
    configured?: { A?: number; B?: number; C?: number },
  ): number {
    const cls = (abcClass === 'A' || abcClass === 'B' || abcClass === 'C') ? abcClass : 'C';
    const custom = configured?.[cls];
    return custom && custom > 0 ? custom : InventoryService.DEFAULT_CYCLE_DAYS[cls];
  }

  private static millisOf(value: unknown): number | null {
    // One codec for Date | Timestamp | seconds-object.
    return tryToMillis(value as DateLike);
  }

  /**
   * One bounded product fetch for the ABC class map. The previous shape issued
   * one products.getById per distinct product id, which turned a dashboard load
   * into an N+1 read storm. A capped alphabetical page is enough: products past
   * the cap fall back to the conservative default class 'C', exactly as a
   * missing product document did before.
   */
  private static async loadAbcClassByProduct(productIds: string[]): Promise<Map<string, 'A' | 'B' | 'C'>> {
    const map = new Map<string, 'A' | 'B' | 'C'>();
    if (productIds.length === 0) return map;
    const products = new BaseService<Product>(COLLECTIONS.PRODUCTS);
    const page = await products
      .query({
        orderByField: 'name',
        orderDirection: 'asc',
        limitCount: InventoryService.ABC_CLASS_FETCH_LIMIT,
      })
      .catch(() => [] as Product[]);
    for (const product of page) {
      const cls = product.abcClass;
      map.set(product.id, cls === 'A' || cls === 'B' || cls === 'C' ? cls : 'C');
    }
    for (const pid of productIds) {
      if (!map.has(pid)) map.set(pid, 'C');
    }
    return map;
  }

  static readonly ABC_CLASS_FETCH_LIMIT = 500;

  private computeDueCycleCounts(
    levels: StockLevel[],
    settings: { cycleCountDays?: { A?: number; B?: number; C?: number } } | null,
    asOf: Date,
    classByProduct: Map<string, 'A' | 'B' | 'C'>,
  ): CycleCountDue[] {
    const asOfTime = asOf.getTime();
    const due: CycleCountDue[] = [];
    for (const level of levels) {
      const abcClass = classByProduct.get(level.productId) ?? 'C';
      const frequencyDays = InventoryService.cycleDaysFor(abcClass, settings?.cycleCountDays);
      const lastMs = InventoryService.millisOf(level.lastCountedAt);
      const daysSinceCount = lastMs == null ? null : Math.floor((asOfTime - lastMs) / 86_400_000);
      const dueInDays = daysSinceCount == null ? 0 : frequencyDays - daysSinceCount;
      const overdue = daysSinceCount == null ? false : daysSinceCount >= 2 * frequencyDays;
      if (dueInDays <= 0) {
        due.push({
          productId: level.productId,
          productName: level.productName,
          productCode: level.productCode,
          warehouseId: level.warehouseId,
          abcClass,
          frequencyDays,
          lastCountedAt: lastMs == null ? null : new Date(lastMs),
          daysSinceCount,
          dueInDays,
          overdue,
        });
      }
    }
    due.sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.dueInDays - b.dueInDays);
    return due;
  }

  /**
   * Due/overdue blind counts per product/warehouse. Never-counted levels are
   * due immediately (but only overdue past 2أ— frequency). Frequencies come
   * from GeneralSettings.cycleCountDays with A:30/B:90/C:180 defaults.
   */
  async getDueCycleCounts(
    warehouseId?: string,
    asOf: Date = new Date(),
  ): Promise<CycleCountDue[]> {
    const [scan, settings] = await Promise.all([
      warehouseId ? this.getStockLevelsByWarehouse(warehouseId) : this.readStockLevels(),
      settingsService.getGeneralSettings(),
    ]);
    const levels = Array.isArray(scan) ? scan : scan.levels;
    // This result DRIVES a stocktake: `generateDueCycleCount` creates draft
    // count lines from it, and the code then refuses to create more than one
    // stocktake. A capped scan would therefore silently omit warehouses from a
    // physical inventory count — the one place where "we only looked at part of
    // it" is unacceptable. Refuse instead, and say what to do.
    if (!Array.isArray(scan) && scan.truncated) {
      throw new Error(
        `Stock levels exceed the ${STOCK_SCAN_MAX}-row scan limit, so a complete cycle count cannot be computed. `
        + 'Scope the count to one warehouse, or run the per-warehouse cycle counts instead.',
      );
    }
    const classByProduct = await InventoryService.loadAbcClassByProduct(
      [...new Set(levels.map((l) => l.productId))],
    );
    return this.computeDueCycleCounts(levels, settings, asOf, classByProduct);
  }

  /**
   * Generate a draft stocktake from everything currently due (optionally one
   * warehouse). Count/approve flow through the normal stocktake process,
   * which stamps lastCountedAt and feeds the next schedule.
   */
  async generateDueCycleCount(warehouseId?: string, asOf: Date = new Date()): Promise<Stocktake> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    const due = await this.getDueCycleCounts(warehouseId, asOf);
    if (due.length === 0) throw new Error('No cycle counts are due');
    const groups = new Map<string, typeof due>();
    for (const d of due) {
      const list = groups.get(d.warehouseId) ?? [];
      list.push(d);
      groups.set(d.warehouseId, list);
    }
    // One stocktake per warehouse; single-warehouse scope stays single.
    const [firstWarehouse, firstLines] = [...groups.entries()][0]!;
    if (!warehouseId && groups.size > 1) {
      throw new Error(
        `Cycle counts are due in ${groups.size} warehouses; generate per warehouse: ${[...groups.keys()].join(', ')}`,
      );
    }
    return this.createStocktake({
      warehouseId: firstWarehouse,
      productIds: firstLines.map((d) => d.productId),
      notes: `جرد دوري مُولَّد تلقائياً (${firstLines.length} بند مستحق)`,
    });
  }

  async getMovementsByProduct(productId: string, max = 50): Promise<StockMovement[]> {
    return this.stockMovements.query({
      constraints: [where('productId', '==', productId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: max,
    });
  }

  async createLotMovement(
    lotId: string,
    movementType: InventoryMovementType,
    quantity: number,
    productId: string,
    warehouseId: string,
    referenceType?: string,
    referenceId?: string,
    notes?: string,
    opts: { overrideReason?: string } = {},
  ): Promise<StockLot> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    if (movementType === 'adjustment' ? quantity === 0 : !(quantity > 0)) {
      throw new Error('Lot movement quantity must be positive');
    }
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, warehouseId);
    const allowNegativeStock = await InventoryTransactionService.resolveNegativeStockAllowed(warehouseId);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const lotRef = ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId);
        const stockRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
        const [lotSnap, stockSnap] = await Promise.all([ctx.get(lotRef), ctx.get(stockRef)]);
        const lot = lotSnap.data() as StockLot | undefined;
        const stock = stockSnap.data() as StockLevel | undefined;
        if (!lot) throw new Error('Lot not found');
        if (lot.productId !== productId || lot.warehouseId !== warehouseId) {
          throw new Error(`Lot ${lot.lotNumber} does not match product ${productId} in warehouse ${warehouseId}`);
        }

        const lotNext = nextLotState(lot, movementType, movementType === 'adjustment' ? quantity : Math.abs(quantity), opts);
        const stockDelta = movementType === 'in' || movementType === 'transfer_in'
          ? Math.abs(quantity)
          : movementType === 'out' || movementType === 'transfer_out'
            ? -Math.abs(quantity)
            : quantity;
        if (stockDelta < 0 && !stock) {
          throw new Error(`Stock level not found for product ${productId} in warehouse ${warehouseId}`);
        }
        const stockQuantity = InventoryTransactionService.num(stock?.quantity);
        const stockReserved = InventoryTransactionService.num(stock?.reservedQuantity);
        const stockHeld = InventoryTransactionService.num(stock?.quarantinedQuantity) + InventoryTransactionService.num(stock?.blockedQuantity);
        const stockAvailable = stock
          ? typeof stock.availableQuantity === 'number'
            ? stock.availableQuantity
            : stockQuantity - stockReserved - stockHeld
          : 0;
        if (stockDelta < 0 && !allowNegativeStock && stockAvailable < -stockDelta) {
          throw new Error(`Insufficient unreserved stock for product ${productId}: have ${stockAvailable} available, need ${-stockDelta}`);
        }
        const stockNextQuantity = stockQuantity + stockDelta;
        if (!allowNegativeStock && stockNextQuantity < 0) {
          throw new Error(`Stock quantity cannot be negative for product ${productId}`);
        }

        ctx.update(lotRef, { quantity: lotNext.quantity, availableQuantity: lotNext.availableQuantity });
        if (stock) {
          ctx.update(stockRef, {
            quantity: stockNextQuantity,
            availableQuantity: InventoryTransactionService.availableOf({
              quantity: stockNextQuantity,
              reservedQuantity: stockReserved,
              quarantinedQuantity: stock.quarantinedQuantity,
              blockedQuantity: stock.blockedQuantity,
            }),
          });
        } else {
          ctx.set(stockRef, {
            productId,
            warehouseId,
            productName: lot.productName ?? '',
            productCode: lot.productCode ?? '',
            quantity: stockNextQuantity,
            reservedQuantity: 0,
            availableQuantity: stockNextQuantity,
            quarantinedQuantity: 0,
            blockedQuantity: 0,
            minimumStockLevel: 0,
          });
        }

        InventoryTransactionService.createMovement(ctx, {
          productId,
          warehouseId,
          movementType,
          quantity: Math.abs(quantity),
          referenceType: referenceType || 'lot_adjustment',
          referenceId: referenceId || lotId,
          notes: notes || `Lot ${lot.lotNumber} ${movementType}`,
        });

        if (lotNext.overridden) {
          ctx.addAuditEntry('LOT_ISSUE_OVERRIDE', COLLECTIONS.STOCK_LOTS, lotId, {
            lotNumber: lot.lotNumber,
            movementType,
            quantity,
            overrideReason: opts.overrideReason?.trim() ?? '',
          });
        }

        return { lotId, lotNumber: lot.lotNumber };
      },
      audit: {
        action: 'LOT_MOVEMENT',
        resource: COLLECTIONS.STOCK_LOTS,
        resourceId: (r) => r.lotId,
        metadata: (r) => ({ movementType, quantity, lotNumber: r.lotNumber, overrideReason: opts.overrideReason?.trim() }),
      },
    });

    const updated = await lotService.getById(lotId);
    if (!updated) throw new Error('Lot not found');
    return updated;
  }

  async receiveLot(
    data: StockLotCreate & { quantity: number },
  ): Promise<{ lot: StockLot; stockLevel: StockLevel }> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const existingLot = await lotService.getStockLot(
      data.lotNumber,
      data.productId,
      data.warehouseId,
    );
    // A lot's identity is (product, warehouse, lotNumber), so a NEW lot is
    // written under a deterministic id derived from exactly that. Firestore has
    // no unique constraints: with an auto id, two concurrent first receipts of
    // the same lot number both read "no lot yet" and both created a document,
    // leaving duplicate lots for one physical batch. With a deterministic id the
    // losers collide on the same document and the transaction retries against
    // the winner's committed state.
    const lotIdForRead = existingLot?.id ?? InventoryService.deterministicLotId(
      data.productId,
      data.warehouseId,
      data.lotNumber,
    );
    const extra = data as StockLotCreate & { quantity: number; productName?: string; productCode?: string };
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(data.productId, data.warehouseId);

    const result = await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase — every transactional read before any write (real SDK
        // rejects read-after-write; ensureAndUpdateStock would read
        // stockLevels after the lot write above).
        const stockRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
        const stockSnap = await ctx.get(stockRef);
        const stockData = stockSnap.data();

        let lotId: string;
        let lotNumber = data.lotNumber;

        // Re-read the lot in-transaction: the id above may have been created by
        // a concurrent receipt since the pre-transaction lookup.
        const lotRef = ctx.docRef(COLLECTIONS.STOCK_LOTS, lotIdForRead);
        const lotSnap = await ctx.get(lotRef);
        const lotData = lotSnap.data() as StockLot | undefined;

        if (lotData) {
          lotId = lotIdForRead;
          lotNumber = lotData.lotNumber as string;
          // Recompute from the lot's own components rather than adding the
          // delta to its stored availability. `availableQuantity + delta` is
          // wrong twice over: it ignores reserved and quarantined quantities
          // (so a held lot inflates its availability on every receipt, and
          // the value stops satisfying the lot availability invariant
          // quantity - reserved - quarantined that firestore.rules enforces),
          // and `lotData.availableQuantity` is undefined on any lot written
          // before the field existed, which produced NaN and a denied write.
          const nextLotQuantity = InventoryTransactionService.num(lotData.quantity) + data.quantity;
          ctx.update(lotRef, {
            quantity: nextLotQuantity,
            availableQuantity: InventoryTransactionService.availableOf({
              quantity: nextLotQuantity,
              reservedQuantity: lotData.reservedQuantity,
              quarantinedQuantity: lotData.quarantinedQuantity,
            }),
          });
        } else {
          lotId = lotIdForRead;
          ctx.set(lotRef, {
            ...data,
            quantity: data.quantity,
            reservedQuantity: 0,
            availableQuantity: data.quantity,
            status: data.status || 'active',
            qualityStatus: data.qualityStatus || 'pending',
            createdBy: ctx.userId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        // WRITE phase for stock — inline ensureAndUpdateStock using the
        // pre-read snapshot (its internal ctx.get was the violation).
        let quantity: number;
        let availableQuantity: number;
        if (!stockData) {
          ctx.set(stockRef, {
            productId: data.productId,
            warehouseId: data.warehouseId,
            productName: extra.productName ?? '',
            productCode: extra.productCode ?? '',
            quantity: data.quantity,
            reservedQuantity: 0,
            availableQuantity: data.quantity,
            quarantinedQuantity: 0,
            blockedQuantity: 0,
            minimumStockLevel: 0,
          });
          quantity = data.quantity;
          availableQuantity = data.quantity;
        } else {
          const newQuantity = (stockData.quantity as number) + data.quantity;
          const reservedNow = InventoryTransactionService.num(stockData.reservedQuantity);
          const heldNow = InventoryTransactionService.num(stockData.quarantinedQuantity) + InventoryTransactionService.num(stockData.blockedQuantity);
          const newAvailable = newQuantity - reservedNow - heldNow;
          ctx.update(stockRef, { quantity: newQuantity, availableQuantity: newAvailable });
          quantity = newQuantity;
          availableQuantity = newAvailable;
        }

        return { lotId, lotNumber, quantity, availableQuantity };
      },
      audit: {
        action: 'LOT_RECEIVED',
        resource: COLLECTIONS.STOCK_LOTS,
        resourceId: (r) => r.lotId,
        metadata: (r) => ({ lotNumber: r.lotNumber, quantity: data.quantity, productId: data.productId, warehouseId: data.warehouseId }),
      },
    });

    const lot = await lotService.getById(result.lotId);
    if (!lot) throw new Error('Lot not found');

    return {
      lot,
      stockLevel: {
        id: stockLevelId,
        productId: data.productId,
        warehouseId: data.warehouseId,
        productName: extra.productName ?? '',
        productCode: extra.productCode ?? '',
        quantity: result.quantity,
        availableQuantity: result.availableQuantity,
        reservedQuantity: 0,
        quarantinedQuantity: 0,
        blockedQuantity: 0,
        minimumStockLevel: 0,
      } as StockLevel,
    };
  }

  async allocateLot(
    lotId: string,
    quantity: number,
    opts: { overrideReason?: string } = {},
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    await lotService.reserveLotQuantity(lotId, quantity, 'system', 'system@erp.com', opts);
  }

  async releaseLot(
    lotId: string,
    quantity: number,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    await lotService.releaseLotQuantity(lotId, quantity, 'system', 'system@erp.com');
  }

  async consumeLot(
    lotId: string,
    quantity: number,
    referenceType?: string,
    referenceId?: string,
    notes?: string,
    opts: { overrideReason?: string } = {},
  ): Promise<StockLot> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const lot = await lotService.getById(lotId);
    if (!lot) throw new Error('Lot not found');

    return this.createLotMovement(
      lotId,
      'out',
      quantity,
      lot.productId,
      lot.warehouseId,
      referenceType,
      referenceId,
      notes || `Consumed from lot ${lot.lotNumber}`,
      opts,
    );
  }

  /**
   * FEFO consumption: auto-allocates `quantity` across the earliest-expiry
   * pickable lots first. Each lot movement is atomic; a shortage anywhere
   * aborts before any movement is written (pre-validated by pickFefoLots).
   */
  async consumeFefo(
    productId: string,
    warehouseId: string,
    quantity: number,
    referenceType?: string,
    referenceId?: string,
    notes?: string,
  ): Promise<Array<{ lotId: string; lotNumber: string; take: number }>> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    const picks = await lotService.pickFefoLots(productId, warehouseId, quantity);
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, warehouseId);
    const allowNegativeStock = await InventoryTransactionService.resolveNegativeStockAllowed(warehouseId);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const stockRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
        const reads = await Promise.all([
          ctx.get(stockRef),
          ...picks.map((pick) => ctx.get(ctx.docRef(COLLECTIONS.STOCK_LOTS, pick.lotId))),
        ]);
        const stockSnap = reads[0];
        const lotSnaps = reads.slice(1);
        const stock = stockSnap?.data() as StockLevel | undefined;
        if (!stock) throw new Error(`Stock level not found for product ${productId} in warehouse ${warehouseId}`);
        const stockQuantity = InventoryTransactionService.num(stock.quantity);
        const stockReserved = InventoryTransactionService.num(stock.reservedQuantity);
        const stockHeld = InventoryTransactionService.num(stock.quarantinedQuantity) + InventoryTransactionService.num(stock.blockedQuantity);
        const stockAvailable = typeof stock.availableQuantity === 'number'
          ? stock.availableQuantity
          : stockQuantity - stockReserved - stockHeld;
        if (!allowNegativeStock && stockAvailable < quantity) {
          throw new Error(`Insufficient unreserved stock for product ${productId}: have ${stockAvailable} available, need ${quantity}`);
        }

        const next = picks.map((pick, index) => {
          const lot = lotSnaps[index]?.data() as StockLot | undefined;
          if (!lot) throw new Error('Lot not found');
          if (lot.productId !== productId || lot.warehouseId !== warehouseId) {
            throw new Error(`Lot ${lot.lotNumber} does not match product ${productId} in warehouse ${warehouseId}`);
          }
          return { pick, lot, next: nextLotState(lot, 'out', pick.take, {}) };
        });

        const nextStockQuantity = stockQuantity - quantity;
        for (const { pick, lot, next: lotNext } of next) {
          ctx.update(ctx.docRef(COLLECTIONS.STOCK_LOTS, pick.lotId), {
            quantity: lotNext.quantity,
            availableQuantity: lotNext.availableQuantity,
          });
          InventoryTransactionService.createMovement(ctx, {
            productId,
            warehouseId,
            movementType: 'out',
            quantity: pick.take,
            referenceType: referenceType || 'fefo_consumption',
            referenceId: referenceId || lot.productId,
            notes: notes || `FEFO consumption from lot ${lot.lotNumber}`,
          });
        }
        ctx.update(stockRef, {
          quantity: nextStockQuantity,
          availableQuantity: InventoryTransactionService.availableOf({
            quantity: nextStockQuantity,
            reservedQuantity: stockReserved,
            quarantinedQuantity: stock.quarantinedQuantity,
            blockedQuantity: stock.blockedQuantity,
          }),
        });
        return picks;
      },
    });

    return picks;
  }

  async getExpiringLots(daysAhead: number = 30): Promise<StockLot[]> {
    return lotService.getExpiringLots(daysAhead);
  }

  async createSerialNumberTracking(
    data: SerialNumberCreate,
  ): Promise<SerialNumber> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    return serialNumberService.createSerialNumber(data);
  }

  async allocateSerialNumber(
    serialNumberId: string,
    orderId: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    await serialNumberService.assignToOrder(serialNumberId, orderId, 'system', 'system@erp.com');
  }

  async releaseSerialNumber(
    serialNumberId: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    await serialNumberService.releaseFromOrder(serialNumberId, 'system', 'system@erp.com');
  }

  async scanSerialNumber(
    serialNumber: string,
  ): Promise<{ found: boolean; serialNumber?: SerialNumber; error?: string }> {
    return serialNumberService.scanSerialNumber(serialNumber);
  }

  async getSerialNumbersByProduct(
    productId: string,
    warehouseId?: string,
  ): Promise<SerialNumber[]> {
    return serialNumberService.getSerialNumbersByProduct(productId, warehouseId);
  }

  async createStockTransferWithLots(
    data: StockTransferCreate & {
      lotIds?: string[];
      serialNumberIds?: string[];
    },
  ): Promise<StockTransfer> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_TRANSFER);
    const globalLots = data.lotIds ?? [];
    const globalSerials = data.serialNumberIds ?? [];
    if (globalLots.length > 0 && globalLots.length !== data.items.length) {
      throw new Error('lotIds must map one-to-one to transfer items; otherwise set lotId on each item');
    }
    if (globalSerials.length > 0 && globalSerials.length !== data.items.length) {
      throw new Error('serialNumberIds must map one-to-one to transfer items; otherwise set serialNumberId on each item');
    }
    const items = data.items.map((item, index) => {
      const lotId = item.lotId ?? globalLots[index];
      const serialNumberId = item.serialNumberId ?? globalSerials[index];
      return {
        ...item,
        ...(lotId ? { lotId } : {}),
        ...(serialNumberId ? { serialNumberId } : {}),
      };
    });
    const selectedLots = items.flatMap((item) => item.lotId ? [item.lotId] : []);
    const selectedSerials = items.flatMap((item) => item.serialNumberId ? [item.serialNumberId] : []);
    if (new Set(selectedLots).size !== selectedLots.length) {
      throw new Error('A lot cannot be selected more than once in one transfer');
    }
    if (new Set(selectedSerials).size !== selectedSerials.length) {
      throw new Error('A serial number cannot be selected more than once in one transfer');
    }
    if ((selectedLots.length > 0 || selectedSerials.length > 0) && data.sourceWarehouseId === data.destinationWarehouseId) {
      throw new Error('Lot and serial transfers require different source and destination warehouses');
    }
    const [lots, serials] = await Promise.all([
      Promise.all(selectedLots.map((id) => lotService.getById(id))),
      Promise.all(selectedSerials.map((id) => serialNumberService.getById(id))),
    ]);
    items.forEach((item) => {
      const lot = item.lotId ? lots.find((candidate) => candidate?.id === item.lotId) : null;
      if (item.lotId && (!lot || lot.productId !== item.productId || lot.warehouseId !== data.sourceWarehouseId)) {
        throw new Error(`Lot ${item.lotId} is not available for ${item.productName ?? item.productId} in the source warehouse`);
      }
      const serial = item.serialNumberId ? serials.find((candidate) => candidate?.id === item.serialNumberId) : null;
      if (item.serialNumberId && (!serial || serial.productId !== item.productId || serial.warehouseId !== data.sourceWarehouseId || serial.status !== 'in_stock')) {
        throw new Error(`Serial ${item.serialNumberId} is not available for ${item.productName ?? item.productId} in the source warehouse`);
      }
      if (item.serialNumberId && item.quantity !== 1) {
        throw new Error('A serial-number transfer line must have quantity 1');
      }
    });

    return this.createTransfer({ ...data, items });
  }

  async completeTransferWithLots(
    id: string,
  ): Promise<void> {
    const transfer = await this.stockTransfers.getById(id);
    if (!transfer) throw new Error('Transfer not found');
    if (transfer.status !== 'approved') throw new Error('Only approved transfers can be completed');
    const tracedItems = transfer.items.filter((item) => item.lotId || item.serialNumberId);
    if (tracedItems.length === 0) {
      await this.completeTransfer(id);
      return;
    }
    if (transfer.sourceWarehouseId === transfer.destinationWarehouseId) {
      throw new Error('Lot and serial transfers require different source and destination warehouses');
    }

    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    const preFetched = await Promise.all(
      transfer.items.map(async (item) => {
        const [src, dst] = await Promise.all([
          InventoryTransactionService.resolveStockLevelId(item.productId, transfer.sourceWarehouseId),
          InventoryTransactionService.resolveStockLevelId(item.productId, transfer.destinationWarehouseId),
        ]);
        return { item, srcLevelId: src.id, dstLevelId: dst.id };
      }),
    );
    const tracePrefetched = await Promise.all(
      tracedItems.map(async (item) => {
        const sourceLot = item.lotId ? await lotService.getById(item.lotId) : null;
        const destinationLots = item.lotId && sourceLot
          ? await lotService.getLotsByProduct(item.productId, transfer.destinationWarehouseId)
          : [];
        const destinationLot = sourceLot
          ? destinationLots.find((candidate) => candidate.lotNumber === sourceLot.lotNumber) ?? null
          : null;
        const serial = item.serialNumberId ? await serialNumberService.getById(item.serialNumberId) : null;
        return {
          item,
          sourceLot,
          destinationLot,
          destinationLotId: destinationLot?.id ?? `${item.lotId ?? item.serialNumberId}_${transfer.destinationWarehouseId}`,
          serial,
        };
      }),
    );
    await runBusinessTransaction({
      operation: async (ctx) => {
        const transferRef = ctx.docRef(COLLECTIONS.STOCK_TRANSFERS, id);
        const transferSnap = await ctx.get(transferRef);
        const stockSnapshots = await Promise.all(
          preFetched.map(async ({ item, srcLevelId, dstLevelId }) => ({
            item,
            srcRef: ctx.docRef(COLLECTIONS.STOCK_LEVELS, srcLevelId),
            dstRef: ctx.docRef(COLLECTIONS.STOCK_LEVELS, dstLevelId),
            srcSnap: await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, srcLevelId)),
            dstSnap: await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, dstLevelId)),
          })),
        );
        const sourceLotSnapshots = await Promise.all(
          tracePrefetched.map((allocation) => ctx.get(
            ctx.docRef(COLLECTIONS.STOCK_LOTS, allocation.item.lotId ?? 'unused'),
          )),
        );
        const destinationLotSnapshots = await Promise.all(
          tracePrefetched.map((allocation) => ctx.get(
            ctx.docRef(COLLECTIONS.STOCK_LOTS, allocation.destinationLotId),
          )),
        );
        const serialSnapshots = await Promise.all(
          tracePrefetched.map((allocation) => ctx.get(
            ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, allocation.item.serialNumberId ?? 'unused'),
          )),
        );
        if (transferSnap.data()?.status !== 'approved') {
          throw new Error('Only approved transfers can be completed');
        }

        for (const { item, srcSnap } of stockSnapshots) {
          const source = srcSnap.data() as StockLevel | undefined;
          if (!source) throw new Error(`Source stock level not found for product ${item.productId}`);
          const sourceQuantity = InventoryTransactionService.num(source.quantity);
          const sourceReserved = InventoryTransactionService.num(source.reservedQuantity);
          const sourceHeld = InventoryTransactionService.num(source.quarantinedQuantity) + InventoryTransactionService.num(source.blockedQuantity);
          const sourceAvailable = typeof source.availableQuantity === 'number'
            ? source.availableQuantity
            : sourceQuantity - sourceReserved - sourceHeld;
          if (sourceAvailable < item.quantity) {
            throw new Error(`Insufficient source stock for ${item.productName}: have ${sourceAvailable} available, need ${item.quantity}`);
          }
        }

        const sourceLotNext = new Map<string, { quantity: number; availableQuantity: number; lot: StockLot }>();
        const destinationLotNext = new Map<string, { quantity: number; availableQuantity: number; lot: StockLot | null }>();
        for (let index = 0; index < tracePrefetched.length; index += 1) {
          const allocation = tracePrefetched[index]!;
          const sourceLotSnap = sourceLotSnapshots[index]?.data() as StockLot | undefined;
          const destinationLotSnap = destinationLotSnapshots[index]?.data() as StockLot | undefined;
          const serial = serialSnapshots[index]?.data() as SerialNumber | undefined;
          if (allocation.item.lotId) {
            if (!sourceLotSnap) throw new Error('Source lot not found');
            if (sourceLotSnap.productId !== allocation.item.productId || sourceLotSnap.warehouseId !== transfer.sourceWarehouseId) {
              throw new Error(`Lot ${sourceLotSnap.lotNumber} is not available for transfer`);
            }
            const next = nextLotState(sourceLotSnap, 'transfer_out', allocation.item.quantity, {});
            sourceLotNext.set(allocation.item.lotId, { ...next, lot: sourceLotSnap });
            if (destinationLotSnap) {
              if (destinationLotSnap.productId !== allocation.item.productId || destinationLotSnap.warehouseId !== transfer.destinationWarehouseId) {
                throw new Error(`Destination lot ${destinationLotSnap.lotNumber} does not match the transfer`);
              }
              const destinationQuantity = destinationLotSnap.quantity + allocation.item.quantity;
              destinationLotNext.set(allocation.destinationLotId, {
                lot: destinationLotSnap,
                quantity: destinationQuantity,
                // Same invariant as the source lot next to it (and as
                // nextLotState): availability excludes the lot's reserved and
                // quarantined quantities, which the stock_levels branch below
                // already honours via `destinationHeld`.
                availableQuantity: InventoryTransactionService.availableOf({
                  quantity: destinationQuantity,
                  reservedQuantity: destinationLotSnap.reservedQuantity,
                  quarantinedQuantity: destinationLotSnap.quarantinedQuantity,
                }),
              });
            } else {
              destinationLotNext.set(allocation.destinationLotId, {
                lot: null,
                quantity: allocation.item.quantity,
                availableQuantity: allocation.item.quantity,
              });
            }
          }
          if (allocation.item.serialNumberId) {
            if (!serial || serial.productId !== allocation.item.productId || serial.warehouseId !== transfer.sourceWarehouseId || serial.status !== 'in_stock') {
              throw new Error(`Serial ${serial?.serialNumber ?? allocation.item.serialNumberId} is not available for transfer`);
            }
            if (allocation.item.quantity !== 1) {
              throw new Error('A serial-number transfer line must have quantity 1');
            }
          }
        }

        for (const { item, srcRef, dstRef, srcSnap, dstSnap } of stockSnapshots) {
          const source = srcSnap.data() as StockLevel;
          const destination = dstSnap.data() as StockLevel | undefined;
          const sourceQuantity = InventoryTransactionService.num(source.quantity);
          const sourceReserved = InventoryTransactionService.num(source.reservedQuantity);
          ctx.update(srcRef, {
            quantity: sourceQuantity - item.quantity,
            availableQuantity: InventoryTransactionService.availableOf({
              quantity: sourceQuantity - item.quantity,
              reservedQuantity: sourceReserved,
              quarantinedQuantity: source.quarantinedQuantity,
              blockedQuantity: source.blockedQuantity,
            }),
          });
          if (destination) {
            const destinationReserved = InventoryTransactionService.num(destination.reservedQuantity);
            const destinationQuantity = InventoryTransactionService.num(destination.quantity) + item.quantity;
            ctx.update(dstRef, {
              quantity: destinationQuantity,
              availableQuantity: InventoryTransactionService.availableOf({
                quantity: destinationQuantity,
                reservedQuantity: destinationReserved,
                quarantinedQuantity: destination.quarantinedQuantity,
                blockedQuantity: destination.blockedQuantity,
              }),
            });
          } else {
            ctx.set(dstRef, {
              productId: item.productId,
              warehouseId: transfer.destinationWarehouseId,
              productName: item.productName,
              productCode: '',
              quantity: item.quantity,
              reservedQuantity: 0,
              availableQuantity: item.quantity,
              quarantinedQuantity: 0,
              blockedQuantity: 0,
              minimumStockLevel: 0,
            });
          }
        }

        for (const allocation of tracePrefetched) {
          if (allocation.item.lotId) {
            const source = sourceLotNext.get(allocation.item.lotId)!;
            const destination = destinationLotNext.get(allocation.destinationLotId)!;
            ctx.update(ctx.docRef(COLLECTIONS.STOCK_LOTS, allocation.item.lotId), {
              quantity: source.quantity,
              availableQuantity: source.availableQuantity,
            });
            const destinationRef = ctx.docRef(COLLECTIONS.STOCK_LOTS, allocation.destinationLotId);
            if (destination.lot) {
              ctx.update(destinationRef, {
                quantity: destination.quantity,
                availableQuantity: destination.availableQuantity,
              });
            } else {
              const sourceFields = Object.fromEntries(
                Object.entries(source.lot).filter(([key]) => key !== 'id'),
              );
              ctx.set(destinationRef, {
                ...sourceFields,
                warehouseId: transfer.destinationWarehouseId,
                quantity: destination.quantity,
                reservedQuantity: 0,
                availableQuantity: destination.availableQuantity,
              });
            }
          }
          if (allocation.item.serialNumberId) {
            ctx.update(ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, allocation.item.serialNumberId), {
              warehouseId: transfer.destinationWarehouseId,
              status: 'in_stock',
              lastLocationChange: serverTimestamp(),
            });
          }
        }

        for (const item of transfer.items) {
          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: transfer.sourceWarehouseId,
            movementType: 'transfer_out',
            quantity: item.quantity,
            referenceType: 'stock_transfers',
            referenceId: id,
            notes: `تحويل صادر إلى ${transfer.destinationWarehouseId}`,
          });
          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: transfer.destinationWarehouseId,
            movementType: 'transfer_in',
            quantity: item.quantity,
            referenceType: 'stock_transfers',
            referenceId: id,
            notes: `تحويل وارد من ${transfer.sourceWarehouseId}`,
          });
        }

        const completedAt = Timestamp.now();
        assertNotInFuture(completedAt, 'Completion date');
        assertOnOrAfter(completedAt, transfer.createdAt, 'Completion date', 'Transfer creation date');

        ctx.update(transferRef, {
          status: 'completed',
          completedBy: ctx.userId,
          completedAt,
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'TRANSFER_COMPLETED',
        resource: COLLECTIONS.STOCK_TRANSFERS,
        resourceId: id,
        metadata: { transferId: id, items: transfer.items },
      },
    });
  }
}

export const inventoryService = new InventoryService();
