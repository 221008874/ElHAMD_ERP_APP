import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth } from '../lib/firebase';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { User, UserCreate, UserUpdate } from '../types/firebase/users';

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

  async register(email: string, password: string, userData: UserCreate): Promise<FirebaseUser> {
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    const firebaseUser = credential.user;

    await updateProfile(firebaseUser, { displayName: userData.displayName });

    await this.createWithId(firebaseUser.uid, {
      ...userData,
      firebaseUid: firebaseUser.uid,
      isActive: true,
    });

    return firebaseUser;
  }

  async logout(): Promise<void> {
    await signOut(auth);
  }

  async resetPassword(email: string): Promise<void> {
    await sendPasswordResetEmail(auth, email);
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
