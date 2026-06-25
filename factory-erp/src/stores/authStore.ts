import { create } from 'zustand';
import type { User } from '../types/firebase/users';
import type { Role, Permission } from '../types/firebase/roles';
import type { User as FirebaseUser } from 'firebase/auth';
import { authService } from '../services/AuthService';
import { roleService } from '../services/RoleService';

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
  initialize: () => Promise<void>;
  clearError: () => void;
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
      await authService.login(email, password);
      const user = await authService.getCurrentUser();
      set({ user });
      if (user?.roleId) {
        try {
          const role = await roleService.getById(user.roleId);
          set({ role });
        } catch {
          set({ role: null });
        }
      }
      set({ isLoading: false });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Login failed';
      set({ error: message, isLoading: false });
      throw err;
    }
  },

  logout: async () => {
    try {
      await authService.logout();
      set({ user: null, role: null, firebaseUser: null });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Logout failed';
      set({ error: message });
    }
  },

  initialize: async () => {
    set({ isLoading: true });
    try {
      const firebaseUser = authService.getCurrentFirebaseUser();
      if (firebaseUser) {
        set({ firebaseUser });
        const user = await authService.getCurrentUser();
        set({ user });
        if (user?.roleId) {
          set({ isRoleLoading: true });
          try {
            const role = await roleService.getById(user.roleId);
            set({ role });
          } catch {
            set({ role: null });
          }
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Initialization failed';
      set({ error: message });
    } finally {
      set({ isLoading: false, isRoleLoading: false, isInitialized: true });
    }
  },

  clearError: () => set({ error: null }),
}));
