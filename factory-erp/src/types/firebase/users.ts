import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, ContactInfo } from './common';

/**
 * An application user, keyed by the Firebase Auth uid.
 *
 * Two independent lifecycle flags come from `Timestamps` / this interface:
 * `isActive` is the offboarding SWITCH and `deletedAt` (inherited) is the soft
 * delete. Neither implies the other - `UsersService.isDeletedUser` is the one
 * predicate for the delete, and a soft-deleted account has no access even
 * though its Firebase token is still valid.
 */
export interface User extends Timestamps {
  id: string;
  email: string;
  displayName: string;
  roleId: string;
  isActive: boolean;
  phone?: string;
  photoURL?: string;
  contact?: ContactInfo;
  lastLoginAt?: Timestamp;
  /**
   * The Auth uid - the only identity key the security rules and the token
   * claims agree on. It equals the document id for users created by
   * `/api/users/create`, but NOT for client-created ones, so identity-bearing
   * code resolves through `UsersService.getByFirebaseUid` rather than assuming
   * `id === firebaseUid`.
   */
  firebaseUid: string;
}

export interface UserCreate {
  email: string;
  displayName: string;
  roleId: string;
  phone?: string;
  contact?: ContactInfo;
}

/**
 * Fields a caller may update on a user document.
 *
 * `roleId` is deliberately absent: `firestore.rules` freezes it on every client
 * write, and a role change goes through `/api/users/update-role`, which also
 * enforces the privilege and last-owner checks. Listing it here would advertise
 * a write that can only fail.
 */
export interface UserUpdate {
  displayName?: string;
  isActive?: boolean;
  phone?: string;
  photoURL?: string;
  contact?: ContactInfo;
}
