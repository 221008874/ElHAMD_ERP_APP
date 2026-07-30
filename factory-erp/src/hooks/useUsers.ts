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
