import { Permissions } from '../constants/permissions';
import { where } from 'firebase/firestore';
import { CodedMasterDataService } from './MasterDataService';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Warehouse } from '../types/firebase/warehouses';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { PurchaseOrder } from '../types/firebase/purchase_orders';
import type { ProductionOrder } from '../types/firebase/production_orders';
import { AuthorizationService } from './AuthorizationService';
import { OPEN_PO_STATUSES } from './openOrderStatuses';
import { ProductionService } from './ProductionService';

export class WarehousesService extends CodedMasterDataService<Warehouse> {
  private static instance: WarehousesService;
  protected readonly entityLabel = 'Warehouse';
  protected readonly writePermission = Permissions.WAREHOUSES_WRITE;  protected readonly codeLabel = 'Warehouse';
  private stockLevels = new BaseService<StockLevel>(COLLECTIONS.STOCK_LEVELS);

  private constructor() {
    super(COLLECTIONS.WAREHOUSES);
  }

  static getInstance(): WarehousesService {
    if (!WarehousesService.instance) {
      WarehousesService.instance = new WarehousesService();
    }
    return WarehousesService.instance;
  }

  override async softDeleteWithAudit(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.WAREHOUSES_WRITE);
    const warehouse = await this.getById(id);
    if (!warehouse) throw new Error('المستودع غير موجود');
    const levels = await this.stockLevels.query({ constraints: [where('warehouseId', '==', id)], limitCount: 1 });
    if (levels.length > 0) {
      throw new Error(`لا يمكن حذف المستودع "${warehouse.name}" لأنه يحتوي على أرصدة مخزنية`);
    }
    // Zones/bins are the warehouse's physical layout: deleting the warehouse
    // would orphan them (and their bin balances) with no parent to resolve.
    const zones = new BaseService(COLLECTIONS.WAREHOUSE_ZONES);
    const zoneRows = await zones.query({ constraints: [where('warehouseId', '==', id)], limitCount: 1 });
    if (zoneRows.length > 0) {
      throw new Error(`لا يمكن حذف المستودع "${warehouse.name}" لأنه يحتوي على مناطق وأماكن تخزين`);
    }
    const transfers = new BaseService<StockLevel>(COLLECTIONS.STOCK_TRANSFERS) as unknown as BaseService<{ id: string; status: string; sourceWarehouseId: string; destinationWarehouseId: string }>;
    // Read WITHOUT a pre-limit. `limitCount: 10` used to cap the read before the
    // client-side warehouse filter, so a transfer involving this warehouse could
    // sit past the first ten open transfers and be missed entirely. Open
    // transfers are a small, self-draining set, so the full read is bounded in
    // practice and correct in every case.
    const openTransfers = await transfers.query({ constraints: [where('status', 'in', ['draft', 'approved'])] });
    // Filter client-side for this warehouse ( Firestore cannot OR across two fields )
    const hasOpen = (openTransfers as unknown as Array<{ sourceWarehouseId: string; destinationWarehouseId: string }>).some(
      (t) => t.sourceWarehouseId === id || t.destinationWarehouseId === id,
    );
    if (hasOpen) {
      throw new Error(`لا يمكن حذف المستودع "${warehouse.name}" لأنه مرتبط بتحويلات مخزنية مفتوحة`);
    }

    // Open purchase orders and production orders still point at this warehouse:
    // goods must be received into it and material drawn from it, so deleting it
    // would strand them. Single-equality reads with a client-side status filter
    // (the `(warehouseId, status)` composites are not deployed, and a pre-limit
    // before the filter is the same correctness bug the transfers check had).
    const purchaseOrders = new BaseService<PurchaseOrder>(COLLECTIONS.PURCHASE_ORDERS);
    const poRows = await purchaseOrders.query({ constraints: [where('warehouseId', '==', id)] });
    const openPoStatuses = new Set<string>(OPEN_PO_STATUSES as readonly string[]);
    if (poRows.some((po) => openPoStatuses.has(po.status))) {
      throw new Error(`لا يمكن حذف المستودع "${warehouse.name}" لأنه مرتبط بأوامر شراء مفتوحة`);
    }

    const productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
    const prodRows = await productionOrders.query({ constraints: [where('warehouseId', '==', id)] });
    const openProdStatuses = new Set<string>(ProductionService.OPEN_ORDER_STATUSES as readonly string[]);
    if (prodRows.some((o) => openProdStatuses.has(o.status))) {
      throw new Error(`لا يمكن حذف المستودع "${warehouse.name}" لأنه مرتبط بأوامر إنتاج مفتوحة`);
    }

    await super.softDeleteWithAudit(id, userId, userEmail);
  }
}

export const warehousesService = WarehousesService.getInstance();
