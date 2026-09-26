import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, ContactInfo } from './common';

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
   * Set by the offboarding soft delete (inherited from `Timestamps`): a
   * soft-deleted user has no access even though the Firebase token is valid.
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

export interface UserUpdate {
  displayName?: string;
  roleId?: string;
  isActive?: boolean;
  phone?: string;
  photoURL?: string;
  contact?: ContactInfo;
}
