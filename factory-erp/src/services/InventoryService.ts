import { where, doc, serverTimestamp, Timestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { settingsService } from './SettingsService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { notifyUsers } from './NotificationFanout';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { Product } from '../types/firebase/products';
import type { StockBinBalance, StockBinBalanceListParams } from '../types/firebase/stock_bin_balances';
import type { Stocktake, StocktakeCreate, StocktakeCount } from '../types/firebase/stocktakes';
import type { WarehouseBin } from '../types/firebase/warehouse_bins';
import type { StockMovement, StockMovementCreate } from '../types/firebase/stock_movements';
import type { StockTransfer, StockTransferCreate } from '../types/firebase/stock_transfers';
import type { StockLot, StockLotCreate } from '../types/firebase/stock_lots';
import type { SerialNumber, SerialNumberCreate } from '../types/firebase/serial_numbers';
import type { GoodsReceipt } from '../types/firebase/goods_receipts';
import type { InventoryMovementType, TransferStatus } from '../types/firebase/common';
import { lotService, LotService } from './LotService';
import { serialNumberService } from './SerialNumberService';

export interface InventorySummary {
  totalProducts: number;
  totalItems: number;
  lowStockCount: number;
  negativeStockCount: number;
  cycleDueCount: number;
  cycleOverdueCount: number;
}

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

  async getLowStock(): Promise<StockLevel[]> {
    const withThreshold = await this.stockLevels.getAll();
    return withThreshold.filter((s) => s.quantity <= s.minimumStockLevel);
  }

  async getNegativeStock(): Promise<StockLevel[]> {
    return this.stockLevels.query({
      constraints: [where('quantity', '<', 0)],
    });
  }

  async getStockSummary(): Promise<InventorySummary> {
    const allLevels = await this.stockLevels.getAll();
    const uniqueProducts = new Set(allLevels.map((l) => l.productId));
    const totalItems = allLevels.reduce((sum, l) => sum + l.quantity, 0);
    const lowStockCount = allLevels.filter((l) => l.quantity <= l.minimumStockLevel).length;
    const negativeStockCount = allLevels.filter((l) => l.quantity < 0).length;
    const dueCounts = await this.getDueCycleCounts().catch(() => []);
    return {
      totalProducts: uniqueProducts.size,
      totalItems,
      lowStockCount,
      negativeStockCount,
      cycleDueCount: dueCounts.length,
      cycleOverdueCount: dueCounts.filter((d) => d.overdue).length,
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
    // (inequality across two fields), so the low-stock view filters client-side.
    if (options?.lowStockOnly) {
      const search = options.search?.trim().toLowerCase();
      let result = (await this.stockLevels.getAll()).filter((s) => s.quantity <= s.minimumStockLevel);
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
      return { data: result, hasMore: false };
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

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(data.productId, data.warehouseId);

    return runBusinessTransaction({
      operation: async (ctx) => {
        // A manual movement must affect stock, otherwise the ledger records
        // activity the stock levels never reflect. The movement's signed
        // quantity (negative for out/transfer_out) is applied to the level.
        await InventoryTransactionService.ensureAndUpdateStock(
          ctx, stockLevelId, data.productId, data.warehouseId,
          data.quantity,
        );

        const ref = doc(ctx.collectionRef(COLLECTIONS.STOCK_MOVEMENTS));
        const docData = {
          ...data,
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

    // Issued OUTSIDE the batch — same pattern as GR `grNumber` / PO `poNumber`:
    // the counter runs in its own transaction (gaps on retry are acceptable,
    // uniqueness is guaranteed). `ST` is taken by stocktakes, so transfers use `TRF`.
    const transferNumber = await documentNumberService.next('TRF');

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

    const preFetched = await Promise.all(
      transfer.items.map(async (item) => {
        const src = await InventoryTransactionService.resolveStockLevelId(item.productId, transfer.sourceWarehouseId);
        const dst = await InventoryTransactionService.resolveStockLevelId(item.productId, transfer.destinationWarehouseId);
        return { ...item, srcLevelId: src.id, dstLevelId: dst.id };
      }),
    );

    await runBusinessTransaction({
      operation: async (ctx) => {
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
              availableQuantity: (srcQuantity - item.quantity) - srcReserved - srcHeld,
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
              const dstHeld = InventoryTransactionService.num(dstData.quarantinedQuantity) + InventoryTransactionService.num(dstData.blockedQuantity);
              const newQuantity = dstQuantity + item.quantity;
              if (!allowNegativeStock && newQuantity < 0) {
                throw new Error(
                  `Stock quantity cannot be negative for product ${item.productName}. Current: ${dstData.quantity}, delta: ${item.quantity}`
                );
              }
              ctx.update(dstRef, { quantity: newQuantity, availableQuantity: newQuantity - dstReserved - dstHeld });
            }
          }

          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: transfer.sourceWarehouseId,
            movementType: 'transfer_out',
            quantity: item.quantity,
            referenceType: 'stock_transfers',
            referenceId: id,
            notes: `Transfer OUT to ${transfer.destinationWarehouseId}`,
          });

          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: transfer.destinationWarehouseId,
            movementType: 'transfer_in',
            quantity: item.quantity,
            referenceType: 'stock_transfers',
            referenceId: id,
            notes: `Transfer IN from ${transfer.sourceWarehouseId}`,
          });
        }

        ctx.update(ctx.docRef(COLLECTIONS.STOCK_TRANSFERS, id), {
          status: 'completed',
          completedBy: ctx.userId,
          completedAt: serverTimestamp(),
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
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, warehouseId);

    const adjustmentRef = await documentNumberService.next('ADJ');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
        const snap = await ctx.get(ref);
        const data = snap.data();

        const oldQuantity = data ? (data.quantity as number) : 0;
        const delta = newQuantity - oldQuantity;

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
          // rather than letting the update write NaN.
          const oldAvailable =
            typeof data.availableQuantity === 'number' && Number.isFinite(data.availableQuantity)
              ? (data.availableQuantity as number)
              : oldQuantity - reservedQuantity - heldQuantity;
          ctx.update(ref, {
            quantity: newQuantity,
            availableQuantity: oldAvailable + delta,
          });
        }

        InventoryTransactionService.createMovement(ctx, {
          productId,
          warehouseId,
          movementType: 'adjustment',
          quantity: delta,
          referenceType: 'stock_adjustment',
          referenceId: adjustmentRef,
          notes: `Adjustment reason: ${reason}${notes ? `. ${notes}` : ''}`,
          oldQuantity,
          newQuantity,
        });

        return { stockLevelId, oldQuantity };
      },
      audit: {
        action: 'STOCK_ADJUSTED',
        resource: COLLECTIONS.STOCK_LEVELS,
        resourceId: (r: { stockLevelId: string; oldQuantity: number }) => r.stockLevelId,
        metadata: (r: { stockLevelId: string; oldQuantity: number }) => ({ productId, warehouseId, oldQuantity: r.oldQuantity, newQuantity, reason, notes }),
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

  /** Putaway: add quantity to a receivable bin, enforcing bin capacity. */
  async putawayToBin(productId: string, warehouseId: string, binId: string, quantity: number): Promise<void> {
    if (!(quantity > 0)) throw new Error('Putaway quantity must be positive');
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
    const bin = await this.requireReceivableBin(binId, warehouseId);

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

  /** Pick: remove quantity from a pickable bin (never below zero). */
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
    const authCtx = await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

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

        for (const { line, stockLevelId, level, countedQty, currentQty, variance, reservedNow, heldNow } of adjustments) {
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
              availableQuantity: countedQty - reservedNow - heldNow,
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
            notes: `Stocktake ${data.takeNumber}: counted ${countedQty} vs current ${currentQty}`,
            oldQuantity: currentQty,
            newQuantity: countedQty,
          });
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
    await notifyUsers({
      userIds: take.createdBy ? [take.createdBy] : [],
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
    if (!value) return null;
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'object') {
      const o = value as { toMillis?: () => number; toDate?: () => Date; seconds?: number };
      if (typeof o.toMillis === 'function') return o.toMillis();
      if (typeof o.toDate === 'function') return o.toDate().getTime();
      if (typeof o.seconds === 'number') return o.seconds * 1000;
    }
    return null;
  }

  /**
   * Due/overdue blind counts per product/warehouse. Never-counted levels are
   * due immediately (but only overdue past 2× frequency). Frequencies come
   * from GeneralSettings.cycleCountDays with A:30/B:90/C:180 defaults.
   */
  async getDueCycleCounts(
    warehouseId?: string,
    asOf: Date = new Date(),
  ): Promise<CycleCountDue[]> {
    const [levels, settings] = await Promise.all([
      warehouseId ? this.getStockLevelsByWarehouse(warehouseId) : this.stockLevels.getAll(),
      settingsService.getGeneralSettings(),
    ]);
    const products = new BaseService<Product>(COLLECTIONS.PRODUCTS);
    const classByProduct = new Map<string, 'A' | 'B' | 'C'>();
    await Promise.all([...new Set(levels.map((l) => l.productId))].map(async (pid) => {
      const product = await products.getById(pid).catch(() => null);
      const cls = product?.abcClass;
      classByProduct.set(pid, cls === 'A' || cls === 'B' || cls === 'C' ? cls : 'C');
    }));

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
      notes: `Auto-generated cycle count (${firstLines.length} due lines)`,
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

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Lot not found');

        const lotNumber = data.lotNumber as string;
        const reservedQuantity = (data.reservedQuantity as number) ?? 0;
        let newQuantity = data.quantity as number;
        let availableQuantity = data.availableQuantity as number;
        let overridden = false;

        if (movementType === 'in' || movementType === 'transfer_in') {
          newQuantity += quantity;
          availableQuantity += quantity;
        } else if (movementType === 'out' || movementType === 'transfer_out') {
          if (quantity > 0) {
            overridden = LotService.assertLotPickable(
              {
                lotNumber,
                status: data.status as StockLot['status'],
                qualityStatus: data.qualityStatus as StockLot['qualityStatus'],
                expiryDate: data.expiryDate as StockLot['expiryDate'],
              },
              opts,
            ).overridden;
          }
          if (availableQuantity < quantity) {
            throw new Error(`Insufficient available quantity in lot ${lotNumber}. Available: ${availableQuantity}, Requested: ${quantity}`);
          }
          newQuantity -= quantity;
          availableQuantity -= quantity;
        } else if (movementType === 'adjustment') {
          newQuantity += quantity;
          availableQuantity = newQuantity - reservedQuantity;
        }

        ctx.update(ref, { quantity: newQuantity, availableQuantity });

        InventoryTransactionService.createMovement(ctx, {
          productId,
          warehouseId,
          movementType,
          quantity,
          referenceType: referenceType || 'lot_adjustment',
          referenceId: referenceId || lotId,
          notes: notes || `Lot ${lotNumber} ${movementType}`,
        });

        if (overridden) {
          ctx.addAuditEntry('LOT_ISSUE_OVERRIDE', COLLECTIONS.STOCK_LOTS, lotId, {
            lotNumber,
            movementType,
            quantity,
            overrideReason: opts.overrideReason!.trim(),
          });
        }

        return { lotId, lotNumber };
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

    const existingLot = await lotService.getLotByNumber(data.lotNumber);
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

        if (existingLot) {
          lotId = existingLot.id;
          const ref = ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId);
          const snap = await ctx.get(ref);
          const lotData = snap.data();
          if (!lotData) throw new Error('Lot not found');
          lotNumber = lotData.lotNumber as string;
          ctx.update(ref, {
            quantity: (lotData.quantity as number) + data.quantity,
            availableQuantity: (lotData.availableQuantity as number) + data.quantity,
          });
        } else {
          lotId = doc(ctx.collectionRef(COLLECTIONS.STOCK_LOTS)).id;
          ctx.set(ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId), {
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
    for (const pick of picks) {
      await this.createLotMovement(
        pick.lotId,
        'out',
        pick.take,
        productId,
        warehouseId,
        referenceType,
        referenceId,
        notes || `FEFO consumption from lot ${pick.lotNumber}`,
      );
    }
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

    const transfer = await this.createTransfer(data);

    if (data.lotIds && data.lotIds.length > 0) {
      for (const lotId of data.lotIds) {
        await this.createLotMovement(
          lotId,
          'transfer_out',
          0,
          transfer.items[0]?.productId || '',
          data.sourceWarehouseId,
          'stock_transfers',
          transfer.id,
          `Transfer OUT to ${data.destinationWarehouseId}`,
        );
      }
    }

    return transfer;
  }

  async completeTransferWithLots(
    id: string,
  ): Promise<void> {
    await this.completeTransfer(id);
  }
}

export const inventoryService = new InventoryService();
