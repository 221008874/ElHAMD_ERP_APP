import { BaseEntityService } from './BaseEntityService';
import { COLLECTIONS } from '../constants/collections';
import type { User } from '../types/firebase/users';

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

  async listActive(options?: {
    pageSize?: number;
    cursor?: unknown;
    search?: string;
    searchField?: string;
    orderByField?: string;
  }) {
    return super.listActive({
      ...options,
      searchField: options?.searchField ?? 'displayName',
      orderByField: options?.orderByField ?? 'displayName',
    });
  }
}

export const usersService = UsersService.getInstance();
