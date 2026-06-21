import { BaseEntityService } from './BaseEntityService';
import { COLLECTIONS } from '../constants/collections';
import type { Warehouse } from '../types/firebase/warehouses';

export class WarehousesService extends BaseEntityService<Warehouse> {
  private static instance: WarehousesService;

  private constructor() {
    super(COLLECTIONS.WAREHOUSES);
  }

  static getInstance(): WarehousesService {
    if (!WarehousesService.instance) {
      WarehousesService.instance = new WarehousesService();
    }
    return WarehousesService.instance;
  }
}

export const warehousesService = WarehousesService.getInstance();
