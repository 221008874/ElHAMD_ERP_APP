import { where, doc, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import { InventoryTransactionService } from './InventoryTransactionService';
import { COLLECTIONS } from '../constants/collections';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { StockMovement, StockMovementCreate } from '../types/firebase/stock_movements';
import type { StockTransfer, StockTransferCreate } from '../types/firebase/stock_transfers';
import type { InventoryMovementType, TransferStatus } from '../types/firebase/common';

export interface InventorySummary {
  totalProducts: number;
  totalItems: number;
  lowStockCount: number;
  negativeStockCount: number;
}

export interface MovementFilters {
  productId?: string;
  warehouseId?: string;
  movementType?: InventoryMovementType;
  fromDate?: Date;
  toDate?: Date;
  pageSize?: number;
  cursor?: unknown;
}

export class InventoryService {
  readonly stockLevels: BaseService<StockLevel>;
  readonly stockMovements: BaseService<StockMovement>;
  readonly stockTransfers: BaseService<StockTransfer>;

  constructor() {
    this.stockLevels = new BaseService<StockLevel>(COLLECTIONS.STOCK_LEVELS);
    this.stockMovements = new BaseService<StockMovement>(COLLECTIONS.STOCK_MOVEMENTS);
    this.stockTransfers = new BaseService<StockTransfer>(COLLECTIONS.STOCK_TRANSFERS);
  }

  async updateStockQuantity(productId: string, warehouseId: string, delta: number, productName?: string, productCode?: string): Promise<StockLevel> {
    await AuthorizationService.requirePermission('inventory:write');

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
    return {
      totalProducts: uniqueProducts.size,
      totalItems,
      lowStockCount,
      negativeStockCount,
    };
  }

  async listStockLevels(options?: {
    search?: string;
    cursor?: unknown;
    pageSize?: number;
    warehouseId?: string;
    lowStockOnly?: boolean;
  }): Promise<PaginatedResult<StockLevel>> {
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
    await AuthorizationService.requirePermission('inventory:write');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.STOCK_MOVEMENTS));
        const docData = {
          ...data,
          notes: data.notes ?? '',
          createdBy: ctx.userId,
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
    return this.stockMovements.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: filters.pageSize ?? 20,
      cursor: filters.cursor,
    });
  }

  async createTransfer(data: StockTransferCreate): Promise<StockTransfer> {
    await AuthorizationService.requirePermission('inventory:transfer');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.STOCK_TRANSFERS));
        const docData = {
          sourceWarehouseId: data.sourceWarehouseId,
          destinationWarehouseId: data.destinationWarehouseId,
          items: data.items,
          status: 'draft' as const,
          notes: data.notes,
          createdBy: ctx.userId,
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as StockTransfer;
      },
      audit: {
        action: 'TRANSFER_CREATED',
        resource: COLLECTIONS.STOCK_TRANSFERS,
        resourceId: (r) => r.id,
        metadata: { data },
      },
    });
  }

  async approveTransfer(id: string): Promise<void> {
    const transfer = await this.stockTransfers.getById(id);
    if (!transfer) throw new Error('Transfer not found');

    await AuthorizationService.requirePermission('inventory:write');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCK_TRANSFERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Transfer not found');
        if (data.status !== 'draft') throw new Error('Only draft transfers can be approved');

        ctx.update(ref, { status: 'approved', approvedBy: ctx.userId });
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

    await AuthorizationService.requirePermission('inventory:write');

    const preFetched = await Promise.all(
      transfer.items.map(async (item) => {
        const src = await InventoryTransactionService.resolveStockLevelId(item.productId, transfer.sourceWarehouseId);
        const dst = await InventoryTransactionService.resolveStockLevelId(item.productId, transfer.destinationWarehouseId);
        return { ...item, srcLevelId: src.id, dstLevelId: dst.id };
      }),
    );

    await runBusinessTransaction({
      operation: async (ctx) => {
        for (const item of preFetched) {
          const srcRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.srcLevelId);
          const srcSnap = await ctx.get(srcRef);
          const srcData = srcSnap.data();
          if (!srcData) throw new Error(`Source stock level not found for product ${item.productId}`);

          ctx.update(srcRef, {
            quantity: (srcData.quantity as number) - item.quantity,
            availableQuantity: (srcData.availableQuantity as number) - item.quantity,
          });

          await InventoryTransactionService.ensureAndUpdateStock(
            ctx, item.dstLevelId, item.productId, transfer.destinationWarehouseId,
            item.quantity, item.productName,
          );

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

  async cancelTransfer(id: string): Promise<void> {
    const transfer = await this.stockTransfers.getById(id);
    if (!transfer) throw new Error('Transfer not found');
    if (transfer.status === 'completed') throw new Error('Cannot cancel completed transfer');

    await AuthorizationService.requirePermission('inventory:write');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.STOCK_TRANSFERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data();
        if (!data) throw new Error('Transfer not found');

        ctx.update(ref, { status: 'cancelled' });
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
  }): Promise<PaginatedResult<StockTransfer>> {
    const constraints: QueryConstraint[] = [];
    if (options?.status) {
      constraints.push(where('status', '==', options.status));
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
    await AuthorizationService.requirePermission('inventory:write');

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, warehouseId);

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
            minimumStockLevel: 0,
          });
        } else {
          ctx.update(ref, {
            quantity: newQuantity,
            availableQuantity: (data.availableQuantity as number) + delta,
          });
        }

        InventoryTransactionService.createMovement(ctx, {
          productId,
          warehouseId,
          movementType: 'adjustment',
          quantity: delta,
          referenceType: 'stock_adjustment',
          referenceId: `ADJ-${Date.now()}`,
          notes: `Adjustment reason: ${reason}${notes ? `. ${notes}` : ''}`,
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

  async getMovementsByProduct(productId: string, max = 50): Promise<StockMovement[]> {
    return this.stockMovements.query({
      constraints: [where('productId', '==', productId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: max,
    });
  }
}

export const inventoryService = new InventoryService();
