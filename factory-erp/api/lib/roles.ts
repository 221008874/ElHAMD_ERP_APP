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
 * The previous guard was name-based (`ELEVATED_ROLES = ['admin']`): a caller
 * holding only `users:write` could assign any role whose id was not literally
 * 'admin', so creating a custom role carrying `roles:write` or `users:delete`
 * bypassed the check completely. The rule is now positional rather than
 * lexical: assigning a role -- any role, whatever its name or permission set
 * -- requires the caller to hold `roles:write`. The 'owner' bootstrap role is
 * implicitly granted every permission and is never assignable.
 *
 * `firestore.rules` mirrors this on the `users` create path.
 */
export async function evaluateRoleAssignment(
  roleId: string,
  caller: AuthResult,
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
