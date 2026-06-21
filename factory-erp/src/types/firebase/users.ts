import type { Timestamp } from 'firebase/firestore';
import type { Timestamps, Status, ContactInfo } from './common';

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
