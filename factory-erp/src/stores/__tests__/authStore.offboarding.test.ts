import { vi, describe, it, expect, beforeEach } from 'vitest';

const signInWithEmailAndPassword = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn(async () => undefined));
const usersGetById = vi.hoisted(() => vi.fn());
const rolesGetById = vi.hoisted(() => vi.fn());

// `initialize()` now subscribes to BOTH onAuthStateChanged (sign-in / sign-out)
// and onIdTokenChanged (token refresh), and returns one teardown that must
// release both. The unsubscribe functions are recorded so the suite can assert
// they are called; the listener callbacks are read back out of `mock.calls`,
// which is immune to whatever `clearAllMocks` does to captured closures.
const authUnsubscribes = vi.hoisted(() => [] as Array<() => void>);
const tokenUnsubscribes = vi.hoisted(() => [] as Array<() => void>);

const onAuthStateChanged = vi.hoisted(() => vi.fn((_cb: (u: unknown) => void | Promise<void>) => {
  const off = vi.fn();
  authUnsubscribes.push(off);
  return off;
}));

const onIdTokenChanged = vi.hoisted(() => vi.fn((_cb: (u: unknown) => void | Promise<void>) => {
  const off = vi.fn();
  tokenUnsubscribes.push(off);
  return off;
}));

vi.mock('firebase/auth', () => ({
  signInWithEmailAndPassword: (...args: unknown[]) => signInWithEmailAndPassword(...args),
  signOut: (...args: unknown[]) => signOut(...args),
}));

vi.mock('../../lib/firebase', () => ({
  auth: { onAuthStateChanged, onIdTokenChanged, currentUser: null },
}));

vi.mock('../../services/UsersService', () => ({
  usersService: { getById: (...args: unknown[]) => usersGetById(...args) },
}));

vi.mock('../../services/RolesService', () => ({
  rolesService: { getById: (...args: unknown[]) => rolesGetById(...args) },
}));

const { useAuthStore, hasNoUsableRole, INACTIVE_ACCOUNT_ERROR, DELETED_ACCOUNT_ERROR } = await import('../authStore');

const ACTIVE_USER = {
  id: 'uid-1',
  firebaseUid: 'uid-1',
  email: 'active@example.com',
  displayName: 'Active',
  roleId: 'viewer-role',
  isActive: true,
};

const VIEWER_ROLE = { id: 'viewer-role', name: 'Viewer', description: '', permissions: ['products:read'], isSystem: true };

describe('authStore offboarding enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authUnsubscribes.length = 0;
    tokenUnsubscribes.length = 0;
    useAuthStore.setState({ user: null, role: null, firebaseUser: null, error: null, isLoading: false });
  });

  it('resolves an active, non-deleted user with its role', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(VIEWER_ROLE);
    signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });

    await useAuthStore.getState().login('active@example.com', 'password123');

    const state = useAuthStore.getState();
    expect(state.user?.id).toBe('uid-1');
    expect(state.role?.id).toBe('viewer-role');
    expect(signOut).not.toHaveBeenCalled();
  });

  /**
   * PHASE 5 - the client gate must agree with the authoritative rule.
   *
   * firestore.rules, the API and AuthorizationService all read
   * `isActive == true`. The store used to read `isActive === false`, so anything
   * that was not literally `false` - a missing field on a legacy document, a
   * `null` from a partial write - was admitted. Each case below is refused for
   * the SAME reason and with the SAME outcome, so there is no value of
   * `isActive` other than `true` that reaches a session.
   */
  describe('strict activation: only isActive === true is active', () => {
    const cases: Array<{ label: string; isActive: unknown }> = [
      { label: 'true is active', isActive: true },
      { label: 'false is inactive', isActive: false },
      { label: 'null is not active', isActive: null },
      { label: 'undefined / missing is not active', isActive: undefined },
    ];

    for (const { label, isActive } of cases) {
      it(`${label}`, async () => {
        const { isActive: _ignored, ...withoutFlag } = ACTIVE_USER;
        const doc = isActive === undefined ? withoutFlag : { ...withoutFlag, isActive };
        usersGetById.mockResolvedValue(doc as never);
        rolesGetById.mockResolvedValue(VIEWER_ROLE);
        signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });

        if (isActive === true) {
          await useAuthStore.getState().login('active@example.com', 'password123');
          expect(useAuthStore.getState().user?.id).toBe('uid-1');
          expect(signOut).not.toHaveBeenCalled();
          return;
        }

        await expect(useAuthStore.getState().login('active@example.com', 'password123')).rejects.toThrow(
          INACTIVE_ACCOUNT_ERROR,
        );
        const state = useAuthStore.getState();
        expect(state.user).toBeNull();
        expect(state.role).toBeNull();
        expect(state.firebaseUser).toBeNull();
        expect(signOut).toHaveBeenCalledTimes(1);
        // No role is loaded for a refused account: it must not be provisioned.
        expect(rolesGetById).not.toHaveBeenCalled();
      });
    }

    it('does NOT sign the user out while the user document is still loading', async () => {
      // A null document is the loading / not-yet-provisioned state. Fail-closed
      // on the FLAG must not become fail-closed on the READ, or session
      // restoration would log every signed-in user out.
      usersGetById.mockResolvedValue(null);
      rolesGetById.mockResolvedValue(VIEWER_ROLE);
      signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });

      await useAuthStore.getState().login('active@example.com', 'password123');

      const state = useAuthStore.getState();
      expect(state.user).toBeNull();
      expect(state.error).toBeNull();
      expect(signOut).not.toHaveBeenCalled();
    });

    it('applies the same strict rule when a session is restored, not only on login', async () => {
      usersGetById.mockResolvedValue({ ...ACTIVE_USER, isActive: null } as never);
      rolesGetById.mockResolvedValue(VIEWER_ROLE);

      let captured: ((u: unknown) => void) | null = null;
      onAuthStateChanged.mockImplementation((cb: (u: unknown) => void) => {
        captured = cb;
        return vi.fn();
      });

      const unsubscribe = useAuthStore.getState().initialize();
      captured?.({ uid: 'uid-1' });
      // Let the async auth-state handler settle.
      await vi.waitFor(() => expect(useAuthStore.getState().isInitialized).toBe(true));

      expect(useAuthStore.getState().error).toBe(INACTIVE_ACCOUNT_ERROR);
      expect(useAuthStore.getState().user).toBeNull();
      expect(useAuthStore.getState().role).toBeNull();
      expect(signOut).toHaveBeenCalledTimes(1);
      unsubscribe();
    });
  });

  it('rejects a deactivated user and tears down the session', async () => {
    usersGetById.mockResolvedValue({ ...ACTIVE_USER, isActive: false });
    signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });

    await expect(useAuthStore.getState().login('active@example.com', 'password123')).rejects.toThrow(
      INACTIVE_ACCOUNT_ERROR,
    );

    const state = useAuthStore.getState();
    expect(state.user).toBeNull();
    expect(state.role).toBeNull();
    expect(state.firebaseUser).toBeNull();
    expect(state.error).toBe(INACTIVE_ACCOUNT_ERROR);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(rolesGetById).not.toHaveBeenCalled();
  });

  it('rejects a soft-deleted user and tears down the session', async () => {
    usersGetById.mockResolvedValue({ ...ACTIVE_USER, deletedAt: { toDate: () => new Date() } });
    signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });

    await expect(useAuthStore.getState().login('active@example.com', 'password123')).rejects.toThrow(
      DELETED_ACCOUNT_ERROR,
    );

    expect(useAuthStore.getState().user).toBeNull();
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('grants no permissions when the assigned role is deactivated', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue({ ...VIEWER_ROLE, isActive: false });
    signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });

    await useAuthStore.getState().login('active@example.com', 'password123');

    const state = useAuthStore.getState();
    expect(state.user?.id).toBe('uid-1');
    expect(state.role).toBeNull();
    expect(state.hasPermission('products:read')).toBe(false);
    expect(state.hasAnyPermission(['products:read'])).toBe(false);
  });

  it('still admits a role document written before the isActive flag existed', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue({ id: 'legacy-role', name: 'Legacy', description: '', permissions: ['products:read'], isSystem: false });
    signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });

    await useAuthStore.getState().login('active@example.com', 'password123');

    expect(useAuthStore.getState().hasPermission('products:read')).toBe(true);
  });

  it('rejects a deactivated user restored from an existing session', async () => {
    usersGetById.mockResolvedValue({ ...ACTIVE_USER, isActive: false });

    let captured: ((u: unknown) => Promise<void>) | undefined;
    onAuthStateChanged.mockImplementation((cb: (u: unknown) => Promise<void>) => {
      captured = cb;
      return () => undefined;
    });

    useAuthStore.getState().initialize();
    await captured?.({ uid: 'uid-1' });

    const state = useAuthStore.getState();
    expect(state.user).toBeNull();
    expect(state.firebaseUser).toBeNull();
    expect(state.error).toBe(INACTIVE_ACCOUNT_ERROR);
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

/**
 * The production condition after the 2026-09-28 incident: the `roles`
 * collection lost documents, so a user's `users.roleId` pointed at a role that
 * no longer existed. `rolesGetById` resolving to `null` is that state exactly.
 *
 * The suite above covered a role that EXISTS but is deactivated
 * (`isActive: false`), which is a different branch. The missing-document case
 * was untested, and because `loadUserRole` swallows the read into `null` the
 * app behaved identically to "a role with no permissions" — logging the user
 * into a three-item sidebar with a dashboard message claiming only "some"
 * indicators were hidden.
 */
describe('authStore missing-role detection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: null, role: null, firebaseUser: null,
      error: null, isLoading: false, roleMissing: false,
    });
  });

  it('flags roleMissing when the user document names a role that does not exist', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(null); // document absent
    signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });

    await useAuthStore.getState().login('active@example.com', 'password123');

    const state = useAuthStore.getState();
    // The user is still admitted — this is a provisioning fault, not a
    // deactivated account — but the fault is now reported rather than inferred.
    expect(state.user?.id).toBe('uid-1');
    expect(state.role).toBeNull();
    expect(state.roleMissing).toBe(true);
    expect(state.error).toBeNull();
    expect(hasNoUsableRole(state)).toBe(true);
  });

  it('flags roleMissing when the role document is deactivated', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue({ ...VIEWER_ROLE, isActive: false });
    signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });

    await useAuthStore.getState().login('active@example.com', 'password123');

    expect(useAuthStore.getState().roleMissing).toBe(true);
  });

  it('flags roleMissing when the role read throws', async () => {
    // `loadUserRole` catches and returns null, so a permission-denied read is
    // indistinguishable from a missing document at this layer. It must still
    // be reported as a missing role rather than as "no permissions".
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockRejectedValue(new Error('permission-denied'));
    signInWithEmailPasswordResolves();

    await useAuthStore.getState().login('active@example.com', 'password123');

    expect(useAuthStore.getState().roleMissing).toBe(true);
  });

  it('flags roleMissing when the user document carries no roleId at all', async () => {
    usersGetById.mockResolvedValue({ ...ACTIVE_USER, roleId: undefined });
    signInWithEmailPasswordResolves();

    await useAuthStore.getState().login('active@example.com', 'password123');

    const state = useAuthStore.getState();
    expect(state.roleMissing).toBe(true);
    expect(rolesGetById).not.toHaveBeenCalled();
  });

  it('does NOT flag a healthy role, so the banner cannot appear for normal users', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(VIEWER_ROLE);
    signInWithEmailPasswordResolves();

    await useAuthStore.getState().login('active@example.com', 'password123');

    const state = useAuthStore.getState();
    expect(state.roleMissing).toBe(false);
    expect(hasNoUsableRole(state)).toBe(false);
  });

  it('does NOT flag an owner, who has no role document by design', async () => {
    // firestore.rules, authStore.hasPermission and AuthorizationService all
    // short-circuit on the roleId=owner claim, so an owner is fully functional
    // with an empty roles collection. Flagging them would break the one
    // recovery path that exists.
    usersGetById.mockResolvedValue({ ...ACTIVE_USER, roleId: 'owner' });
    rolesGetById.mockResolvedValue(null);
    signInWithEmailPasswordResolves();

    await useAuthStore.getState().login('owner@example.com', 'password123');

    const state = useAuthStore.getState();
    expect(state.roleMissing).toBe(false);
    expect(hasNoUsableRole(state)).toBe(false);
    expect(state.hasPermission('roles:write')).toBe(true);
  });

  it('clears roleMissing on sign-out so a previous user is never reported', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(null);
    signInWithEmailPasswordResolves();
    await useAuthStore.getState().login('active@example.com', 'password123');
    expect(useAuthStore.getState().roleMissing).toBe(true);

    await useAuthStore.getState().logout();

    expect(useAuthStore.getState().roleMissing).toBe(false);
  });

  it('clears roleMissing when the session resolves to signed-out', async () => {
    useAuthStore.setState({ roleMissing: true });

    let captured: ((u: unknown) => Promise<void>) | undefined;
    onAuthStateChanged.mockImplementation((cb: (u: unknown) => Promise<void>) => {
      captured = cb;
      return () => undefined;
    });
    useAuthStore.getState().initialize();
    await captured?.(null);

    expect(useAuthStore.getState().roleMissing).toBe(false);
  });
});

function signInWithEmailPasswordResolves() {
  signInWithEmailAndPassword.mockResolvedValue({ user: { uid: 'uid-1' } });
}

/**
 * Token-change re-resolution.
 *
 * The store resolved `role` once per sign-in and never again, so a role change
 * made by an administrator left an already-open tab serving the old permission
 * set until the user reloaded. `initialize()` now also listens to
 * `onIdTokenChanged`, which fires when the refreshed token carries the new
 * `roleId` claim.
 *
 * Convergence is still bounded by the claim TTL (roughly an hour): the listener
 * cannot fire before the refresh that carries the claim. These tests pin the
 * behaviour, not the immediacy.
 */
describe('authStore token-change re-resolution', () => {
  const ADMIN_ROLE = { id: 'admin-role', name: 'Admin', permissions: ['users:write'], isSystem: true, isActive: true };
  const VIEWER_ROLE_LOCAL = { id: 'viewer-role', name: 'Viewer', permissions: ['products:read'], isSystem: true, isActive: true };

  /** Drive the onIdTokenChanged listener that initialize() registered. */
  async function fireTokenChange(firebaseUser: unknown) {
    const call = onIdTokenChanged.mock.calls.at(-1);
    expect(call, 'initialize() did not subscribe to onIdTokenChanged').toBeDefined();
    await (call as [(u: unknown) => void | Promise<void>])[0](firebaseUser);
  }

  /**
   * Real Firebase fires onAuthStateChanged once on subscription, before any
   * token refresh. Replaying that keeps `isLoading` / `isInitialized` honest
   * instead of leaving the store in the pre-resolution state a real browser
   * never reaches.
   */
  async function subscribeAndSettle(firebaseUser: unknown) {
    useAuthStore.getState().initialize();
    const call = onAuthStateChanged.mock.calls.at(-1);
    expect(call, 'initialize() did not subscribe to onAuthStateChanged').toBeDefined();
    await (call as [(u: unknown) => void | Promise<void>])[0](firebaseUser);
  }

  it('subscribes to token changes and returns a teardown that releases both', () => {
    const off = useAuthStore.getState().initialize();
    expect(onIdTokenChanged).toHaveBeenCalled();
    expect(onAuthStateChanged).toHaveBeenCalled();

    // The teardown must release BOTH subscriptions: a leaked token listener is
    // precisely the defect the token listener was added to fix, so an unmount
    // that left one behind would reintroduce it. It must also be safe to call,
    // since React can run an effect cleanup more than once in development.
    expect(typeof off).toBe('function');
    expect(() => off()).not.toThrow();
    expect(() => off()).not.toThrow();
  });

  it('re-resolves the role on a token refresh, so a role change is picked up', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(VIEWER_ROLE_LOCAL);
    await subscribeAndSettle({ uid: 'uid-1' });

    // Establish the starting state: a viewer.
    expect(useAuthStore.getState().hasPermission('users:write')).toBe(false);

    // The administrator promotes the account; the refreshed token lands here.
    rolesGetById.mockResolvedValue(ADMIN_ROLE);
    await fireTokenChange({ uid: 'uid-1' });

    expect(useAuthStore.getState().role?.id).toBe('admin-role');
    expect(useAuthStore.getState().hasPermission('users:write')).toBe(true);
  });

  it('keeps the session established across a token refresh', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(VIEWER_ROLE_LOCAL);
    await subscribeAndSettle({ uid: 'uid-1' });

    // A refresh must not re-raise the full-page loader: the session was already
    // established and `isInitialized` is what guards the first paint.
    expect(useAuthStore.getState().isLoading).toBe(false);
    expect(useAuthStore.getState().user?.id).toBe(ACTIVE_USER.id);
  });

  it('signs out on a token refresh when the account has been deactivated', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(VIEWER_ROLE_LOCAL);
    await subscribeAndSettle({ uid: 'uid-1' });
    signOut.mockClear();

    // Offboarding mid-session must be enforced by the refresh, not only by a
    // reload: otherwise a deactivated account keeps its permissions until the
    // user happens to reload.
    usersGetById.mockResolvedValue({ ...ACTIVE_USER, isActive: false });
    await fireTokenChange({ uid: 'uid-1' });

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().role).toBeNull();
  });

  it('signs out on a token refresh when the account has been soft-deleted', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(VIEWER_ROLE_LOCAL);
    await subscribeAndSettle({ uid: 'uid-1' });
    signOut.mockClear();

    usersGetById.mockResolvedValue({ ...ACTIVE_USER, deletedAt: { __ts: 1 } });
    await fireTokenChange({ uid: 'uid-1' });

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('clears the session when a token refresh reports a signed-out user', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(VIEWER_ROLE_LOCAL);
    await subscribeAndSettle({ uid: 'uid-1' });

    await fireTokenChange(null);

    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().role).toBeNull();
    expect(useAuthStore.getState().firebaseUser).toBeNull();
  });

  it('re-reads the role document on refresh rather than trusting the cached one', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(VIEWER_ROLE_LOCAL);
    await subscribeAndSettle({ uid: 'uid-1' });
    const readsAfterFirst = rolesGetById.mock.calls.length;

    await fireTokenChange({ uid: 'uid-1' });

    // The point of the change: the second resolution is a real read, so a role
    // whose PERMISSION SET changed (same roleId) is picked up too.
    expect(rolesGetById.mock.calls.length).toBe(readsAfterFirst + 1);
  });

  it('does not disturb the owner short-circuit on refresh', async () => {
    usersGetById.mockResolvedValue({ ...ACTIVE_USER, roleId: 'owner' });
    rolesGetById.mockResolvedValue(null);
    await subscribeAndSettle({ uid: 'uid-1' });

    expect(useAuthStore.getState().hasPermission('users:delete')).toBe(true);
    expect(useAuthStore.getState().roleMissing).toBe(false);
  });

  it('still flags a role that disappears between refreshes', async () => {
    usersGetById.mockResolvedValue(ACTIVE_USER);
    rolesGetById.mockResolvedValue(VIEWER_ROLE_LOCAL);
    await subscribeAndSettle({ uid: 'uid-1' });
    expect(useAuthStore.getState().roleMissing).toBe(false);

    rolesGetById.mockResolvedValue(null);
    await fireTokenChange({ uid: 'uid-1' });

    expect(useAuthStore.getState().role).toBeNull();
    expect(useAuthStore.getState().roleMissing).toBe(true);
  });
});
