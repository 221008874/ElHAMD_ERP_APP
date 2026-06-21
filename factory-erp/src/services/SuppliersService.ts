import { BaseEntityService } from './BaseEntityService';
import { COLLECTIONS } from '../constants/collections';
import type { Supplier } from '../types/firebase/suppliers';

export class SuppliersService extends BaseEntityService<Supplier> {
  private static instance: SuppliersService;

  private constructor() {
    super(COLLECTIONS.SUPPLIERS);
  }

  static getInstance(): SuppliersService {
    if (!SuppliersService.instance) {
      SuppliersService.instance = new SuppliersService();
    }
    return SuppliersService.instance;
  }
}

export const suppliersService = SuppliersService.getInstance();
