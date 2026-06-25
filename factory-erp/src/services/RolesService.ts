import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Role } from '../types/firebase/roles';

export class RolesService extends BaseService<Role> {
  private static instance: RolesService;

  private constructor() {
    super(COLLECTIONS.ROLES);
  }

  static getInstance(): RolesService {
    if (!RolesService.instance) {
      RolesService.instance = new RolesService();
    }
    return RolesService.instance;
  }

  async getAllRoles(): Promise<Role[]> {
    return this.getAll();
  }
}

export const rolesService = RolesService.getInstance();
