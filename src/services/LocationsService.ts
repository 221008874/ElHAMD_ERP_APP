import { Permissions } from '../constants/permissions';
import { where } from 'firebase/firestore';
import { CodedMasterDataService, requireActiveReference } from './MasterDataService';
import { COLLECTIONS } from '../constants/collections';
import type { Location } from '../types/firebase/locations';
import type { TransactionContext } from './TransactionContext';

export class LocationsService extends CodedMasterDataService<Location> {
  private static instance: LocationsService;
  protected readonly entityLabel = 'Location';
  protected readonly writePermission = Permissions.LOCATIONS_WRITE;  protected readonly codeLabel = 'Location';

  private constructor() {
    super(COLLECTIONS.LOCATIONS);
  }

  static getInstance(): LocationsService {
    if (!LocationsService.instance) {
      LocationsService.instance = new LocationsService();
    }
    return LocationsService.instance;
  }

  protected override async validateCreateData(
    data: Record<string, unknown>,
    ctx: TransactionContext,
  ): Promise<void> {
    await requireActiveReference(ctx, COLLECTIONS.WAREHOUSES, data.warehouseId, 'Warehouse');
  }

  protected override async validateUpdateData(
    id: string,
    before: Location,
    after: Location,
    incoming: Record<string, unknown>,
    ctx: TransactionContext,
  ): Promise<void> {
    if (Object.prototype.hasOwnProperty.call(incoming, 'warehouseId') && incoming.warehouseId !== before.warehouseId) {
      throw new Error(`Location warehouse cannot be changed: ${id}`);
    }
    await requireActiveReference(ctx, COLLECTIONS.WAREHOUSES, after.warehouseId, 'Warehouse');
  }

  async listByWarehouse(warehouseId: string): Promise<Location[]> {
    return this.query({
      constraints: [
        where('deletedAt', '==', null),
        where('warehouseId', '==', warehouseId),
      ],
      orderByField: 'name',
    });
  }
}

export const locationsService = LocationsService.getInstance();
