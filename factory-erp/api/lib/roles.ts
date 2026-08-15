import type { AuthResult } from './auth.js';

const OWNER_ROLE_ID = 'owner';
const ELEVATED_ROLES = ['admin'];

export interface RoleAssignmentCheck {
  ok: boolean;
  status?: number;
  error?: string;
}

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

    if (ELEVATED_ROLES.includes(roleId) && caller.roleId !== OWNER_ROLE_ID) {
      if (!caller.roleId) {
        return { ok: false, status: 403, error: 'Insufficient permissions to assign this role' };
      }
      const callerRoleDoc = await db.collection('roles').doc(caller.roleId).get();
      const permissions: string[] = callerRoleDoc.data()?.permissions ?? [];
      if (!permissions.includes('roles:write')) {
        return { ok: false, status: 403, error: 'Insufficient permissions to assign this role' };
      }
    }

    return { ok: true };
  } catch {
    return { ok: false, status: 500, error: 'Server error during role check' };
  }
}
