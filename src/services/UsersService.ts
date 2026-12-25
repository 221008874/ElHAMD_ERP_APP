import { where, serverTimestamp } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { rolesService } from './RolesService';
import { runBusinessTransaction } from './TransactionContext';
import { isRoleUsable } from '../types/firebase/roles';
import { isSelectableReference } from './referencePicker';
import { Permissions } from '../constants/permissions';
import type { PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { User } from '../types/firebase/users';

/**
 * PHASE 5: is this account soft-deleted?
 *
 * A single predicate for the distinction the whole user lifecycle turns on.
 * `isActive` is the offboarding switch and `deletedAt` is the soft delete; they
 * are independent, so "inactive" must never be used to describe a deleted
 * account. `deletedAt != null` (rather than a strict `!== null`) so a legacy row
 * written before the stamp existed reads as NOT deleted - the safe direction,
 * since the alternative would hide a live account.
 */
export function isDeletedUser(user: Pick<User, 'deletedAt'> | null | undefined): boolean {
  return user?.deletedAt != null;
}

export class UsersService extends BaseEntityService<User> {
  private static instance: UsersService;

  private constructor() {
    super(COLLECTIONS.USERS);
  }

  static getInstance(): UsersService {
    if (!UsersService.instance) {
      UsersService.instance = new UsersService();
    }
    return UsersService.instance;
  }

  /**
   * `isActive` is the offboarding switch; `deletedAt` is the soft delete.
   * `includeInactive` keeps the admin grid able to show deactivated staff.
   *
   * The active test is a BROWSER-side drop, not a `where()` clause: adding
   * `where('isActive','==',true)` next to `where('deletedAt','==',null)` and
   * `orderBy(displayName)` needs the `users(isActive, deletedAt, displayName)`
   * composite, which is declared in `firestore.indexes.json` but was never
   * deployed — the read failed and every employee picker came back empty. The
   * deployed shape is `users(deletedAt, displayName)`. See
   * `./referencePicker` and `docs/FIRESTORE-INDEXES.md`.
   */
  async listActive(options?: {
    pageSize?: number;
    cursor?: unknown;
    search?: string;
    searchField?: string;
    orderByField?: string;
    includeInactive?: boolean;
    includeDeleted?: boolean;
  }): Promise<PaginatedResult<User>> {
    const { includeDeleted = false, ...rest } = options ?? {};
    // PHASE 5: `includeInactive` is about the isActive SWITCH, not the soft
    // delete. It used to also drop the `deletedAt` constraint, so the admin grid
    // (which asks for inactive staff) listed soft-deleted accounts too and
    // rendered them with the same "inactive" badge as an ordinary deactivation -
    // an account that has been deleted was indistinguishable from one merely
    // switched off, and there was no way back from it.
    //
    // The constraint is therefore requested unless the caller explicitly asks
    // for deleted rows, and `includeDeleted` is the only thing that can lift it.
    const page = await super.listActive({
      ...rest,
      // `includeDeleted` is the SUPERSET flag: asking for deleted rows means the
      // server-side `deletedAt == null` constraint has to be lifted as well
      // (the base class keys that off `includeInactive`). The browser filter
      // below then decides what is actually kept, so `includeInactive` alone
      // still never shows a deleted row.
      includeInactive: includeDeleted,
      searchField: rest?.searchField ?? 'displayName',
      orderByField: rest?.orderByField ?? 'displayName',
    });
    const data = page.data.filter((row) => {
      // An administrator who opted into deleted rows sees everything; the UI
      // distinguishes the state from `deletedAt`.
      if (includeDeleted) return true;
      // Deactivated-but-live staff: keep them, drop only the soft delete.
      if (rest?.includeInactive) return row.deletedAt == null;
      // The default path stays on the shared predicate, which is what the
      // read-budget guard (M15) pins: deactivated staff are dropped in the
      // BROWSER, never by a server-side `isActive` filter that would need the
      // undeployed users(isActive, deletedAt, displayName) composite.
      return isSelectableReference(row);
    });
    return { ...page, data };
  }

  /**
   * PHASE 5: restore a soft-deleted account.
   *
   * The smallest restoration consistent with the lifecycle that already exists:
   * `softDeleteWithAudit` sets `deletedAt`, and the rules already permit a
   * `users:write` update touching exactly `isActive` and `deletedAt`
   * (`validUserUpdateFields`), so no new endpoint and no Firebase Auth change is
   * needed - Phase 2 established `users.isActive` as the application-level source
   * of truth, not the Auth record.
   *
   * Deliberate refusals, because each of these is a way a "restore" could grant
   * access that was never legitimately granted:
   *  - not `users:write`: authorization is enforced here, not only in the UI and
   *    the rules;
   *  - no usable role: reactivating an account whose role is missing or
   *    deactivated would produce a live session with no legitimate authority, and
   *    `firestore.rules` cannot re-check the target role on an update;
   *  - restore the EXISTING document by id: never create, so a restore can never
   *    duplicate an account;
   *  - `isActive: true` is set explicitly rather than assumed, matching the
   *    strict `isActive === true` semantics of Phase 2/5.
   */
  async restoreUser(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.USERS_WRITE);
    if (!id) throw new Error('User id is required');

    const existing = await this.getById(id);
    if (!existing) throw new Error(`User not found: ${id}`);
    if (existing.deletedAt == null) {
      throw new Error('User is not deleted');
    }

    const role = await this.resolveRestorableRole(existing);
    if (!role) {
      throw new Error(
        'Cannot restore: the assigned role no longer exists or is deactivated. Reassign the role first.',
      );
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = this.getDocRef(id);
        const snapshot = await ctx.get(ref);
        if (!snapshot.exists()) throw new Error(`User not found: ${id}`);
        ctx.update(ref, {
          isActive: true,
          deletedAt: null,
          updatedBy: userId,
          updatedAt: serverTimestamp(),
        });
        return id;
      },
      audit: {
        action: 'restore',
        resource: this.collectionName,
        resourceId: id,
        metadata: { restoredRoleId: role.id },
        userId,
        userEmail,
      },
    });
  }

  /**
   * Non-deleted application users, read exactly the way
   * `RolesService.readProvisionedUsers()` reads them for the
   * last-`roles:write`-holder floor: a single collection query, with `isActive`
   * filtered in the BROWSER.
   *
   * `isActive` is deliberately not a `where()` clause. Pairing
   * `where('isActive','==',true)` with `where('deletedAt','==',null)` needs the
   * undeployed `users(isActive, deletedAt, displayName)` composite, which is the
   * same trap that emptied every employee picker in `listActive`. The deployed
   * shape is `users(deletedAt, displayName)`.
   */
  private async readProvisionedUsers(): Promise<User[]> {
    const reader = new BaseService<User>(COLLECTIONS.USERS);
    return reader.query({ constraints: [where('deletedAt', '==', null)] });
  }

  /**
   * Offboarding floor: an `owner` is the only role that is not a strict subset
   * of anything, so it is bootstrap-only and the last one is unrecoverable from
   * the UI. Refuse to deactivate or soft-delete the account that would leave the
   * system with no active owner.
   *
   * Both are covered, not just the `isActive` toggle: a soft-deleted account is
   * refused at session resolution too (`assertAccountCanAccess` rejects
   * `deletedAt != null`), so deleting the last owner is as final as switching it
   * off.
   *
   * An owner means all three of `roleId === 'owner'`, `isActive === true` and
   * `deletedAt == null`, matching how every other layer resolves an owner: the
   * custom claim short-circuits the permission check, and
   * `firestore.rules:isActiveUser()` gates that short-circuit on an active,
   * undeleted account.
   *
   * CONCURRENCY — this is a READ-then-WRITE check, NOT an atomic one, and the
   * same caveat that already applies to `RolesService`'s authority floor applies
   * here verbatim: `TransactionContext` exposes no `query()`
   * (see `TransactionContext.ts`), so the count cannot be taken inside the
   * transaction that performs the write. Two administrators deactivating two
   * different owners concurrently can therefore both read "2 active owners",
   * both pass, and leave zero. Closing that race needs a transaction-scoped
   * query, which this Firestore SDK does not provide. Documented rather than
   * papered over; the alternative was to claim safety the code does not have.
   */
  private async assertAnOwnerRemains(targetId: string): Promise<void> {
    const users = await this.readProvisionedUsers();
    const owners = users.filter(
      (u) => u.id !== targetId && u.roleId === 'owner' && u.isActive === true && u.deletedAt == null,
    );
    // Deadlock escape, mirroring `RolesService.assertRolesWriteAuthorityRemains`:
    // if the deployment is ALREADY out of owners, refusing every future
    // deactivation would make the state unrecoverable from the UI too. Only
    // prevent the transition out of a healthy state.
    if (owners.length > 0) return;
    if (this.countActiveOwners(users) === 0) return;
    throw new Error(
      'This change would remove the last active owner account, which cannot be recovered from the '
      + 'application. Promote or activate a second owner first.',
    );
  }

  /** Active, undeleted owners across the provisioned set, including the target. */
  private countActiveOwners(users: User[]): number {
    return users.filter(
      (u) => u.roleId === 'owner' && u.isActive === true && u.deletedAt == null,
    ).length;
  }

  /**
   * `users:write` + the offboarding floor, then the audited update.
   *
   * The base method performs NO permission check, so the `isActive` toggle on
   * the admin grid was authorised only by the UI and by `firestore.rules` — a
   * denied caller saw a raw `PERMISSION_DENIED` from the SDK instead of a
   * typed `AuthorizationError`. This is the one authoritative client-side path
   * that can switch an account off, so it is where the check belongs.
   *
   * The owner count runs ONLY when the payload actually removes access
   * (`isActive: false`). `UsersPage` uses this same method for profile edits
   * (`displayName`, `phone`), and a full `users` scan on every profile save
   * would be a real cost against the 50K reads/day budget for a check those
   * edits cannot invalidate. `isActive: true` is a reactivation or a no-op and
   * can never leave the system without an owner - counting for it would even
   * refuse a no-op write to the last owner.
   */
  override async updateWithAudit(
    id: string,
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.USERS_WRITE);
    if (data.isActive === false) {
      await this.assertAnOwnerRemains(id);
    }
    await super.updateWithAudit(id, data, userId, userEmail);
  }

  /**
   * `users:delete` + the offboarding floor, then the audited soft delete.
   *
   * The floor is required here for the same reason it is required on the
   * `isActive` toggle: `assertAccountCanAccess` refuses a session whose
   * `deletedAt` is set, so soft-deleting the last owner removes the last
   * recoverable owner just as surely as deactivating it.
   */
  override async softDeleteWithAudit(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.USERS_DELETE);
    await this.assertAnOwnerRemains(id);
    await super.softDeleteWithAudit(id, userId, userEmail);
  }

  /**
   * The role a restored account would come back with, or null when it cannot be
   * validly restored.
   *
   * `owner` is authorized by the custom claim alone and has no role document by
   * design, so a missing document is not a fault for that case. Everything else
   * must resolve to a real, ACTIVE role - the same `isRoleUsable` test the
   * session gate applies, so a restore can never produce a session the client
   * would immediately refuse.
   */
  private async resolveRestorableRole(user: User): Promise<{ id: string } | null> {
    if (user.roleId === 'owner') return { id: 'owner' };
    if (!user.roleId) return null;
    const role = await rolesService.getById(user.roleId);
    return isRoleUsable(role) ? role : null;
  }

  /**
   * Resolve an employee by Firebase Auth uid.
   *
   * `users` carries two identity keys: the document id (auto-generated for any
   * client-created user) and `firebaseUid` (the Auth uid, and the only key the
   * security rules and the auth claims agree on). Anything that has to line up
   * with the signed-in identity — notification ownership, notification fanout —
   * must go through this lookup instead of assuming document id == uid.
   *
   * Read shape: ONE equality on `firebaseUid` (automatic single-field index)
   * plus a browser-side `deletedAt` test. The previous
   * `firebaseUid + deletedAt + orderBy(displayName)` shape needed the
   * `users(firebaseUid, deletedAt, displayName)` composite, which is not
   * deployed, so this lookup returned nothing at runtime.
   */
  async getByFirebaseUid(firebaseUid: string): Promise<User | null> {
    if (!firebaseUid) return null;
    const matches = await this.query({
      constraints: [where('firebaseUid', '==', firebaseUid)],
      limitCount: 5,
    });
    return matches.find((row) => row.deletedAt == null) ?? null;
  }
}

export const usersService = UsersService.getInstance();
