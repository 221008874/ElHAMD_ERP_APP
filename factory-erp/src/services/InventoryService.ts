import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuditService } from './AuditService';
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

  async getOrCreateStockLevel(productId: string, warehouseId: string, productName?: string, productCode?: string): Promise<StockLevel> {
    const results = await this.stockLevels.query({
      constraints: [
        where('productId', '==', productId),
        where('warehouseId', '==', warehouseId),
      ],
      limitCount: 1,
    });
    if (results.length > 0) return results[0]!;
    return this.stockLevels.create({
      productId,
      warehouseId,
      productName: productName ?? '',
      productCode: productCode ?? '',
      quantity: 0,
      reservedQuantity: 0,
      availableQuantity: 0,
      minimumStockLevel: 0,
    });
  }

  async updateStockQuantity(productId: string, warehouseId: string, delta: number, productName?: string, productCode?: string): Promise<StockLevel> {
    const level = await this.getOrCreateStockLevel(productId, warehouseId, productName, productCode);
    const newQuantity = level.quantity + delta;
    const newAvailable = level.availableQuantity + delta;
    await this.stockLevels.update(level.id, {
      quantity: newQuantity,
      availableQuantity: newAvailable,
    } as Partial<StockLevel>);
    return this.stockLevels.getById(level.id) as Promise<StockLevel>;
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

  async createMovement(data: StockMovementCreate, userId: string, userEmail: string): Promise<StockMovement> {
    const movement = await this.stockMovements.create({
      ...data,
      notes: data.notes ?? '',
      createdBy: userId,
    });
    await AuditService.log({
      action: 'CREATE_MOVEMENT',
      resource: COLLECTIONS.STOCK_MOVEMENTS,
      resourceId: movement.id,
      userId,
      userEmail,
      details: { data },
    });
    return movement;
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

  async createTransfer(data: StockTransferCreate, userId: string, userEmail: string): Promise<StockTransfer> {
    const transfer = await this.stockTransfers.create({
      sourceWarehouseId: data.sourceWarehouseId,
      destinationWarehouseId: data.destinationWarehouseId,
      items: data.items,
      status: 'draft',
      notes: data.notes,
      createdBy: userId,
    });
    await AuditService.log({
      action: 'TRANSFER_CREATED',
      resource: COLLECTIONS.STOCK_TRANSFERS,
      resourceId: transfer.id,
      userId,
      userEmail,
      details: { data },
    });
    return transfer;
  }

  async approveTransfer(id: string, userId: string, userEmail: string): Promise<void> {
    const transfer = await this.stockTransfers.getById(id);
    if (!transfer) throw new Error('Transfer not found');
    if (transfer.status !== 'draft') throw new Error('Only draft transfers can be approved');

    await this.stockTransfers.update(id, {
      status: 'approved',
      approvedBy: userId,
    } as Partial<StockTransfer>);

    await AuditService.log({
      action: 'TRANSFER_APPROVED',
      resource: COLLECTIONS.STOCK_TRANSFERS,
      resourceId: id,
      userId,
      userEmail,
      details: { transferId: id },
    });
  }

  async completeTransfer(id: string, userId: string, userEmail: string): Promise<void> {
    const transfer = await this.stockTransfers.getById(id);
    if (!transfer) throw new Error('Transfer not found');
    if (transfer.status !== 'approved') throw new Error('Only approved transfers can be completed');

    for (const item of transfer.items) {
      await this.createMovement({
        productId: item.productId,
        warehouseId: transfer.sourceWarehouseId,
        movementType: 'transfer_out',
        quantity: item.quantity,
        referenceType: 'stock_transfers',
        referenceId: id,
        notes: `Transfer OUT to ${transfer.destinationWarehouseId}`,
      }, userId, userEmail);

      await this.createMovement({
        productId: item.productId,
        warehouseId: transfer.destinationWarehouseId,
        movementType: 'transfer_in',
        quantity: item.quantity,
        referenceType: 'stock_transfers',
        referenceId: id,
        notes: `Transfer IN from ${transfer.sourceWarehouseId}`,
      }, userId, userEmail);

      await this.updateStockQuantity(item.productId, transfer.sourceWarehouseId, -item.quantity, item.productName);
      await this.updateStockQuantity(item.productId, transfer.destinationWarehouseId, item.quantity, item.productName);
    }

    await this.stockTransfers.update(id, {
      status: 'completed',
      completedBy: userId,
    } as Partial<StockTransfer>);

    await AuditService.log({
      action: 'TRANSFER_COMPLETED',
      resource: COLLECTIONS.STOCK_TRANSFERS,
      resourceId: id,
      userId,
      userEmail,
      details: { transferId: id, items: transfer.items },
    });
  }

  async cancelTransfer(id: string, userId: string, userEmail: string): Promise<void> {
    const transfer = await this.stockTransfers.getById(id);
    if (!transfer) throw new Error('Transfer not found');
    if (transfer.status === 'completed') throw new Error('Cannot cancel completed transfer');

    await this.stockTransfers.update(id, {
      status: 'cancelled',
    } as Partial<StockTransfer>);

    await AuditService.log({
      action: 'TRANSFER_CANCELLED',
      resource: COLLECTIONS.STOCK_TRANSFERS,
      resourceId: id,
      userId,
      userEmail,
      details: { transferId: id },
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
    userId: string,
    userEmail: string,
    notes?: string,
    productName?: string,
    productCode?: string,
  ): Promise<void> {
    const level = await this.getOrCreateStockLevel(productId, warehouseId, productName, productCode);
    const delta = newQuantity - level.quantity;

    await this.stockLevels.update(level.id, {
      quantity: newQuantity,
      availableQuantity: level.availableQuantity + delta,
    } as Partial<StockLevel>);

    await this.createMovement({
      productId,
      warehouseId,
      movementType: 'adjustment',
      quantity: delta,
      referenceType: 'stock_adjustment',
      referenceId: `ADJ-${Date.now()}`,
      notes: `Adjustment reason: ${reason}${notes ? `. ${notes}` : ''}`,
    }, userId, userEmail);

    await AuditService.log({
      action: 'STOCK_ADJUSTED',
      resource: COLLECTIONS.STOCK_LEVELS,
      resourceId: level.id,
      userId,
      userEmail,
      details: { productId, warehouseId, oldQuantity: level.quantity, newQuantity, reason, notes },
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
