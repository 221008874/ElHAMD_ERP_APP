import { create } from 'zustand';
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import type { User as FirebaseUser } from 'firebase/auth';
import { auth } from '../lib/firebase';
import type { User } from '../types/firebase/users';
import type { Role, Permission } from '../types/firebase/roles';
import { rolesService } from '../services/RolesService';
import { usersService } from '../services/UsersService';
import { isRoleUsable } from '../types/firebase/roles';
import { toUserMessage } from '../lib/errorMessages';

interface AuthState {
  user: User | null;
  role: Role | null;
  firebaseUser: FirebaseUser | null;
  isLoading: boolean;
  isInitialized: boolean;
  isRoleLoading: boolean;
  /**
   * The signed-in user's `users.roleId` points at a role document that does not
   * exist (or is deactivated). Distinct from `role === null` for an
   * unprovisioned user, and from a role that legitimately has few permissions.
   * See MISSING_ROLE_ERROR.
   */
  roleMissing: boolean;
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
  /**
   * Subscribes the session to Firebase Auth and returns the combined teardown.
   * Typed as returning its unsubscribe (it always did; `App.tsx` depends on it) —
   * the `void` signature hid a cleanup that was never registered on unmount.
   */
  initialize: () => () => void;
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

/**
 * The user document names a role, but no such role document exists (or it is
 * deactivated). This is NOT the same as "a role with few permissions", and it
 * must never be reported as such: the user would be sent to fix a permissions
 * configuration when the real cause is a missing document.
 *
 * It is reported separately because it is a real operational failure mode. The
 * `roles` collection lost documents during a production incident on 2026-09-28,
 * and a user whose `users.roleId` pointed at a destroyed role document still
 * signs in successfully and sees a three-item sidebar, with a misleading
 * dashboard message claiming only "some" indicators were hidden.
 */
export const MISSING_ROLE_ERROR =
  'الدور المرتبط بحسابك غير موجود. راجع مدير النظام لإعادة تعيين صلاحياتك.';

/** True when the signed-in user has no usable role document. */
export function hasNoUsableRole(state: { user: User | null; role: Role | null }): boolean {
  // `owner` bypasses the collection entirely (authStore.hasPermission and
  // firestore.rules both short-circuit on the claim), so an owner with no role
  // document is fully functional and must not be flagged.
  if (state.user?.roleId === 'owner') return false;
  if (!state.user) return false;
  // No roleId on the user document at all is also a provisioning gap, but it is
  // a different fix (assign a role), so it is reported through the same banner.
  if (!state.user.roleId) return true;
  return state.role === null;
}

function assertAccountCanAccess(user: User | null): User | null {
  // A null document is NOT a rejection: it is the loading / not-yet-provisioned
  // state, and treating it as "inactive" would sign the user out during session
  // restoration. The gate applies only once a document has actually been read.
  if (!user) return null;
  if (user.deletedAt != null) throw new Error(DELETED_ACCOUNT_ERROR);
  // PHASE 5 - strict activation, matching firestore.rules (`isActive == true`),
  // the API and AuthorizationService. This used to be `isActive === false`, so a
  // user document with a MISSING, null or otherwise non-true `isActive` was
  // treated as active: fail-open, and inconsistent with every other enforcement
  // point. Fail closed here instead. A pre-isActive legacy document is therefore
  // refused until an administrator sets the flag, which is the intended
  // consequence of making the client agree with the authoritative rule.
  if (user.isActive !== true) throw new Error(INACTIVE_ACCOUNT_ERROR);
  return user;
}

/**
 * Session resolution result. `roleMissing` is carried alongside the role rather
 * than inferred from `role === null` at the call site, because a null role is
 * also the correct value for a user who is not yet provisioned and the two need
 * different messages.
 */
interface ResolvedSession {
  user: User | null;
  role: Role | null;
  roleMissing: boolean;
}

async function resolveUserFromFirebase(fbUser: FirebaseUser): Promise<ResolvedSession> {
  const user = assertAccountCanAccess(await usersService.getById(fbUser.uid));
  if (!user?.roleId) return { user, role: null, roleMissing: user != null };
  // An owner is authorized by the custom claim alone — firestore.rules,
  // hasPermission and AuthorizationService all short-circuit on it — so the
  // absence of an `owner` role document is by design, not a fault. Reading one
  // would only ever return null and must not be reported as a broken role.
  if (user.roleId === 'owner') return { user, role: null, roleMissing: false };
  const role = await loadUserRole(user.roleId);
  // A null role with a roleId present means the document is missing or
  // deactivated. `loadUserRole` swallows the read error, so this is the only
  // place that can tell the two situations apart.
  return { user, role, roleMissing: role === null };
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  role: null,
  firebaseUser: null,
  isLoading: true,
  isInitialized: false,
  isRoleLoading: false,
  roleMissing: false,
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
      // Force-refresh to pick up the latest custom claims immediately.
      await credential.user.getIdToken(true);
      const { user, role, roleMissing } = await resolveUserFromFirebase(credential.user);
      set({ firebaseUser: credential.user, user, role, roleMissing });
    } catch (err) {
      const message = toUserMessage(err, { fallback: 'فشل تسجيل الدخول' });
      set({ error: message });
      // Firebase already considers the caller authenticated, so a rejected
      // account must be signed out here or the token alone would keep the
      // session alive.
      await signOut(auth).catch(() => undefined);
      set({ firebaseUser: null, user: null, role: null, roleMissing: false });
      throw err;
    } finally {
      set({ isLoading: false });
    }
  },

  logout: async () => {
    try {
      await signOut(auth);
      set({ user: null, role: null, firebaseUser: null, roleMissing: false });
    } catch (err) {
      const message = toUserMessage(err, { fallback: 'فشل تسجيل الخروج' });
      set({ error: message });
    }
  },

  initialize: () => {
    set({ isLoading: true });

    /**
     * Shared session resolution. Applied `users/{uid}.roleId` -> `roles/{roleId}`
     * and the full offboarding gate, in that order.
     */
    const resolve = async (firebaseUser: FirebaseUser): Promise<void> => {
      try {
        // Force-refresh the ID token so the latest custom claims (e.g. roleId)
        // are present before any Firestore write is attempted. Without this the
        // browser can serve a stale cached token that lacks the claims.
        await firebaseUser.getIdToken(true);
        const { user, role, roleMissing } = await resolveUserFromFirebase(firebaseUser);
        set({ firebaseUser, user, role, roleMissing });
      } catch (err) {
        const message = toUserMessage(err, { fallback: 'فشل التهيئة' });
        set({ user: null, role: null, firebaseUser: null, roleMissing: false, error: message });
        // Firebase already considers the caller authenticated, so a refused
        // account must be signed out here or the token alone would keep the
        // session alive.
        await signOut(auth).catch(() => undefined);
      }
    };

    /**
     * A token refresh must NOT re-show the full-page loader: the session is still
     * established, and `isInitialized` is what guards the first paint. A genuine
     * sign-out still clears everything.
     */
    const onTokenChanged = async (firebaseUser: FirebaseUser | null): Promise<void> => {
      if (!firebaseUser) {
        set({ user: null, role: null, firebaseUser: null, roleMissing: false });
        return;
      }
      await resolve(firebaseUser);
    };

    // `onAuthStateChanged` fires on sign-in and sign-out; `onIdTokenChanged`
    // additionally fires whenever the ID token is REFRESHED, which is when a role
    // change performed by an administrator (/api/users/update-role sets the new
    // `roleId` claim, then the document) actually lands in this browser.
    //
    // Without the second subscription the store's `role` was resolved once per
    // sign-in and never again: `AuthorizationService.init()` clears its own cache
    // on the same event, but nothing re-ran the store's resolution, so a
    // long-lived tab kept serving the pre-change permission set to every
    // `hasPermission` check until the user reloaded. Reload already worked; a tab
    // left open did not.
    //
    // The role SOURCE is unchanged and deliberately so: still `users/{uid}.roleId`,
    // the same document every other line of this store reads. Claim semantics are
    // untouched and no server behaviour changes - this only re-runs the existing
    // `resolveUserFromFirebase`, the same function sign-in uses, which still
    // applies the full offboarding gate and signs out on rejection. A deactivated
    // or deleted account is therefore refused on a token refresh too, not only on
    // a reload.
    //
    // LIMITATION, not to be read as instant convergence: the custom claim has an
    // hour-long TTL, so `onIdTokenChanged` cannot fire before the token refresh
    // that carries the new claim. The stale window shrinks from "until the user
    // reloads the page" to "until the next token refresh" - the best available
    // without changing the token lifetime.
    const unsubscribeAuth = auth.onAuthStateChanged(async (firebaseUser) => {
      if (firebaseUser) {
        await resolve(firebaseUser);
      } else {
        // Session signed out, expired, or revoked — clear any stale auth state
        // so permission gates and UI do not keep serving the previous user.
        set({ user: null, role: null, firebaseUser: null, roleMissing: false });
      }
      set({ isLoading: false, isInitialized: true });
    });
    const unsubscribeToken = auth.onIdTokenChanged(onTokenChanged);

    return () => {
      unsubscribeAuth();
      unsubscribeToken();
    };
  },

  clearError: () => set({ error: null }),
}));
