import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';
import { Permissions, ALL_PERMISSIONS as ENFORCED_PERMISSIONS, type Permission } from '../../constants/permissions';

export type { Permission };

/**
 * Single source of truth: `constants/permissions` is the enforced list (it is
 * what `AuthorizationService` checks and what `firestore.rules` grants), so the
 * role model derives from it instead of carrying a second hand-maintained copy
 * that silently drifts.
 */
export const ALL_PERMISSIONS: Permission[] = [...ENFORCED_PERMISSIONS];

export const PERMISSION_KEYS: readonly Permission[] = Object.values(Permissions);

export interface Role extends Timestamps {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  isSystem: boolean;
  /**
   * Roles are never hard-deleted: `firestore.rules` denies `delete` and the
   * lifecycle ends in deactivation. `undefined` means "pre-dates the flag"
   * and is treated as active, so legacy documents keep working.
   */
  isActive?: boolean;
}

/**
 * A role is usable unless it has been explicitly deactivated. `undefined` is
 * treated as active so role documents written before the flag existed keep
 * granting their permissions.
 */
export function isRoleUsable(role: Pick<Role, 'isActive'> | null | undefined): boolean {
  return !!role && role.isActive !== false;
}

/**
 * `role_permission_index/{roleId}` — the projection of a role's permission set
 * that every authenticated client may read.
 *
 * `firestore.rules` restricts `roles` reads to `roles:read` holders (role
 * administration), which left the notification fanout unable to resolve
 * roleId -> permissions for callers without `roles:read`: their
 * permission-targeted notifications reached nobody. This projection carries the
 * one fact targeting needs and nothing of the role catalogue — no name, no
 * description, no `isSystem` — so it can be readable by any authenticated user
 * without reopening the catalogue.
 *
 * Absence IS the deactivated state: a deactivated role has no projection
 * document, so it can never be a notification target.
 */
export interface RolePermissionIndex {
  id: string;
  roleId: string;
  permissions: Permission[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  createdBy?: string;
}
