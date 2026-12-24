import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * Offboarding floor for the `owner` role.
 *
 * `owner` is the only role that is not a strict subset of anything, so it is
 * bootstrap-only and the last one cannot be recovered from the application: the
 * custom-claim short-circuit in `firestore.rules` and `AuthorizationService`
 * has no second source. Both the `isActive` toggle and the soft delete are
 * therefore guarded in `UsersService`, the single authoritative client path for
 * either.
 *
 * The guard is a READ-then-WRITE check — `TransactionContext` exposes no
 * `query()`, so the count cannot be taken inside the write transaction. The
 * concurrency limitation is asserted as a documented property below, not
 * papered over.
 *
 * Harness follows UsersService.phase5.test.ts (in-memory store + transaction
 * ctx) and RolesService.test.ts (the `query` hook behind the floor).
 */

const mockGetById = vi.fn();
const mockRequirePermission = vi.fn();
const mockUserQuery = vi.fn();
const mockRunBusinessTransaction = vi.hoisted(() => vi.fn());
const mockCtx = vi.hoisted(() => ({
  userId: 'actor-1',
  userEmail: 'actor@example.com',
  get: vi.fn(),
  set: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  docRef: vi.fn((path: string, id: string) => ({ id, col: path })),
  collectionRef: vi.fn((path: string) => ({ id: path, col: path, collectionName: path })),
  addAuditEntry: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  doc: vi.fn((first: { collectionName?: string; id: string }, second?: string, third?: string) => ({
    id: third ?? second ?? 'auto-1',
    col: second ?? first.collectionName ?? first.id,
  })),
  deleteDoc: vi.fn(),
  serverTimestamp: vi.fn(() => ({ __sentinel: 'serverTimestamp' })),
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: (...args: unknown[]) => mockRunBusinessTransaction(...args),
  runBusinessBatch: vi.fn(),
}));

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
    requireAllPermissions: vi.fn(),
    resolveAuthContext: vi.fn(async () => ({ userId: 'actor-1', userEmail: 'actor@example.com' })),
    invalidateCache: vi.fn(),
    clearCache: vi.fn(),
  },
}));

vi.mock('../RolesService', () => ({
  rolesService: { getById: vi.fn(async () => ({ id: 'x-role', isActive: true })) },
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    protected collectionName: string;

    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }

    getCollectionRef = () => ({ id: this.collectionName, collectionName: this.collectionName });
    getDocRef = (id: string) => ({ id, col: this.collectionName });
    getById = (...args: unknown[]) => mockGetById(...args);
    getAll = vi.fn(async () => []);
    /** The provisioned-users read behind the owner floor. */
    query = (...args: unknown[]) => mockUserQuery(...args);
  },
}));

const { UsersService } = await import('../UsersService');

interface SeedUser {
  id: string;
  roleId?: string;
  isActive?: boolean;
  deletedAt?: unknown;
  [k: string]: unknown;
}

function user(over: SeedUser): SeedUser {
  return {
    firebaseUid: `uid-${over.id}`,
    email: `${over.id}@example.com`,
    displayName: over.id,
    roleId: 'staff-role',
    isActive: true,
    deletedAt: null,
    ...over,
  };
}

function owner(id: string, over: SeedUser = {}): SeedUser {
  return user({ id, roleId: 'owner', ...over });
}

function newService() {
  return new (UsersService as unknown as { new (): {
    updateWithAudit: (id: string, data: Record<string, unknown>, u: string, e: string) => Promise<void>;
    softDeleteWithAudit: (id: string, u: string, e: string) => Promise<void>;
    restoreUser: (id: string, u: string, e: string) => Promise<void>;
  } })();
}

const LAST_OWNER = /last active owner/i;

describe('UsersService owner floor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePermission.mockResolvedValue({
      userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin-role',
      permissions: ['users:read', 'users:write', 'users:delete', 'roles:read'],
    });
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    // Default: the target is one of TWO active owners, so the floor is
    // satisfied. Individual cases override to isolate the refusal.
    mockUserQuery.mockResolvedValue([owner('owner-1'), owner('owner-2')]);
    // The transaction ctx handed to `operation` needs a working `get` so the
    // audited write actually lands.
    mockCtx.get.mockResolvedValue({ id: 'owner-1', exists: () => true, data: () => owner('owner-1') });
    // The transaction ctx is the real one handed to `operation`; give its
    // `get`/`update` a working default so the audited write actually lands.
    mockCtx.get.mockResolvedValue({ id: 'owner-1', exists: () => true, data: () => owner('owner-1') });
    mockCtx.update.mockImplementation(() => undefined);
  });

  // 1 ---------------------------------------------------------------------
  it('refuses to deactivate the last active owner and writes nothing', async () => {
    mockUserQuery.mockResolvedValue([owner('owner-1')]);
    await expect(
      newService().updateWithAudit('owner-1', { isActive: false }, 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(LAST_OWNER);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  // 2 ---------------------------------------------------------------------
  it('refuses owner SELF-deactivation when that owner is the last one', async () => {
    // The target IS the caller: a self-lockout, not a third-party offboarding.
    mockUserQuery.mockResolvedValue([owner('owner-1')]);
    await expect(
      newService().updateWithAudit('owner-1', { isActive: false }, 'owner-1', 'owner@example.com'),
    ).rejects.toThrow(LAST_OWNER);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  // 3 ---------------------------------------------------------------------
  it('allows owner deactivation while another active owner remains', async () => {
    mockUserQuery.mockResolvedValue([owner('owner-1'), owner('owner-2')]);
    await expect(
      newService().updateWithAudit('owner-1', { isActive: false }, 'actor-1', 'actor@example.com'),
    ).resolves.toBeUndefined();
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.update).toHaveBeenCalled();
  });

  // 4 ---------------------------------------------------------------------
  it('allows deactivating a non-owner without consulting the floor for a refusal', async () => {
    mockUserQuery.mockResolvedValue([owner('owner-1')]);
    await expect(
      newService().updateWithAudit('staff-1', { isActive: false }, 'actor-1', 'actor@example.com'),
    ).resolves.toBeUndefined();
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  // 5 ---------------------------------------------------------------------
  it('refuses to soft-delete the last active owner', async () => {
    // A soft-deleted account is refused at session resolution too, so this is
    // as final as deactivation and must be guarded as well.
    mockUserQuery.mockResolvedValue([owner('owner-1')]);
    await expect(
      newService().softDeleteWithAudit('owner-1', 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(LAST_OWNER);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  // 6 ---------------------------------------------------------------------
  it('rejects an unauthorized caller BEFORE any user is read', async () => {
    mockRequirePermission.mockRejectedValue(new Error('Missing required permission: users:write'));
    await expect(
      newService().updateWithAudit('owner-1', { isActive: false }, 'nope', 'nope@example.com'),
    ).rejects.toThrow(/users:write/);
    expect(mockUserQuery).not.toHaveBeenCalled();
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  it('requires users:delete — not merely users:write — to soft-delete', async () => {
    const seen: string[] = [];
    mockRequirePermission.mockImplementation(async (p: string) => {
      seen.push(p);
      throw new Error(`Missing required permission: ${p}`);
    });
    await expect(
      newService().softDeleteWithAudit('staff-1', 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(/users:delete/);
    expect(seen).toEqual(['users:delete']);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  // 7 ---------------------------------------------------------------------
  it('does not refuse when the deployment is ALREADY out of owners (deadlock escape)', async () => {
    // Refusing here would make an already-locked-out deployment unrecoverable
    // from the UI. Only the transition out of a healthy state is prevented.
    mockUserQuery.mockResolvedValue([user({ id: 'owner-1', roleId: 'owner', isActive: false })]);
    await expect(
      newService().updateWithAudit('staff-1', { isActive: false }, 'actor-1', 'actor@example.com'),
    ).resolves.toBeUndefined();
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  // 8 ---------------------------------------------------------------------
  it('restore is unaffected: it only ever sets isActive true', async () => {
    mockGetById.mockResolvedValue(user({ id: 'gone-1', roleId: 'staff-role', deletedAt: { __ts: 1 } }));
    mockUserQuery.mockResolvedValue([owner('owner-1')]);
    await expect(
      newService().restoreUser('gone-1', 'actor-1', 'actor@example.com'),
    ).resolves.toBeUndefined();
    // A restore cannot remove an owner, so it must not consult the floor.
    expect(mockUserQuery).not.toHaveBeenCalled();
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  // Floor semantics -------------------------------------------------------
  it('does not count a soft-deleted owner as an active owner', async () => {
    mockUserQuery.mockResolvedValue([owner('owner-1'), owner('owner-2', { deletedAt: { __ts: 1 } })]);
    await expect(
      newService().updateWithAudit('owner-1', { isActive: false }, 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(LAST_OWNER);
  });

  it('does not count a deactivated owner as an active owner', async () => {
    mockUserQuery.mockResolvedValue([owner('owner-1'), owner('owner-2', { isActive: false })]);
    await expect(
      newService().updateWithAudit('owner-1', { isActive: false }, 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(LAST_OWNER);
  });

  it('a role that merely CONTAINS roles:write is not an owner', async () => {
    // Only roleId === 'owner' is protected. A custom admin role is a normal
    // user as far as this floor is concerned.
    mockUserQuery.mockResolvedValue([
      owner('owner-1'),
      user({ id: 'admin-2', roleId: 'admin-role' }),
    ]);
    await expect(
      newService().updateWithAudit('owner-1', { isActive: false }, 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(LAST_OWNER);
  });

  it('does not count for isActive: true, which cannot remove an owner', async () => {
    // Only `isActive: false` removes access. Counting for a reactivation (or a
    // no-op) would refuse the last owner's own `isActive: true` write.
    mockUserQuery.mockResolvedValue([owner('owner-1')]);
    await expect(
      newService().updateWithAudit('owner-1', { isActive: true }, 'actor-1', 'actor@example.com'),
    ).resolves.toBeUndefined();
    expect(mockUserQuery).not.toHaveBeenCalled();
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  it('runs the count only for isActive payloads, not for profile edits', async () => {
    // UsersPage reuses updateWithAudit for displayName/phone. A full users scan
    // on every profile save would be a real cost against the daily read budget.
    await newService().updateWithAudit(
      'owner-1', { displayName: 'New Name', phone: '0100' }, 'actor-1', 'actor@example.com',
    );
    expect(mockUserQuery).not.toHaveBeenCalled();
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  it('still refuses an unauthorized profile edit', async () => {
    // Skipping the count must not skip the permission check.
    mockRequirePermission.mockRejectedValue(new Error('Missing required permission: users:write'));
    await expect(
      newService().updateWithAudit('staff-1', { displayName: 'X' }, 'nope', 'nope@example.com'),
    ).rejects.toThrow(/users:write/);
  });

  it('reads provisioned users as a single non-deleted collection query', async () => {
    await newService().updateWithAudit('owner-1', { isActive: false }, 'actor-1', 'actor@example.com');
    expect(mockUserQuery).toHaveBeenCalledTimes(1);
    // The constraints carry the ONLY server-side filter: isActive is applied in
    // the browser, because pairing it with deletedAt needs the undeployed
    // users(isActive, deletedAt, displayName) composite.
    const call = mockUserQuery.mock.calls[0]?.[0] as { constraints: Array<{ field: string; op: string; value: unknown }> };
    expect(call.constraints).toEqual([{ field: 'deletedAt', op: '==', value: null }]);
  });

  it('documents the READ-then-WRITE limitation rather than claiming atomicity', () => {
    // The guard reads outside the write transaction because TransactionContext
    // has no query(). Two concurrent deactivations of two different owners can
    // therefore both pass. This is asserted as a property of the implementation
    // (the count happens before the transaction opens) so the limitation cannot
    // be quietly forgotten.
    const order: string[] = [];
    mockUserQuery.mockImplementation(async () => { order.push('count'); return [owner('owner-1'), owner('owner-2')]; });
    mockRunBusinessTransaction.mockImplementation(async ({ operation }: { operation: (c: typeof mockCtx) => Promise<unknown> }) => {
      order.push('txn');
      return operation(mockCtx);
    });
    return newService()
      .updateWithAudit('owner-1', { isActive: false }, 'actor-1', 'actor@example.com')
      .then(() => {
        expect(order).toEqual(['count', 'txn']);
      });
  });
});
