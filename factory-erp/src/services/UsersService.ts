import { where } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import type { PaginatedResult } from './BaseService';
import { isSelectableReference } from './referencePicker';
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

  /**
   * `isActive` is the offboarding switch; `deletedAt` is the soft delete.
   * `includeInactive` keeps the admin grid able to show deactivated staff.
   *
   * The active test is a BROWSER-side drop, not a `where()` clause: adding
   * `where('isActive','==',true)` next to `where('deletedAt','==',null)` and
   * `orderBy(displayName)` needs the `users(isActive, deletedAt, displayName)`
   * composite, which is declared in `firestore.indexes.json` but was never
   * deployed — the read failed and every employee picker came back empty. The
   * deployed shape is `users(deletedAt, displayName)`. See
   * `./referencePicker` and `docs/FIRESTORE-INDEXES.md`.
   */
  async listActive(options?: {
    pageSize?: number;
    cursor?: unknown;
    search?: string;
    searchField?: string;
    orderByField?: string;
    includeInactive?: boolean;
  }): Promise<PaginatedResult<User>> {
    const page = await super.listActive({
      ...options,
      searchField: options?.searchField ?? 'displayName',
      orderByField: options?.orderByField ?? 'displayName',
    });
    if (options?.includeInactive) return page;
    return { ...page, data: page.data.filter(isSelectableReference) };
  }

  /**
   * Resolve an employee by Firebase Auth uid.
   *
   * `users` carries two identity keys: the document id (auto-generated for any
   * client-created user) and `firebaseUid` (the Auth uid, and the only key the
   * security rules and the auth claims agree on). Anything that has to line up
   * with the signed-in identity — notification ownership, notification fanout —
   * must go through this lookup instead of assuming document id == uid.
   *
   * Read shape: ONE equality on `firebaseUid` (automatic single-field index)
   * plus a browser-side `deletedAt` test. The previous
   * `firebaseUid + deletedAt + orderBy(displayName)` shape needed the
   * `users(firebaseUid, deletedAt, displayName)` composite, which is not
   * deployed, so this lookup returned nothing at runtime.
   */
  async getByFirebaseUid(firebaseUid: string): Promise<User | null> {
    if (!firebaseUid) return null;
    const matches = await this.query({
      constraints: [where('firebaseUid', '==', firebaseUid)],
      limitCount: 5,
    });
    return matches.find((row) => row.deletedAt == null) ?? null;
  }
}

export const usersService = UsersService.getInstance();
