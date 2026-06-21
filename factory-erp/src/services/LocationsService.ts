import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseEntityService, type PaginatedResult } from './BaseEntityService';
import { COLLECTIONS } from '../constants/collections';
import type { Location } from '../types/firebase/locations';

export class LocationsService extends BaseEntityService<Location> {
  private static instance: LocationsService;

  private constructor() {
    super(COLLECTIONS.LOCATIONS);
  }

  static getInstance(): LocationsService {
    if (!LocationsService.instance) {
      LocationsService.instance = new LocationsService();
    }
    return LocationsService.instance;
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
