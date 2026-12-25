import { useMutation, useQueryClient } from '@tanstack/react-query';
import { makeEntityHooks } from './useEntityData';
import { usersService } from '../services/UsersService';
import type { User } from '../types/firebase/users';

export const {
  useList: useUserList,
  useById: useUser,
  useCreate: useCreateUser,
  useUpdate: useUpdateUser,
  useDelete: useDeleteUser,
} = makeEntityHooks<User>(usersService, 'users', 'displayName');

/**
 * `users/{uid}` -> display name, for every surface that shows WHO did something.
 *
 * A document stores the actor's uid (`orderedBy`, `createdBy`, `reportedBy`), and
 * printing that uid is the same defect as printing a product id instead of its
 * name: the reader cannot act on `CRfdtRcyikTOpC9hYPjT37qjejj1`. The staff list
 * is small, so one bounded page covers it; an unresolved id falls back to the id
 * itself rather than to a blank, so a gap stays visible.
 */
export function useUsersMap(enabled = true): Map<string, string> {
  // `users` is readable only with users:read. Without the gate, every surface
  // that merely DISPLAYS an actor name raised a permission-denied toast for
  // roles that legitimately lack that permission; unresolved ids fall back to
  // the id, so a disabled read degrades visibly instead of erroring.
  //
  // `includeInactive`: this map resolves WHO did something in historical
  // records. A deactivated employee still authored those records, and the
  // active-only list (the default for assignee pickers) dropped them, so their
  // name degraded to a raw uid exactly when it mattered most. Soft-deleted
  // accounts stay excluded - `includeInactive` is the isActive switch, not the
  // delete, and `UsersService.listActive` keeps the `deletedAt` drop.
  const { data } = useUserList({ pageSize: 500, enabled, includeInactive: true });
  const map = new Map<string, string>();
  for (const u of data?.data ?? []) map.set(u.id, u.displayName);
  return map;
}

/** Resolve one uid to a display name (or '' when there is no uid). */
export function userNameOf(map: Map<string, string>, uid?: string | null): string {
  if (!uid) return '';
  return map.get(uid) ?? uid;
}

/**
 * PHASE 5: restore a soft-deleted account.
 *
 * `useDeleteUser` only ever soft-deletes, so a deleted account had no way back
 * and `UsersPage` rendered it exactly like an ordinary deactivation. This is the
 * counterpart mutation, kept beside the generic hooks rather than inside them
 * because it is specific to the `users` lifecycle.
 */
export function useRestoreUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
      usersService.restoreUser(input.id, input.userId, input.userEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
    },
  });
}
