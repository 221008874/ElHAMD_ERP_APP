import { where } from 'firebase/firestore';
import { BaseEntityService, type CompanionWrite } from './BaseEntityService';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { RolePermissionIndexService } from './RolePermissionIndexService';
import { COLLECTIONS } from '../constants/collections';
import { isRoleUsable } from '../types/firebase/roles';
import { Permissions } from '../constants/permissions';
import type { TransactionContext } from './TransactionContext';
import type { Permission, Role } from '../types/firebase/roles';
import type { User } from '../types/firebase/users';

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
 *
 * PHASE 3 — three server-side invariants that were previously UI-only or
 * absent. Each mirrors an invariant the Firestore rules already enforce, so no
 * new restriction is invented here; the rules remain the client-write boundary
 * and this service is the defence that survives a rules-deploy regression.
 *
 *  1. every mutation requires `roles:write` (AuthorizationService);
 *  2. a system role is not reconfigured or deactivated — `isSystem` marks the
 *     seeded bootstrap roles, and RolesPage has always hidden edit/deactivate
 *     for them. Reactivation is the one exception, so a system role that is
 *     already inactive can be recovered rather than stranded;
 *  3. a mutation may not leave zero active users holding effective
 *     `roles:write` (the last-authority floor).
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
    // Whole-table by design (role picker + permission editor); the bound is
    // structural — see READ_SCOPE_REGISTRY['role-administration-table'].
    return this.getAll({ readScope: 'role-administration-table' });
  }

  /** Roles a user may still be assigned: the flag is opt-out, not opt-in. */
  static isRoleUsable = isRoleUsable;

  private assertSystemFlagUnchanged(data: Record<string, unknown>): void {
    if ('isSystem' in data) {
      throw new Error('The isSystem flag cannot be changed through the roles API.');
    }
  }

  // ── Phase 3 guards ─────────────────────────────────────────────────────────

  /**
   * A caller must already hold `roles:write` to mutate a role. This is the
   * service-layer gate the rest of the codebase already uses (see
   * PaymentService, ProcurementService, SalesService, …); RolesService was the
   * one write-capable service without it, which made a rules-deploy regression
   * equivalent to unrestricted role minting.
   */
  private async assertCanWriteRoles(): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ROLES_WRITE);
  }

  /**
   * `isSystem` roles are the seeded bootstrap roles. The application already
   * treats them as not-redefinable — RolesPage renders no edit or deactivate
   * action for them — so the invariant is enforced here rather than left to a
   * hidden button. `reactivating` is deliberately permitted: it restores a role
   * the application itself seeded and cannot grant new authority that the
   * seeded permission set did not already contain.
   */
  private async assertNotSystemRole(id: string, action: string): Promise<Role> {
    const role = await this.getById(id);
    if (!role) {
      throw new Error(`Role '${id}' not found`);
    }
    if (role.isSystem === true) {
      throw new Error(
        `Cannot ${action} the system role "${role.name || id}". System roles are part of the application bootstrap and are not reconfigured here.`,
      );
    }
    return role;
  }

  /**
   * Non-deleted application users.
   *
   * `isActive` is filtered in the browser rather than with a `where()` clause:
   * pairing `where('isActive','==',true)` with `where('deletedAt','==',null)`
   * needs a `(isActive, deletedAt)` composite that is not deployed for this
   * collection, and the same reasoning is documented in referencePicker /
   * BaseEntityService. This is the authoritative `users` collection — never the
   * `role_permission_index` projection, which is a notification-targeting cache
   * and is not trusted here.
   */
  private async readProvisionedUsers(): Promise<User[]> {
    const reader = new BaseService<User>(COLLECTIONS.USERS);
    return reader.query({ constraints: [where('deletedAt', '==', null)] });
  }

  /**
   * The last `roles:write` holder floor.
   *
   * Invariant: a successful role mutation must not REMOVE the last effective
   * `roles:write` authority. Effective permissions are resolved the way the
   * three enforcement layers resolve them — `users.isActive` -> `users.roleId`
   * -> `roles/{roleId}` (`isActive` and `permissions`) — with the `owner` claim
   * short-circuit, which confers every permission without consulting a role
   * document and is therefore counted as a holder. No role NAME is used
   * anywhere in this computation.
   *
   * Framed as "must not drop from >=1 to 0" rather than "must be >0 after".
   * The absolute form would deadlock administration permanently in a deployment
   * that had already lost its last `roles:write` holder: every subsequent role
   * mutation would be refused, including the very edit that would restore it.
   * This floor exists to stop the zero state being CREATED, not to freeze a
   * system that is already in it.
   *
   * An `owner` holder legitimately satisfies the floor: owner can rewrite any
   * role document except the one literally named `owner`, so the authority is
   * always recoverable. The floor therefore bites in deployments with no active
   * owner, which is precisely the case where the mistake would be
   * unrecoverable.
   *
   * Concurrency: this is a READ-then-WRITE check, not an atomic one. Two
   * administrators mutating DIFFERENT roles concurrently can both pass the check
   * and together remove the last two authorities. Firestore transactions cannot
   * close this, because the client SDK supports no queries inside a transaction
   * (so the check cannot read "every role that grants roles:write"
   * transactionally) and the two transactions write disjoint documents, so they
   * never conflict. Documented rather than papered over; the identical caveat is
   * mirrored on the sibling floor in `UsersService.assertAnOwnerRemains`
   * (`src/services/UsersService.ts`), which cites the same missing
   * `TransactionContext.query()`.
   */
  private async assertRolesWriteAuthorityRemains(
    before: Role[],
    after: Role[],
  ): Promise<void> {
    const countHolders = async (roles: Role[]): Promise<number> => {
      const granting = new Set<string>();
      for (const role of roles) {
        if (isRoleUsable(role) && (role.permissions ?? []).includes(Permissions.ROLES_WRITE)) {
          granting.add(role.id);
        }
      }
      const users = await this.readProvisionedUsers();
      return users.filter(
        (u) =>
          u.deletedAt == null
          && u.isActive === true
          && (u.roleId === 'owner' || granting.has(u.roleId)),
      ).length;
    };

    const beforeCount = await countHolders(before);
    if (beforeCount === 0) return;

    const afterCount = await countHolders(after);
    if (afterCount === 0) {
      throw new Error(
        'This change would remove the last active account able to manage roles. '
        + 'Assign roles:write to another active account first.',
      );
    }
  }

  /**
   * Targeted cache invalidation for the users whose effective permissions just
   * changed: exactly the holders of the role that was mutated. A role mutation
   * cannot affect anyone else, so this is precise rather than a global flush.
   */
  private async invalidateHoldersOf(roleId: string): Promise<void> {
    const users = await this.readProvisionedUsers();
    for (const u of users) {
      if (u.roleId === roleId) {
        AuthorizationService.invalidateCache(u.id);
      }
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
    // Awaited: `project()` now READS the existing projection before writing it, so
    // its `createdAt` can be preserved. A floating call would let the transaction
    // commit before that read resolved.
    await RolePermissionIndexService.project(ctx, change.id, permissions);
  }

  async createRole(input: RoleInput, userId: string, userEmail: string): Promise<Role> {
    await this.assertCanWriteRoles();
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
    await this.assertCanWriteRoles();
    this.assertSystemFlagUnchanged(input as unknown as Record<string, unknown>);
    const role = await this.assertNotSystemRole(id, 'reconfigure');

    // The floor runs against the role set as it WILL be, so widening a role is
    // unrestricted while narrowing the last roles:write authority is refused.
    // This read MUST be complete: a truncated set would let the last authority be
    // narrowed away without the check seeing it (scope: role-administration-table).
    const all = await this.getAll({ readScope: 'role-administration-table' });
    const projected = all.map((r) => (r.id === id
      ? { ...r, permissions: input.permissions, isActive: r.isActive }
      : r));
    if (!projected.some((r) => r.id === id)) projected.push({ ...role, permissions: input.permissions });
    await this.assertRolesWriteAuthorityRemains(all, projected);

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

    await this.invalidateHoldersOf(id);
  }

  /**
   * Deactivate instead of delete. Holders keep their (now inert) role
   * reference, so no user is silently stripped of their permissions and the
   * role can be reactivated later.
   */
  async deactivateRole(id: string, userId: string, userEmail: string): Promise<void> {
    await this.assertCanWriteRoles();
    await this.assertNotSystemRole(id, 'deactivate');

    const all = await this.getAll({ readScope: 'role-administration-table' });
    const projected = all.map((r) => (r.id === id ? { ...r, isActive: false } : r));
    await this.assertRolesWriteAuthorityRemains(all, projected);

    await this.updateWithAudit(id, { isActive: false }, userId, userEmail);

    await this.invalidateHoldersOf(id);
  }

  /**
   * Restore a deactivated role.
   *
   * Permitted for system roles on purpose: it cannot grant authority the seeded
   * permission set did not already contain, and without it a system role that
   * was deactivated by an older build (or by a direct write) would be stranded
   * with no way back. Reactivation only ever ADDS effective authority, so the
   * last-roles:write floor cannot be threatened by it.
   */
  async reactivateRole(id: string, userId: string, userEmail: string): Promise<void> {
    await this.assertCanWriteRoles();
    const role = await this.getById(id);
    if (!role) {
      throw new Error(`Role '${id}' not found`);
    }

    await this.updateWithAudit(id, { isActive: true }, userId, userEmail);

    await this.invalidateHoldersOf(id);
  }
}

export const rolesService = RolesService.getInstance();
