import { doc, getDoc } from 'firebase/firestore';
import { auth } from '../lib/firebase';
import { db } from '../lib/firebase';
import { COLLECTIONS } from '../constants/collections';
import type { Permission, Role } from '../types/firebase/roles';
import { ALL_PERMISSIONS } from '../types/firebase/roles';
import { AuthorizationError } from '../types/errors';

export interface AuthorizationContext {
  userId: string;
  userEmail: string;
  roleId: string;
  permissions: Permission[];
}

interface CachedPermissions {
  permissions: Permission[];
  roleId: string;
  cachedAt: number;
}

const CACHE_TTL_MS = 60_000;

export class AuthorizationService {
  private static permissionCache = new Map<string, CachedPermissions>();
  private static tokenListenerInitialized = false;

  /**
   * PHASE 2: install the token-change listener.
   *
   * This was previously only ever called from the unit test, so the permission
   * cache was in practice bounded only by CACHE_TTL_MS — a sign-out or a token
   * refresh left a stale entry in place. It is now called during app startup.
   */
  static init(): void {
    if (this.tokenListenerInitialized) return;

    auth.onIdTokenChanged(() => {
      this.clearCache();
    });

    this.tokenListenerInitialized = true;
  }

  static clearCache(): void {
    this.permissionCache.clear();
  }

  static invalidateCache(userId: string): void {
    this.permissionCache.delete(userId);
  }

  /**
   * PHASE 2: is this account allowed to act at all?
   *
   * Deliberately NOT cached. A cached `true` would keep a just-deactivated
   * account resolving for up to CACHE_TTL_MS, which is precisely the window the
   * phase is meant to close; and there is no client-side mechanism that can
   * revoke it earlier, because `invalidateCache` runs in the ADMINISTRATOR's
   * browser, not the subject's. Re-reading is one document read, which the
   * Firestore client normally serves from its local cache, and it is what keeps
   * the client from disagreeing with the two server-side boundaries.
   *
   * Fail-closed, and STRICT (`isActive === true`) so this service,
   * firestore.rules isActiveUser and api/_lib/auth.ts assertUserIsActive all
   * answer the same question the same way. A missing document is inactive: a
   * Firebase identity with no application record has nothing the application
   * can show or revoke.
   */
  private static async loadActivation(uid: string): Promise<boolean> {
    const snap = await getDoc(doc(db, COLLECTIONS.USERS, uid));
    if (!snap.exists()) return false;
    const user = snap.data() as { isActive?: boolean; deletedAt?: unknown } | undefined;
    if (!user) return false;
    if (user.deletedAt !== null && user.deletedAt !== undefined) return false;
    return user.isActive === true;
  }

  static async resolveAuthContext(): Promise<AuthorizationContext> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser) {
      throw new AuthorizationError('User is not authenticated', 'NOT_AUTHENTICATED');
    }

    const tokenResult = await firebaseUser.getIdTokenResult(true);
    const roleId = tokenResult.claims.roleId as string | undefined;

    if (!roleId) {
      throw new AuthorizationError('User has no role assignment', 'NO_ROLE');
    }

    const base = {
      userId: firebaseUser.uid,
      userEmail: firebaseUser.email ?? '',
      roleId,
    };

    // Activation is resolved BEFORE the 'owner' short-circuit and before the
    // permission cache, so a switched-off super-admin retains nothing and no
    // cache entry can outlive a deactivation.
    if (!(await this.loadActivation(firebaseUser.uid))) {
      throw new AuthorizationError('Account is deactivated', 'ACCOUNT_INACTIVE');
    }

    if (roleId === 'owner') {
      return { ...base, permissions: ALL_PERMISSIONS };
    }

    const cached = this.permissionCache.get(firebaseUser.uid);
    if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS && cached.roleId === roleId) {
      return { ...base, permissions: cached.permissions };
    }

    const roleSnap = await getDoc(doc(db, COLLECTIONS.ROLES, roleId));
    if (!roleSnap.exists()) {
      throw new AuthorizationError(`Role document '${roleId}' not found`, 'ROLE_NOT_FOUND');
    }

    const role = roleSnap.data() as Role;
    // Deactivated roles grant nothing. Deleting a role is denied in
    // firestore.rules precisely because it silently strips permissions from
    // every holder, so deactivation is the only offboarding path and it has
    // to be honoured here.
    if (role.isActive === false) {
      throw new AuthorizationError(`Role '${roleId}' is deactivated`, 'ROLE_INACTIVE');
    }
    const permissions = role.permissions ?? [];

    this.permissionCache.set(firebaseUser.uid, {
      permissions,
      roleId,
      cachedAt: Date.now(),
    });

    return { ...base, permissions };
  }

  static async requirePermission(permission: Permission): Promise<AuthorizationContext> {
    const ctx = await this.resolveAuthContext();

    if (!ctx.permissions.includes(permission)) {
      throw new AuthorizationError(
        `Missing required permission: ${permission}`,
        'PERMISSION_DENIED',
      );
    }

    return ctx;
  }

  static async requireAnyPermission(permissions: Permission[]): Promise<AuthorizationContext> {
    const ctx = await this.resolveAuthContext();
    const hasAny = permissions.some((p) => ctx.permissions.includes(p));

    if (!hasAny) {
      throw new AuthorizationError(
        `Missing any of required permissions: ${permissions.join(', ')}`,
        'PERMISSION_DENIED',
      );
    }

    return ctx;
  }

  static async requireAllPermissions(permissions: Permission[]): Promise<AuthorizationContext> {
    const ctx = await this.resolveAuthContext();
    const hasAll = permissions.every((p) => ctx.permissions.includes(p));

    if (!hasAll) {
      throw new AuthorizationError(
        `Missing required permissions: ${permissions.join(', ')}`,
        'PERMISSION_DENIED',
      );
    }

    return ctx;
  }
}
