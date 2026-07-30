import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Role } from '../types/firebase/roles';

export class RoleService extends BaseService<Role> {
  private static instance: RoleService;

  private constructor() {
    super(COLLECTIONS.ROLES);
  }

  static getInstance(): RoleService {
    if (!RoleService.instance) {
      RoleService.instance = new RoleService();
    }
    return RoleService.instance;
  }
}

export const roleService = RoleService.getInstance();
