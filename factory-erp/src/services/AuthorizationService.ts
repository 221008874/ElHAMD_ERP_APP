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

  static async resolveAuthContext(): Promise<AuthorizationContext> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser) {
      throw new AuthorizationError('User is not authenticated', 'NOT_AUTHENTICATED');
    }

    const tokenResult = await firebaseUser.getIdTokenResult();
    const roleId = tokenResult.claims.roleId as string | undefined;

    if (!roleId) {
      throw new AuthorizationError('User has no role assignment', 'NO_ROLE');
    }

    if (roleId === 'owner') {
      return {
        userId: firebaseUser.uid,
        userEmail: firebaseUser.email ?? '',
        roleId,
        permissions: ALL_PERMISSIONS,
      };
    }

    const cached = this.permissionCache.get(firebaseUser.uid);
    if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS && cached.roleId === roleId) {
      return {
        userId: firebaseUser.uid,
        userEmail: firebaseUser.email ?? '',
        roleId,
        permissions: cached.permissions,
      };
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

    return {
      userId: firebaseUser.uid,
      userEmail: firebaseUser.email ?? '',
      roleId,
      permissions,
    };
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
