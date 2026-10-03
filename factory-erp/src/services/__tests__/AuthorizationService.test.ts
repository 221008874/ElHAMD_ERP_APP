import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

// ── Test User Fixture ──────────────────────────────────────────

const testUser = vi.hoisted(() => ({
  current: null as {
    uid: string;
    email: string | null;
    getIdTokenResult: ReturnType<typeof vi.fn>;
  } | null,
  setUser(overrides?: Partial<{ uid: string; email: string | null; roleId: string | undefined }>) {
    const uid = 'uid' in (overrides ?? {}) ? overrides!.uid : ('test-user' as string | undefined);
    const email = 'email' in (overrides ?? {}) ? overrides!.email : ('test@test.com' as string | null | undefined);
    const roleId = 'roleId' in (overrides ?? {}) ? overrides!.roleId : ('test-role' as string | undefined);
    this.current = {
      uid: uid as string,
      email: email as string | null,
      getIdTokenResult: vi.fn().mockResolvedValue({
        claims: { roleId },
      }),
    };
  },
  clearUser() {
    this.current = null;
  },
}));

// ── In-memory Firestore Mock ───────────────────────────────────

interface MockRoleDoc {
  id: string;
  permissions: string[];
  name: string;
  description: string;
  isSystem: boolean;
  isActive?: boolean;
}

const mockFirestore = vi.hoisted(() => {
  const roles = new Map<string, MockRoleDoc>();

  roles.set('test-role', {
    id: 'test-role',
    permissions: ['inventory:read', 'inventory:write', 'procurement:read'],
    name: 'Test Role',
    description: 'A test role',
    isSystem: false,
  });

  roles.set('admin-role', {
    id: 'admin-role',
    permissions: [
      'users:read', 'users:write', 'roles:read', 'roles:write',
      'products:read', 'products:write', 'categories:read', 'categories:write',
      'suppliers:read', 'suppliers:write', 'customers:read', 'customers:write',
      'warehouses:read', 'warehouses:write', 'locations:read', 'locations:write',
      'inventory:read', 'inventory:write', 'inventory:transfer',
      'procurement:read', 'procurement:write', 'procurement:approve',
      'production:read', 'production:write', 'production:approve',
      'sales:read', 'sales:write', 'sales:approve',
      'reports:read', 'reports:export', 'audit:read',
      'settings:read', 'settings:write', 'documents:read', 'documents:write',
    ],
    name: 'Admin',
    description: 'Full access',
    isSystem: true,
  });

  return {
    roles,
    /**
     * PHASE 2: the `users` collection the activation check reads. Defaults to
     * an active record for every uid that has no explicit entry, so the existing
     * role-caching assertions keep testing role caching rather than activation.
     */
    users: new Map<string, Record<string, unknown>>(),
    /**
     * Counts ROLE document reads only. Every existing assertion in this file
     * uses it to prove "the role document is fetched once and then served from
     * cache", so folding the separate activation read into the same counter
     * would obscure that intent. `userDocCalls` counts activation reads.
     */
    getDocCalls: 0,
    userDocCalls: 0,
    reset() {
      this.getDocCalls = 0;
      this.userDocCalls = 0;
    },
  };
});

// ── Module Mocks ───────────────────────────────────────────────

vi.mock('../../lib/firebase', () => ({
  auth: {
    get currentUser() {
      return testUser.current;
    },
    onIdTokenChanged: vi.fn(() => vi.fn()),
  },
  db: {},
}));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, path: string, id: string) => ({ path, id })),
  getDoc: vi.fn(async (ref: { path: string; id: string }) => {
    if (ref.path === 'users') {
      // PHASE 2: activation read (AuthorizationService.loadActivation). An
      // explicit fixture wins; otherwise the account is treated as active so the
      // pre-existing role assertions are unaffected.
      mockFirestore.userDocCalls++;
      const user = mockFirestore.users.get(ref.id) ?? { isActive: true, deletedAt: null };
      return { exists: () => true, data: () => ({ ...user }), id: ref.id };
    }
    mockFirestore.getDocCalls++;
    const role = mockFirestore.roles.get(ref.id);
    if (!role) {
      return { exists: () => false, data: () => undefined, id: ref.id };
    }
    const { id, ...data } = role;
    return { exists: () => true, data: () => data, id };
  }),
  getDocs: vi.fn(),
  collection: vi.fn(),
  addDoc: vi.fn(),
  serverTimestamp: vi.fn(() => new Date()),
}));

vi.mock('../../constants/collections', () => ({
  COLLECTIONS: {
    ROLES: 'roles',
    USERS: 'users',
  },
}));

// ── Imports (after mocks) ──────────────────────────────────────

const { AuthorizationService } = await import('../AuthorizationService');
const { AuthorizationError } = await import('../../types/errors');


// ── Tests ──────────────────────────────────────────────────────

describe('AuthorizationService', () => {
  beforeEach(() => {
    mockFirestore.reset();
    AuthorizationService.clearCache();
    vi.clearAllMocks();
  });

  afterEach(() => {
    testUser.clearUser();
  });

  // ── Cache Hit ─────────────────────────────────────────────

  describe('cache hit', () => {
    it('should return cached permissions without reading Firestore on second call', async () => {
      testUser.setUser({ uid: 'user-1', email: 'user1@test.com', roleId: 'test-role' });

      const ctx1 = await AuthorizationService.resolveAuthContext();
      expect(ctx1.permissions).toContain('inventory:read');
      expect(mockFirestore.getDocCalls).toBe(1);

      const ctx2 = await AuthorizationService.resolveAuthContext();
      expect(ctx2.permissions).toContain('inventory:read');
      expect(mockFirestore.getDocCalls).toBe(1);
    });

    it('should use cache when roleId in claims matches cached roleId', async () => {
      testUser.setUser({ roleId: 'test-role' });

      await AuthorizationService.resolveAuthContext();
      await AuthorizationService.resolveAuthContext();

      expect(mockFirestore.getDocCalls).toBe(1);
    });

    it('should invalidate cache when clearCache is called', async () => {
      testUser.setUser({ roleId: 'test-role' });

      await AuthorizationService.resolveAuthContext();
      expect(mockFirestore.getDocCalls).toBe(1);

      AuthorizationService.clearCache();
      await AuthorizationService.resolveAuthContext();

      expect(mockFirestore.getDocCalls).toBe(2);
    });

    it('should invalidate cache for a specific user', async () => {
      testUser.setUser({ uid: 'user-cache', roleId: 'test-role' });

      await AuthorizationService.resolveAuthContext();
      expect(mockFirestore.getDocCalls).toBe(1);

      AuthorizationService.invalidateCache('user-cache');
      await AuthorizationService.resolveAuthContext();

      expect(mockFirestore.getDocCalls).toBe(2);
    });

    it('should not invalidate cache for a different user', async () => {
      testUser.setUser({ uid: 'user-a', roleId: 'test-role' });

      await AuthorizationService.resolveAuthContext();

      AuthorizationService.invalidateCache('user-b');
      await AuthorizationService.resolveAuthContext();

      expect(mockFirestore.getDocCalls).toBe(1);
    });
  });

  // ── Cache Miss ────────────────────────────────────────────

  describe('cache miss', () => {
    it('should refetch from Firestore when cache is expired', async () => {
      testUser.setUser({ roleId: 'test-role' });

      await AuthorizationService.resolveAuthContext();
      expect(mockFirestore.getDocCalls).toBe(1);

      const originalNow = Date.now;
      const fakeNow = Date.now() + 61_000;
      Date.now = vi.fn(() => fakeNow);

      try {
        await AuthorizationService.resolveAuthContext();
        expect(mockFirestore.getDocCalls).toBe(2);
      } finally {
        Date.now = originalNow;
      }
    });

    it('should refetch when roleId changes in claims', async () => {
      testUser.setUser({ uid: 'user-switch', roleId: 'test-role' });

      await AuthorizationService.resolveAuthContext();
      expect(mockFirestore.getDocCalls).toBe(1);

      testUser.setUser({ uid: 'user-switch', roleId: 'admin-role' });
      await AuthorizationService.resolveAuthContext();

      expect(mockFirestore.getDocCalls).toBe(2);
    });
  });

  // ── Permission Resolution ─────────────────────────────────

  describe('permission resolution', () => {
    it('should resolve successfully when user has the required permission', async () => {
      testUser.setUser({ roleId: 'test-role' });

      const ctx = await AuthorizationService.requirePermission('inventory:write');
      expect(ctx.permissions).toContain('inventory:write');
      expect(ctx.userId).toBe('test-user');
      expect(ctx.userEmail).toBe('test@test.com');
      expect(ctx.roleId).toBe('test-role');
    });

    it('should throw AuthorizationError when user lacks the required permission', async () => {
      testUser.setUser({ roleId: 'test-role' });

      await expect(
        AuthorizationService.requirePermission('sales:write'),
      ).rejects.toThrow(AuthorizationError);
    });

    it('should throw AuthorizationError with PERMISSION_DENIED code', async () => {
      testUser.setUser({ roleId: 'test-role' });

      try {
        await AuthorizationService.requirePermission('sales:write');
        expect.fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(AuthorizationError);
        expect((error as { code?: string }).code).toBe('PERMISSION_DENIED');
      }
    });

    it('should pass requireAnyPermission when user has one of the permissions', async () => {
      testUser.setUser({ roleId: 'test-role' });

      const ctx = await AuthorizationService.requireAnyPermission([
        'sales:write',
        'inventory:read',
        'production:read',
      ]);
      expect(ctx).toBeDefined();
    });

    it('should fail requireAnyPermission when user has none of the permissions', async () => {
      testUser.setUser({ roleId: 'test-role' });

      await expect(
        AuthorizationService.requireAnyPermission(['sales:write', 'production:read']),
      ).rejects.toThrow(AuthorizationError);
    });

    it('should pass requireAllPermissions when user has all permissions', async () => {
      testUser.setUser({ roleId: 'admin-role' });

      const ctx = await AuthorizationService.requireAllPermissions([
        'inventory:read',
        'procurement:read',
        'sales:write',
      ]);
      expect(ctx).toBeDefined();
    });

    it('should fail requireAllPermissions when user lacks any permission', async () => {
      testUser.setUser({ roleId: 'test-role' });

      await expect(
        AuthorizationService.requireAllPermissions(['inventory:read', 'sales:write']),
      ).rejects.toThrow(AuthorizationError);
    });

    it('should resolve admin with all permissions', async () => {
      testUser.setUser({ roleId: 'admin-role' });

      const ctx = await AuthorizationService.resolveAuthContext();
      expect(ctx.permissions).toContain('users:write');
      expect(ctx.permissions).toContain('settings:write');
      expect(ctx.permissions).toContain('audit:read');
      expect(ctx.permissions.length).toBeGreaterThan(30);
    });
  });

  // ── Invalid Role Handling ─────────────────────────────────

  describe('invalid role handling', () => {
    it('should throw AuthorizationError when user is not authenticated', async () => {
      testUser.clearUser();

      await expect(
        AuthorizationService.resolveAuthContext(),
      ).rejects.toThrow(AuthorizationError);
    });

    it('should throw AuthorizationError with NOT_AUTHENTICATED code', async () => {
      testUser.clearUser();

      try {
        await AuthorizationService.resolveAuthContext();
        expect.fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(AuthorizationError);
        expect((error as { code?: string }).code).toBe('NOT_AUTHENTICATED');
      }
    });

    it('should throw AuthorizationError when roleId is missing from claims', async () => {
      testUser.setUser({
        roleId: undefined as unknown as string,
      });

      await expect(
        AuthorizationService.resolveAuthContext(),
      ).rejects.toThrow(AuthorizationError);
    });

    it('should throw AuthorizationError with NO_ROLE code when roleId is missing', async () => {
      testUser.setUser({
        roleId: undefined as unknown as string,
      });

      try {
        await AuthorizationService.resolveAuthContext();
        expect.fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(AuthorizationError);
        expect((error as { code?: string }).code).toBe('NO_ROLE');
      }
    });

    it('should throw AuthorizationError when role document does not exist', async () => {
      testUser.setUser({ roleId: 'non-existent-role' });

      await expect(
        AuthorizationService.resolveAuthContext(),
      ).rejects.toThrow(AuthorizationError);
    });

    it('should throw AuthorizationError with ROLE_NOT_FOUND code', async () => {
      testUser.setUser({ roleId: 'non-existent-role' });

      try {
        await AuthorizationService.resolveAuthContext();
        expect.fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(AuthorizationError);
        expect((error as { code?: string }).code).toBe('ROLE_NOT_FOUND');
      }
    });
  });

  // ── Owner Bypass ─────────────────────────────────────────

  describe('owner bypass', () => {
    it('should return all permissions without reading Firestore', async () => {
      testUser.setUser({ uid: 'owner-1', email: 'owner@test.com', roleId: 'owner' });

      const ctx = await AuthorizationService.resolveAuthContext();
      expect(ctx.permissions).toContain('users:write');
      expect(ctx.permissions).toContain('settings:write');
      expect(ctx.permissions).toContain('sales:approve');
      expect(ctx.permissions).toContain('audit:read');
      expect(ctx.permissions.length).toBeGreaterThan(30);
      expect(mockFirestore.getDocCalls).toBe(0);
    });

    it('should pass requirePermission for any permission', async () => {
      testUser.setUser({ roleId: 'owner' });

      const ctx = await AuthorizationService.requirePermission('settings:write');
      expect(ctx).toBeDefined();
    });

    it('should pass requireAnyPermission', async () => {
      testUser.setUser({ roleId: 'owner' });

      const ctx = await AuthorizationService.requireAnyPermission(['sales:write', 'settings:write']);
      expect(ctx).toBeDefined();
    });

    it('should pass requireAllPermissions', async () => {
      testUser.setUser({ roleId: 'owner' });

      const ctx = await AuthorizationService.requireAllPermissions([
        'users:write', 'sales:approve', 'production:approve', 'inventory:transfer',
      ]);
      expect(ctx).toBeDefined();
    });

    it('should bypass cache (no cache used for owner)', async () => {
      testUser.setUser({ roleId: 'owner' });

      await AuthorizationService.resolveAuthContext();
      await AuthorizationService.resolveAuthContext();
      await AuthorizationService.resolveAuthContext();

      expect(mockFirestore.getDocCalls).toBe(0);
    });

    it('grants EXACTLY the enforced catalog, including the HR tranche', async () => {
      // The loose assertions above (a few spot-checks plus `length > 30`) would
      // still pass if a permission were dropped from the owner's set, which is
      // precisely how "the owner cannot open the new HR screens" would ship.
      // Exact equality against the catalog is the real guarantee, and it fails
      // the moment the catalog gains a permission the owner is not handed.
      const { ALL_PERMISSIONS } = await import('../../constants/permissions');
      testUser.setUser({ uid: 'owner-hr', email: 'owner@test.com', roleId: 'owner' });

      const ctx = await AuthorizationService.resolveAuthContext();

      expect([...ctx.permissions].sort()).toEqual([...ALL_PERMISSIONS].sort());
      // And the HR tranche specifically, which is what this assertion is for.
      for (const hr of ['hr:read', 'hr:write', 'hr:approve']) {
        expect(ctx.permissions, `owner is missing ${hr}`).toContain(hr);
      }
    });
  });

  // ── Init ──────────────────────────────────────────────────

  describe('deactivated roles', () => {
    it('should refuse to resolve a deactivated role instead of granting its permissions', async () => {
      testUser.setUser({ roleId: 'legacy-role' });
      mockFirestore.roles.set('legacy-role', {
        id: 'legacy-role',
        permissions: ['inventory:read', 'inventory:write'],
        name: 'Deactivated',
        description: 'Offboarded role',
        isSystem: false,
        isActive: false,
      });

      await expect(AuthorizationService.resolveAuthContext()).rejects.toMatchObject({
        code: 'ROLE_INACTIVE',
      });
    });

    it('should report the reason so the caller can distinguish it from a missing role', async () => {
      testUser.setUser({ roleId: 'legacy-role' });
      mockFirestore.roles.set('legacy-role', {
        id: 'legacy-role',
        permissions: ['inventory:read'],
        name: 'Deactivated',
        description: 'Offboarded role',
        isSystem: false,
        isActive: false,
      });

      await expect(AuthorizationService.resolveAuthContext()).rejects.toThrow(/deactivated/);
    });

    it('should still resolve a role document without the isActive flag', async () => {
      testUser.setUser({ roleId: 'test-role' });

      const ctx = await AuthorizationService.resolveAuthContext();
      expect(ctx.permissions).toContain('inventory:read');
    });
  });

  describe('init', () => {
    it('should set up token change listener on first call', async () => {
      const { auth } = await import('../../lib/firebase');
      const onIdTokenChanged = auth.onIdTokenChanged as ReturnType<typeof vi.fn>;

      expect(onIdTokenChanged).not.toHaveBeenCalled();

      AuthorizationService.init();
      expect(onIdTokenChanged).toHaveBeenCalledTimes(1);

      AuthorizationService.init();
      expect(onIdTokenChanged).toHaveBeenCalledTimes(1);
    });
  });
});

// ???????????????????????????????????????????????????????????????????????????
// Phase 2 � account activation is part of authorization
// ???????????????????????????????????????????????????????????????????????????
//
// Before Phase 2, resolveAuthContext() read the token claim and the role
// document and nothing else, so a deactivated account kept every permission its
// role granted for as long as its token stayed valid. The activation predicate
// here is the client-side third of a three-layer invariant:
//
//   firestore.rules  isActiveUser()          � strict, fail-closed
//   api/_lib/auth.ts assertUserIsActive()    � strict, fail-closed
//   this service     loadActivation()        � strict, fail-closed
//
// All three use `isActive === true` so they cannot disagree about one account.

describe('AuthorizationService � activation state (Phase 2)', () => {
  const ACTIVE_UID = 'phase2-user';

  beforeEach(() => {
    mockFirestore.reset();
    mockFirestore.users.clear();
    testUser.current = { uid: ACTIVE_UID, email: `${ACTIVE_UID}@example.test`, getIdTokenResult: async () => ({ claims: { roleId: 'admin-role' } }) } as never;
    AuthorizationService.clearCache();
  });

  it('resolves normally for an active account', async () => {
    mockFirestore.users.set(ACTIVE_UID, { isActive: true, deletedAt: null });
    const ctx = await AuthorizationService.resolveAuthContext();
    expect(ctx.userId).toBe(ACTIVE_UID);
    expect(ctx.roleId).toBe('admin-role');
  });

  it('rejects a deactivated account with ACCOUNT_INACTIVE', async () => {
    mockFirestore.users.set(ACTIVE_UID, { isActive: false, deletedAt: null });
    await expect(AuthorizationService.resolveAuthContext())
      .rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
  });

  it('rejects a soft-deleted account even when isActive is still true', async () => {
    mockFirestore.users.set(ACTIVE_UID, { isActive: true, deletedAt: new Date() });
    await expect(AuthorizationService.resolveAuthContext())
      .rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
  });

  it('rejects a legacy record with no isActive field (strict predicate)', async () => {
    mockFirestore.users.set(ACTIVE_UID, { deletedAt: null });
    await expect(AuthorizationService.resolveAuthContext())
      .rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
  });

  it('rejects a deactivated account at requirePermission, before the permission check', async () => {
    mockFirestore.users.set(ACTIVE_UID, { isActive: false, deletedAt: null });
    // 'users:write' IS in adminRole, so this can only fail on activation.
    await expect(AuthorizationService.requirePermission('users:write' as never))
      .rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
  });

  it('rejects a deactivated owner: the owner short-circuit does not skip activation', async () => {
    testUser.current = { uid: ACTIVE_UID, email: 'o@x', getIdTokenResult: async () => ({ claims: { roleId: 'owner' } }) } as never;
    mockFirestore.users.set(ACTIVE_UID, { isActive: false, deletedAt: null });
    await expect(AuthorizationService.resolveAuthContext())
      .rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
  });

  it('still resolves an active owner with every permission', async () => {
    testUser.current = { uid: ACTIVE_UID, email: 'o@x', getIdTokenResult: async () => ({ claims: { roleId: 'owner' } }) } as never;
    mockFirestore.users.set(ACTIVE_UID, { isActive: true, deletedAt: null });
    const ctx = await AuthorizationService.resolveAuthContext();
    expect(ctx.permissions.length).toBeGreaterThan(0);
  });

  it('does not cache the activation verdict, so deactivation and reactivation are both immediate', async () => {
    mockFirestore.users.set(ACTIVE_UID, { isActive: true, deletedAt: null });
    await expect(AuthorizationService.resolveAuthContext()).resolves.toBeDefined();

    // Deactivated — still well inside the 60s permission-cache TTL, and with no
    // manual invalidation. The activation read is unconditional, so this is
    // refused on the very next call.
    mockFirestore.users.set(ACTIVE_UID, { isActive: false, deletedAt: null });
    await expect(AuthorizationService.resolveAuthContext())
      .rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });

    // Reactivated: access returns immediately, with no TTL wait and no manual
    // cache clear, because the inactive path never wrote a cache entry.
    mockFirestore.users.set(ACTIVE_UID, { isActive: true, deletedAt: null });
    await expect(AuthorizationService.resolveAuthContext()).resolves.toBeDefined();
  });

  it('invalidateCache still forces the ROLE document to be re-read', async () => {
    mockFirestore.users.set(ACTIVE_UID, { isActive: true, deletedAt: null });
    await AuthorizationService.resolveAuthContext();
    await AuthorizationService.resolveAuthContext();
    expect(mockFirestore.getDocCalls).toBe(1);

    AuthorizationService.invalidateCache(ACTIVE_UID);
    await AuthorizationService.resolveAuthContext();
    expect(mockFirestore.getDocCalls).toBe(2);
  });

  it('re-reads activation on every call but caches the role document', async () => {
    mockFirestore.users.set(ACTIVE_UID, { isActive: true, deletedAt: null });
    mockFirestore.reset();
    await AuthorizationService.resolveAuthContext();
    expect(mockFirestore.userDocCalls).toBe(1);
    expect(mockFirestore.getDocCalls).toBe(1);

    // Second call inside the TTL: the role document is served from cache, but
    // activation is still re-read — that is the whole point.
    await AuthorizationService.resolveAuthContext();
    expect(mockFirestore.userDocCalls).toBe(2);
    expect(mockFirestore.getDocCalls).toBe(1);
  });
});
