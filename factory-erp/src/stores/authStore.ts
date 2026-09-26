import { create } from 'zustand';
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import type { User as FirebaseUser } from 'firebase/auth';
import { auth } from '../lib/firebase';
import type { User } from '../types/firebase/users';
import type { Role, Permission } from '../types/firebase/roles';
import { rolesService } from '../services/RolesService';
import { usersService } from '../services/UsersService';
import { isRoleUsable } from '../types/firebase/roles';

interface AuthState {
  user: User | null;
  role: Role | null;
  firebaseUser: FirebaseUser | null;
  isLoading: boolean;
  isInitialized: boolean;
  isRoleLoading: boolean;
  error: string | null;

  setUser: (user: User | null) => void;
  setRole: (role: Role | null) => void;
  setFirebaseUser: (user: FirebaseUser | null) => void;
  setLoading: (loading: boolean) => void;
  setInitialized: (initialized: boolean) => void;
  setError: (error: string | null) => void;

  hasPermission: (permission: Permission) => boolean;
  hasAnyPermission: (permissions: Permission[]) => boolean;
  hasAllPermissions: (permissions: Permission[]) => boolean;

  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  initialize: () => void;
  clearError: () => void;
}

async function loadUserRole(roleId: string): Promise<Role | null> {
  try {
    const role = await rolesService.getById(roleId);
    return isRoleUsable(role) ? role : null;
  } catch {
    return null;
  }
}

/**
 * Offboarding enforcement.
 *
 * `BaseService.getById` deliberately ignores `deletedAt` (several flows read
 * soft-deleted rows on purpose), so the access decision cannot live there: a
 * user who is deactivated or soft-deleted still has a valid Firebase token,
 * and the token alone carries a live `roleId` claim. The gate therefore sits
 * in session resolution, which every authenticated entry point funnels
 * through (`login` and `onAuthStateChanged`).
 *
 * The rejection is client-side: the session is torn down immediately, and
 * Firebase Auth tokens are not revoked server-side here.
 */
export const INACTIVE_ACCOUNT_ERROR = 'هذا الحساب غير نشط. يرجى التواصل مع مدير النظام.';
export const DELETED_ACCOUNT_ERROR = 'تم إلغاء هذا الحساب. يرجى التواصل مع مدير النظام.';

function assertAccountCanAccess(user: User | null): User | null {
  if (!user) return null;
  if (user.deletedAt != null) throw new Error(DELETED_ACCOUNT_ERROR);
  if (user.isActive === false) throw new Error(INACTIVE_ACCOUNT_ERROR);
  return user;
}

async function resolveUserFromFirebase(fbUser: FirebaseUser): Promise<{ user: User | null; role: Role | null }> {
  const user = assertAccountCanAccess(await usersService.getById(fbUser.uid));
  if (!user?.roleId) return { user, role: null };
  const role = await loadUserRole(user.roleId);
  return { user, role };
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  role: null,
  firebaseUser: null,
  isLoading: true,
  isInitialized: false,
  isRoleLoading: false,
  error: null,

  setUser: (user) => set({ user }),
  setRole: (role) => set({ role }),
  setFirebaseUser: (firebaseUser) => set({ firebaseUser }),
  setLoading: (isLoading) => set({ isLoading }),
  setInitialized: (isInitialized) => set({ isInitialized }),
  setError: (error) => set({ error }),

  hasPermission: (permission) => {
    const { user, role } = get();
    if (user?.roleId === 'owner') return true;
    if (!role) return false;
    return role.permissions.includes(permission);
  },

  hasAnyPermission: (permissions) => {
    const { user, role } = get();
    if (user?.roleId === 'owner') return true;
    if (!role) return false;
    return permissions.some((p) => role.permissions.includes(p));
  },

  hasAllPermissions: (permissions) => {
    const { user, role } = get();
    if (user?.roleId === 'owner') return true;
    if (!role) return false;
    return permissions.every((p) => role.permissions.includes(p));
  },

  login: async (email, password) => {
    set({ isLoading: true, error: null });
    try {
      const credential = await signInWithEmailAndPassword(auth, email, password);
      const { user, role } = await resolveUserFromFirebase(credential.user);
      set({ firebaseUser: credential.user, user, role });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'فشل تسجيل الدخول';
      set({ error: message });
      // Firebase already considers the caller authenticated, so a rejected
      // account must be signed out here or the token alone would keep the
      // session alive.
      await signOut(auth).catch(() => undefined);
      set({ firebaseUser: null, user: null, role: null });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  logout: async () => {
    try {
      await signOut(auth);
      set({ user: null, role: null, firebaseUser: null });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'فشل تسجيل الخروج';
      set({ error: message });
    }
  },

  initialize: () => {
    set({ isLoading: true });

    const unsubscribe = auth.onAuthStateChanged(async (firebaseUser) => {
      if (firebaseUser) {
        try {
          const { user, role } = await resolveUserFromFirebase(firebaseUser);
          set({ firebaseUser, user, role });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'فشل التهيئة';
          set({ user: null, role: null, firebaseUser: null, error: message });
          await signOut(auth).catch(() => undefined);
        }
      } else {
        // Session signed out, expired, or revoked — clear any stale auth state
        // so permission gates and UI do not keep serving the previous user.
        set({ user: null, role: null, firebaseUser: null });
      }
      set({ isLoading: false, isInitialized: true });
    });

    return unsubscribe;
  },

  clearError: () => set({ error: null }),
}));
