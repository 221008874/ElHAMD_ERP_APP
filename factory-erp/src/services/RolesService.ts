import { BaseEntityService, type CompanionWrite } from './BaseEntityService';
import { RolePermissionIndexService } from './RolePermissionIndexService';
import { COLLECTIONS } from '../constants/collections';
import { isRoleUsable } from '../types/firebase/roles';
import type { TransactionContext } from './TransactionContext';
import type { Permission, Role } from '../types/firebase/roles';

export interface RoleInput {
  name: string;
  description: string;
  permissions: Permission[];
}

/**
 * Roles are authorization configuration, not business records, but they are
 * governed like them:
 *
 *  - every mutation is audited (`createRole` / `updateRole` / `deactivateRole`
 *    all write an `audit_logs` entry inside the same transaction as the write,
 *    so a permission change always leaves a trail);
 *  - `isSystem` is immutable: it is what distinguishes the bootstrap roles
 *    (`owner`, `admin`) from roles an administrator may freely redefine, and
 *    letting a client flip it would let a caller promote their own role;
 *  - deactivation replaces deletion. A physical `delete` silently strips the
 *    permissions of every user holding the role, and `firestore.rules` denies
 *    it for that reason; the lifecycle ends with `isActive: false`.
 */
export class RolesService extends BaseEntityService<Role> {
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

  /** Roles a user may still be assigned: the flag is opt-out, not opt-in. */
  static isRoleUsable = isRoleUsable;

  private assertSystemFlagUnchanged(data: Record<string, unknown>): void {
    if ('isSystem' in data) {
      throw new Error('The isSystem flag cannot be changed through the roles API.');
    }
  }

  /**
   * Keep `role_permission_index` in step with the role document, in the same
   * transaction as the role write and its audit entry.
   *
   * The projection is how a caller without `roles:read` resolves
   * roleId -> permissions (the notification fanout), so it must never be a
   * transaction behind: a role edited without it would keep notifying the
   * previous permission set, and a role created without it would notify
   * nobody. Deactivation removes the projection outright, so a deactivated role
   * cannot be a notification target.
   */
  protected override async writeCompanionDocuments(
    ctx: TransactionContext,
    change: CompanionWrite<Role>,
  ): Promise<void> {
    const before = change.before ?? null;
    const usable = isRoleUsable({
      isActive: (change.data.isActive ?? before?.isActive) as boolean | undefined,
    });
    const permissions = (change.data.permissions ?? before?.permissions ?? []) as Permission[];

    if (!usable) {
      RolePermissionIndexService.remove(ctx, change.id);
      return;
    }
    RolePermissionIndexService.project(ctx, change.id, permissions);
  }

  async createRole(input: RoleInput, userId: string, userEmail: string): Promise<Role> {
    this.assertSystemFlagUnchanged(input as unknown as Record<string, unknown>);
    return this.createWithAudit(
      {
        name: input.name,
        description: input.description,
        permissions: input.permissions,
        isSystem: false,
        isActive: true,
      },
      userId,
      userEmail,
    );
  }

  async updateRole(
    id: string,
    input: RoleInput,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    this.assertSystemFlagUnchanged(input as unknown as Record<string, unknown>);
    await this.updateWithAudit(
      id,
      {
        name: input.name,
        description: input.description,
        permissions: input.permissions,
      },
      userId,
      userEmail,
    );
  }

  /**
   * Deactivate instead of delete. Holders keep their (now inert) role
   * reference, so no user is silently stripped of their permissions and the
   * role can be reactivated later.
   */
  async deactivateRole(id: string, userId: string, userEmail: string): Promise<void> {
    await this.updateWithAudit(id, { isActive: false }, userId, userEmail);
  }

  async reactivateRole(id: string, userId: string, userEmail: string): Promise<void> {
    await this.updateWithAudit(id, { isActive: true }, userId, userEmail);
  }
}

export const rolesService = RolesService.getInstance();
