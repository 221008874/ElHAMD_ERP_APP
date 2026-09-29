import { vi, describe, it, expect, beforeEach } from 'vitest';

const signInWithEmailAndPassword = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn(async () => undefined));
const onAuthStateChanged = vi.hoisted(() => vi.fn(() => () => undefined));
const usersGetById = vi.hoisted(() => vi.fn());
const rolesGetById = vi.hoisted(() => vi.fn());

vi.mock('firebase/auth', () => ({
  signInWithEmailAndPassword: (...args: unknown[]) => signInWithEmailAndPassword(...args),
  signOut: (...args: unknown[]) => signOut(...args),
}));

vi.mock('../../lib/firebase', () => ({
  auth: { onAuthStateChanged, currentUser: null },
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
