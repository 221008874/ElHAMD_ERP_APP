import { serverTimestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { TransactionContext } from './TransactionContext';
import type { Permission, RolePermissionIndex } from '../types/firebase/roles';

/**
 * Reader/writer for the `role_permission_index` projection.
 *
 * Read path: any authenticated client (the rules allow it) resolves
 * roleId -> permissions for notification targeting without being able to read
 * the `roles` catalogue itself.
 *
 * Write path: the statics below are called from INSIDE the same transaction
 * that writes the role document (`RolesService`), so a role and its projection
 * can never disagree: no role without a projection, no projection for a role
 * that is not there.
 */
export class RolePermissionIndexService extends BaseService<RolePermissionIndex> {
  private static instance: RolePermissionIndexService;

  private constructor() {
    super(COLLECTIONS.ROLE_PERMISSION_INDEX);
  }

  static getInstance(): RolePermissionIndexService {
    if (!RolePermissionIndexService.instance) {
      RolePermissionIndexService.instance = new RolePermissionIndexService();
    }
    return RolePermissionIndexService.instance;
  }

  async getPermissionIndex(): Promise<RolePermissionIndex[]> {
    return this.getAll();
  }

  static project(ctx: TransactionContext, roleId: string, permissions: Permission[]): void {
    ctx.set(ctx.docRef(COLLECTIONS.ROLE_PERMISSION_INDEX, roleId), {
      roleId,
      permissions: [...permissions],
      updatedAt: serverTimestamp(),
    });
  }

  static remove(ctx: TransactionContext, roleId: string): void {
    ctx.delete(ctx.docRef(COLLECTIONS.ROLE_PERMISSION_INDEX, roleId));
  }
}

export const rolePermissionIndexService = RolePermissionIndexService.getInstance();
