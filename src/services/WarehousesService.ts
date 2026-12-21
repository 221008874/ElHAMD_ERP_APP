import { Permissions } from '../constants/permissions';
import { where } from 'firebase/firestore';
import { CodedMasterDataService } from './MasterDataService';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Warehouse } from '../types/firebase/warehouses';
import type { StockLevel } from '../types/firebase/stock_levels';
import { AuthorizationService } from './AuthorizationService';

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
    const transfers = new BaseService<StockLevel>(COLLECTIONS.STOCK_TRANSFERS) as unknown as BaseService<{ id: string; status: string; sourceWarehouseId: string; destinationWarehouseId: string }>;
    const openTransfers = await transfers.query({ constraints: [where('status', 'in', ['draft', 'approved'])], limitCount: 10 });
    // Filter client-side for this warehouse ( Firestore cannot OR across two fields )
    const hasOpen = (openTransfers as unknown as Array<{ sourceWarehouseId: string; destinationWarehouseId: string }>).some(
      (t) => t.sourceWarehouseId === id || t.destinationWarehouseId === id,
    );
    if (hasOpen) {
      throw new Error(`لا يمكن حذف المستودع "${warehouse.name}" لأنه مرتبط بتحويلات مخزنية مفتوحة`);
    }
    await super.softDeleteWithAudit(id, userId, userEmail);
  }
}

export const warehousesService = WarehousesService.getInstance();
