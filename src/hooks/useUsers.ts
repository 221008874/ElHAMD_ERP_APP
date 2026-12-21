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
