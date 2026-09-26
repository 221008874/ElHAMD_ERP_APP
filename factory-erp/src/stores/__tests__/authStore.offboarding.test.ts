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

const { useAuthStore, INACTIVE_ACCOUNT_ERROR, DELETED_ACCOUNT_ERROR } = await import('../authStore');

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
