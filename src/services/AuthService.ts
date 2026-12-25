import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth } from '../lib/firebase';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { User } from '../types/firebase/users';

export class AuthService extends BaseService<User> {
  private static instance: AuthService;

  private constructor() {
    super(COLLECTIONS.USERS);
  }

  static getInstance(): AuthService {
    if (!AuthService.instance) {
      AuthService.instance = new AuthService();
    }
    return AuthService.instance;
  }

  async login(email: string, password: string): Promise<FirebaseUser> {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    return credential.user;
  }

  async logout(): Promise<void> {
    await signOut(auth);
  }

  async sendPasswordReset(email: string): Promise<void> {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('Please enter a valid email address.');
    }
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (err) {
      const fbErr = err as { code?: string };
      if (fbErr.code === 'auth/user-not-found' || fbErr.code === 'auth/invalid-credential') {
        return;
      }
      if (fbErr.code === 'auth/too-many-requests') {
        throw new Error('Too many requests. Please try again later.', { cause: err });
      }
      throw new Error('Unable to send password reset email. Please try again.', { cause: err });
    }
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.email) {
      throw new Error('You must be logged in to change your password.');
    }
    try {
      const credential = EmailAuthProvider.credential(firebaseUser.email, currentPassword);
      await reauthenticateWithCredential(firebaseUser, credential);
      await updatePassword(firebaseUser, newPassword);
    } catch (err) {
      const fbErr = err as { code?: string };
      if (fbErr.code === 'auth/wrong-password' || fbErr.code === 'auth/invalid-credential') {
        throw new Error('Current password is incorrect.', { cause: err });
      }
      if (fbErr.code === 'auth/weak-password') {
        throw new Error('New password is too weak. Minimum 8 characters required.', { cause: err });
      }
      if (fbErr.code === 'auth/requires-recent-login') {
        throw new Error('Please log out and log in again before changing your password.', { cause: err });
      }
      if (fbErr.code === 'auth/too-many-requests') {
        throw new Error('Too many attempts. Please try again later.', { cause: err });
      }
      throw new Error('Unable to change password. Please try again.', { cause: err });
    }
  }

  async updateProfile(data: { displayName?: string; phone?: string }): Promise<void> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser) {
      throw new Error('You must be logged in to update your profile.');
    }
    const user = await this.getById(firebaseUser.uid);
    if (!user) {
      throw new Error('User profile not found.');
    }
    await this.update(firebaseUser.uid, data);
  }

  onAuthStateChanged(callback: (user: FirebaseUser | null) => void): () => void {
    return onAuthStateChanged(auth, callback);
  }

  getCurrentFirebaseUser(): FirebaseUser | null {
    return auth.currentUser;
  }

  async getCurrentUser(): Promise<User | null> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser) return null;
    return this.getById(firebaseUser.uid);
  }
}

export const authService = AuthService.getInstance();
