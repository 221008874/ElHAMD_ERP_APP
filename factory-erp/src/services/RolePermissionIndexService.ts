import { serverTimestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { TransactionContext } from './TransactionContext';
import type { Permission, RolePermissionIndex } from '../types/firebase/roles';

/**
 * Reader/writer for the `role_permission_index` projection.
 *
 * Read path: requires `roles:read` — `firestore.rules` gates this collection
 * with `allow read: if hasPerm('roles:read')`. An earlier revision of these
 * rules allowed any authenticated caller, on the theory that a notification
 * fanout needed roleId -> permissions without being able to read `roles`. That
 * consumer does not exist: the only client reader,
 * `RolePermissionIndexService.getPermissionIndex()`, has no production caller,
 * and the real fanout is server-side (`api/notifications/fanout.ts` ->
 * `api/_lib/roles.ts`) on the Admin SDK, which bypasses rules entirely. The read
 * boundary was therefore narrowed, and the docs that still described the old
 * policy were the remaining hazard.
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
    // One row per role, keyed by roleId — see READ_SCOPE_REGISTRY.
    return this.getAll({ readScope: 'permission-index-keyed-by-role' });
  }

  /**
   * Write the projection for a role, preserving its original `createdAt`.
   *
   * `ctx.set` runs through `TransactionContext.stampMeta`, which stamps
   * `createdAt` whenever the payload omits it. Omitting it therefore did NOT
   * leave `createdAt` alone — it re-stamped it to now on every single role
   * update, and the rules' `createdAt == request.time` requirement meant the
   * corruption was not merely tolerated but *demanded*, so the timestamp carried
   * no information beyond "somebody touched this role recently".
   *
   * The stored value is read first and passed through. That read is only legal
   * while it happens in the transaction's READ phase: Firestore's rule is
   * transaction-wide ("all reads before all writes"), not per document, so the
   * correct order is `ctx.get(projection)` → `ctx.set(projection)` with NO other
   * write issued earlier in the transaction. This method was previously called
   * after the role document had been written, which satisfied the get-then-set
   * order for its own document yet still aborted with `failed-precondition:
   * Firestore transactions require all reads to be executed before all writes`.
   * `BaseEntityService.createWithAudit` / `updateWithAudit` now invoke
   * `writeCompanionDocuments` before the entity write for that reason, and this
   * ordering is pinned by `BaseEntityService.companionOrdering.test.ts` and
   * `RolesService.test.ts`. `scripts/backfill-role-permission-index.ts` already
   * used this `current.x ?? serverTimestamp()` idiom; this is the same contract
   * applied in the application writer.
   */
  static async project(ctx: TransactionContext, roleId: string, permissions: Permission[]): Promise<void> {
    const ref = ctx.docRef(COLLECTIONS.ROLE_PERMISSION_INDEX, roleId);
    const existing = await ctx.get(ref);
    const current = existing.exists() ? ((existing.data() ?? {}) as Partial<RolePermissionIndex>) : null;
    ctx.set(ref, {
      roleId,
      permissions: [...permissions],
      // Absent on a genuinely new projection; preserved verbatim on every
      // subsequent write. The `??` is the creation path, not a silent reset.
      createdAt: current?.createdAt ?? serverTimestamp(),
      createdBy: current?.createdBy ?? ctx.userId,
      updatedAt: serverTimestamp(),
    });
  }

  static remove(ctx: TransactionContext, roleId: string): void {
    ctx.delete(ctx.docRef(COLLECTIONS.ROLE_PERMISSION_INDEX, roleId));
  }
}

export const rolePermissionIndexService = RolePermissionIndexService.getInstance();
