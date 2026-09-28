import type { AuthResult } from './auth.js';

const OWNER_ROLE_ID = 'owner';
const ROLE_WRITE_PERMISSION = 'roles:write';

export interface RoleAssignmentCheck {
  ok: boolean;
  status?: number;
  error?: string;
}

const INSUFFICIENT: RoleAssignmentCheck = {
  ok: false,
  status: 403,
  error: 'Insufficient permissions to assign this role',
};

interface RoleData {
  isActive?: unknown;
  permissions?: unknown;
}

async function readRole(roleId: string | undefined): Promise<RoleData | null> {
  if (!roleId) return null;

  const { getFirestore } = await import('firebase-admin/firestore');
  const db = getFirestore();
  const snapshot = await db.collection('roles').doc(roleId).get();
  if (!snapshot.exists) return null;

  return (snapshot.data() ?? {}) as RoleData;
}

function permissionList(data: RoleData | null): string[] {
  if (!data) return [];
  if (data.isActive === false) return [];
  if (!Array.isArray(data.permissions)) return [];
  return data.permissions.filter((permission): permission is string => typeof permission === 'string');
}
export async function roleGrants(roleId: string | undefined, permission: string): Promise<boolean> {
  if (isOwnerRole(roleId)) return true;
  return permissionList(await readRole(roleId)).includes(permission);
}

/**
 * Privilege-based role assignment.
 *
 * The original guard was name-based (`ELEVATED_ROLES = ['admin']`): a caller
 * holding only `users:write` could assign any role whose id was not literally
 * 'admin', so creating a custom role carrying `roles:write` or `users:delete`
 * bypassed the check completely. It was then made positional (any assignment
 * requires `roles:write`) -- but that was still insufficient: a delegated role
 * manager holding `roles:write` could mint a role carrying permissions they do
 * not themselves hold (including `users:delete` / `roles:write`) and assign it.
 *
 * The rule is now a SUBSET rule: the target role's permissions must be a subset
 * of the caller's own effective permissions. `owner` is the only role that is
 * not a strict subset of anything, so it stays bootstrap-only and can never be
 * assigned by a non-owner. Self-assignment is owner-only, so a role manager
 * cannot promote themselves.
 *
 * `firestore.rules` mirrors this on the `users` create path.
 */
export async function evaluateRoleAssignment(
  roleId: string,
  caller: AuthResult,
  targetUid?: string,
): Promise<RoleAssignmentCheck> {
  if (roleId === OWNER_ROLE_ID) {
    return { ok: false, status: 400, error: 'Invalid role' };
  }

  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore();

    const targetRoleDoc = await db.collection('roles').doc(roleId).get();
    if (!targetRoleDoc.exists) {
      return { ok: false, status: 400, error: 'Invalid role' };
    }

    if (caller.roleId === OWNER_ROLE_ID) return { ok: true };
    if (!caller.roleId) return { ...INSUFFICIENT };

    if (!(await roleGrants(caller.roleId, ROLE_WRITE_PERMISSION))) return { ...INSUFFICIENT };

    // Self-assignment would let a role manager hand themselves anything the
    // subset check would otherwise allow (e.g. editing their own role doc to
    // widen it first, or assigning a peer role that widens their reach).
    if (targetUid && targetUid === caller.uid) {
      return { ok: false, status: 403, error: 'You cannot assign a role to your own account' };
    }

    // Subset check: every permission the target role grants must already be
    // granted to the caller. An empty target role is always a subset.
    const targetPermissions = permissionList(targetRoleDoc.data() as RoleData);
    const callerPermissions = permissionList(await readRole(caller.roleId));
    const escalations = targetPermissions.filter((p) => !callerPermissions.includes(p));
    if (escalations.length > 0) {
      return {
        ok: false,
        status: 403,
        error: `Insufficient permissions to assign this role (missing: ${escalations.join(', ')})`,
      };
    }

    return { ok: true };
  } catch {
    return { ok: false, status: 500, error: 'Server error during role check' };
  }
}

export function isOwnerRole(roleId: string | undefined): boolean {
  return roleId === OWNER_ROLE_ID;
}

export async function loadRolePermissions(roleId: string | undefined): Promise<string[]> {
  if (isOwnerRole(roleId)) return [];
  return permissionList(await readRole(roleId));
}
