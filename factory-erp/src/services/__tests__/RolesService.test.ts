import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockGetById = vi.fn();
const mockGetAll = vi.fn();
const mockDeleteDoc = vi.fn();
const mockRunBusinessTransaction = vi.hoisted(() => vi.fn());
// PHASE 3: RolesService now gates every mutation on AuthorizationService and
// reads the `users` collection for the last-roles:write floor, so the harness
// needs both surfaces.
const mockRequirePermission = vi.hoisted(() => vi.fn());
const mockInvalidateCache = vi.hoisted(() => vi.fn());
const mockUserQuery = vi.hoisted(() => vi.fn());
const mockCtx = vi.hoisted(() => ({
  userId: 'actor-1',
  userEmail: 'actor@example.com',
  get: vi.fn(),
  set: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  docRef: vi.fn((path: string, id: string) => ({ id, col: path })),
}));

vi.mock('firebase/firestore', () => ({
  where: vi.fn(),
  doc: vi.fn((first: { collectionName?: string; id: string }, second?: string, third?: string) => ({
    id: third ?? second ?? 'auto-1',
    col: second ?? first.collectionName ?? first.id,
  })),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  serverTimestamp: vi.fn(() => ({ __sentinel: 'serverTimestamp' })),
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: (...args: unknown[]) => mockRunBusinessTransaction(...args),
}));

// PHASE 3: RolesService imports AuthorizationService, which reaches
// ../lib/firebase and constructs a Firestore client at import time. Mocked
// directly so the permission gate is observable and no client is built.
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
    invalidateCache: (...args: unknown[]) => mockInvalidateCache(...args),
    clearCache: vi.fn(),
  },
}));

vi.mock('../lib/firebase', () => ({ db: {}, auth: {} }));

vi.mock('../BaseService', () => ({
  BaseService: class {
    protected collectionName: string;

    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }

    getCollectionRef = () => ({ id: this.collectionName, collectionName: this.collectionName });
    getDocRef = (id: string) => ({ id, col: this.collectionName });
    getById = (...args: unknown[]) => mockGetById(...args);
    getAll = (...args: unknown[]) => mockGetAll(...args);
    /** PHASE 3: the `users` read behind the last-roles:write floor. */
    query = (...args: unknown[]) => mockUserQuery(...args);
  },
}));

const { RolesService } = await import('../RolesService');

const STORED_ROLE = {
  id: 'custom-role',
  name: 'Custom',
  description: 'Custom role',
  permissions: ['products:read'],
  isSystem: false,
  isActive: true,
};

interface AuditShape {
  action: string;
  resource: string;
  resourceId: string | ((result: unknown) => string);
  metadata: Record<string, unknown> | ((result: unknown) => Record<string, unknown>);
}

function auditOf(index = 0): AuditShape {
  const options = mockRunBusinessTransaction.mock.calls[index]?.[0] as { audit: AuditShape };
  return options.audit;
}

function projectionSetCall() {
  return mockCtx.set.mock.calls.find((call) => (call[0] as { col?: string })?.col === 'role_permission_index');
}

function projectionDeleteCall() {
  return mockCtx.delete.mock.calls.find((call) => (call[0] as { col?: string })?.col === 'role_permission_index');
}

function partialUpdate(svc: RolesService, id: string, data: Record<string, unknown>) {
  return (svc as unknown as {
    updateRole: (id: string, input: unknown, u: string, e: string) => Promise<void>;
  }).updateRole(id, data, 'actor-1', 'actor@example.com');
}

describe('RolesService audited role mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    mockCtx.get.mockResolvedValue({
      id: 'custom-role',
      exists: () => true,
      data: () => STORED_ROLE,
    });
    mockGetById.mockResolvedValue(STORED_ROLE);
    mockGetAll.mockResolvedValue([STORED_ROLE]);
    // PHASE 3: default gate + floor state. The caller holds roles:write, and one
    // active user holds the role, so the last-authority floor is satisfied and
    // these pre-existing assertions keep testing auditing rather than the new
    // guards (which have their own describe below).
    mockRequirePermission.mockResolvedValue({
      userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin-role',
      permissions: ['roles:write', 'roles:read'],
    });
    mockUserQuery.mockResolvedValue([
      { id: 'holder-1', firebaseUid: 'holder-1', email: 'h1@x.test', displayName: 'H1', roleId: 'custom-role', isActive: true, deletedAt: null },
    ]);
  });

  it('writes a role creation and its audit in one transaction', async () => {
    const svc = new RolesService();

    await svc.createRole(
      { name: 'Warehouse', description: 'Warehouse staff', permissions: ['inventory:read'] },
      'actor-1',
      'actor@example.com',
    );

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'auto-1', col: 'roles' },
      {
        name: 'Warehouse',
        description: 'Warehouse staff',
        permissions: ['inventory:read'],
        isSystem: false,
        isActive: true,
        deletedAt: null,
        createdAt: { __sentinel: 'serverTimestamp' },
        updatedAt: { __sentinel: 'serverTimestamp' },
        createdBy: 'actor-1',
      },
    );
    const audit = auditOf();
    expect(audit.action).toBe('create');
    expect(audit.resource).toBe('roles');
  });

  it('audits a permission change with the before/after snapshots', async () => {
    const svc = new RolesService();

    await svc.updateRole(
      'custom-role',
      { name: 'Custom', description: 'Custom role', permissions: ['products:read', 'roles:write'] },
      'actor-1',
      'actor@example.com',
    );

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.update).toHaveBeenCalledWith(
      { id: 'custom-role', col: 'roles' },
      {
        name: 'Custom',
        description: 'Custom role',
        permissions: ['products:read', 'roles:write'],
        updatedBy: 'actor-1',
        updatedAt: { __sentinel: 'serverTimestamp' },
      },
    );
    const audit = auditOf();
    expect(audit).toMatchObject({ action: 'update', resource: 'roles', resourceId: 'custom-role' });
    const metadata = audit.metadata({ before: STORED_ROLE, after: { permissions: ['products:read', 'roles:write'] } }) as {
      before: { permissions: string[] };
      after: { permissions: string[] };
    };
    expect(metadata.before.permissions).toEqual(['products:read']);
    expect(metadata.after.permissions).toEqual(['products:read', 'roles:write']);
  });

  it('deactivates a role instead of deleting it, and audits it', async () => {
    const svc = new RolesService();

    await svc.deactivateRole('custom-role', 'actor-1', 'actor@example.com');

    expect(mockDeleteDoc).not.toHaveBeenCalled();
    expect(mockCtx.update).toHaveBeenCalledWith(
      { id: 'custom-role', col: 'roles' },
      { isActive: false, updatedBy: 'actor-1', updatedAt: { __sentinel: 'serverTimestamp' } },
    );
    const audit = auditOf();
    expect(audit).toMatchObject({ action: 'update', resource: 'roles', resourceId: 'custom-role' });
    const metadata = audit.metadata({ before: STORED_ROLE, after: { isActive: false } }) as {
      before: { isActive: boolean };
      after: { isActive: boolean };
    };
    expect(metadata.after.isActive).toBe(false);
  });

  it('reactivates a deactivated role', async () => {
    const svc = new RolesService();

    await svc.reactivateRole('custom-role', 'actor-1', 'actor@example.com');

    expect(mockCtx.update).toHaveBeenCalledWith(
      { id: 'custom-role', col: 'roles' },
      { isActive: true, updatedBy: 'actor-1', updatedAt: { __sentinel: 'serverTimestamp' } },
    );
  });

  it('accepts an update payload that does not mention isSystem', async () => {
    const svc = new RolesService();

    await svc.updateRole(
      'custom-role',
      { name: 'Renamed', description: 'd', permissions: [] },
      'actor-1',
      'actor@example.com',
    );

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.update).toHaveBeenCalledWith(
      { id: 'custom-role', col: 'roles' },
      { name: 'Renamed', description: 'd', permissions: [], updatedBy: 'actor-1', updatedAt: { __sentinel: 'serverTimestamp' } },
    );
  });

  it('refuses to flip isSystem', async () => {
    const svc = new RolesService();

    await expect(
      (svc as unknown as { updateRole: (id: string, input: unknown, u: string, e: string) => Promise<void> })
        .updateRole('custom-role', { name: 'X', isSystem: true }, 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(/isSystem/);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  it('refuses a create payload that tries to mint a system role', async () => {
    const svc = new RolesService();

    await expect(
      (svc as unknown as { createRole: (input: unknown, u: string, e: string) => Promise<unknown> })
        .createRole({ name: 'X', isSystem: true }, 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(/isSystem/);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  it('always stamps isSystem false and isActive true on a new role', async () => {
    const svc = new RolesService();

    await svc.createRole(
      { name: 'Warehouse', description: 'd', permissions: ['inventory:read'] },
      'actor-1',
      'actor@example.com',
    );

    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'auto-1', col: 'roles' },
      expect.objectContaining({ isSystem: false, isActive: true }),
    );
  });

  it('treats a missing isActive flag as active (legacy documents keep working)', () => {
    expect(RolesService.isRoleUsable({ isActive: true })).toBe(true);
    expect(RolesService.isRoleUsable({})).toBe(true);
    expect(RolesService.isRoleUsable({ isActive: false })).toBe(false);
    expect(RolesService.isRoleUsable(null)).toBe(false);
    expect(RolesService.isRoleUsable(undefined)).toBe(false);
  });
});

describe('RolesService role permission projection', () => {
  beforeEach(() => {
    // PHASE 3: default gate + floor state. The caller holds roles:write, and one
    // active user holds the role, so the last-authority floor is satisfied and
    // these pre-existing assertions keep testing auditing rather than the new
    // guards (which have their own describe below).
    mockRequirePermission.mockResolvedValue({
      userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin-role',
      permissions: ['roles:write', 'roles:read'],
    });
    mockUserQuery.mockResolvedValue([
      { id: 'holder-1', firebaseUid: 'holder-1', email: 'h1@x.test', displayName: 'H1', roleId: 'custom-role', isActive: true, deletedAt: null },
    ]);
    vi.clearAllMocks();
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    mockCtx.get.mockResolvedValue({
      id: 'custom-role',
      exists: () => true,
      data: () => STORED_ROLE,
    });
    mockGetById.mockResolvedValue(STORED_ROLE);
    mockGetAll.mockResolvedValue([STORED_ROLE]);
  });

  it('projects a created role in the same transaction as the role write', async () => {
    const svc = new RolesService();

    await svc.createRole(
      { name: 'Warehouse', description: 'Warehouse staff', permissions: ['inventory:read'] },
      'actor-1',
      'actor@example.com',
    );

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'auto-1', col: 'role_permission_index' },
      {
        roleId: 'auto-1',
        permissions: ['inventory:read'],
        // `project()` reads the existing projection first so it can PRESERVE
        // createdAt; this harness answers every ctx.get with the role document, so
        // the preservation branch falls back to the creation values. The
        // preservation semantics themselves are asserted in
        // RolePermissionIndexService.test.ts.
        createdAt: { __sentinel: 'serverTimestamp' },
        createdBy: 'actor-1',
        updatedAt: { __sentinel: 'serverTimestamp' },
      },
    );
  });

  it('reads the projection before ANY write, so the transaction satisfies read-before-write', async () => {
    const svc = new RolesService();

    await svc.createRole(
      { name: 'Warehouse', description: 'Warehouse staff', permissions: ['inventory:read'] },
      'actor-1',
      'actor@example.com',
    );

    // Firestore's rule is transaction-wide, not per document: the projection
    // read is legal only while no write has been issued yet. Writing the role
    // first aborted every role create with `failed-precondition: Firestore
    // transactions require all reads to be executed before all writes`.
    const firstWrite = Math.min(
      ...mockCtx.set.mock.invocationCallOrder,
      ...mockCtx.update.mock.invocationCallOrder,
    );
    const lastRead = Math.max(...mockCtx.get.mock.invocationCallOrder);
    expect(mockCtx.get).toHaveBeenCalledWith({ id: 'auto-1', col: 'role_permission_index' });
    expect(lastRead).toBeLessThan(firstWrite);
  });

  it('reads the projection before ANY write on update too', async () => {
    const svc = new RolesService();

    await svc.updateRole(
      'custom-role',
      { name: 'Custom', description: 'Custom role', permissions: ['products:read', 'roles:write'] },
      'actor-1',
      'actor@example.com',
    );

    const firstWrite = Math.min(
      ...mockCtx.set.mock.invocationCallOrder,
      ...mockCtx.update.mock.invocationCallOrder,
    );
    const lastRead = Math.max(...mockCtx.get.mock.invocationCallOrder);
    expect(lastRead).toBeLessThan(firstWrite);
  });

  it('re-projects the permission set on update, in the same transaction', async () => {
    const svc = new RolesService();

    await svc.updateRole(
      'custom-role',
      { name: 'Custom', description: 'Custom role', permissions: ['products:read', 'roles:write'] },
      'actor-1',
      'actor@example.com',
    );

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'custom-role', col: 'role_permission_index' },
      {
        roleId: 'custom-role',
        permissions: ['products:read', 'roles:write'],
        createdAt: { __sentinel: 'serverTimestamp' },
        createdBy: 'actor-1',
        updatedAt: { __sentinel: 'serverTimestamp' },
      },
    );
  });

  it('keeps the stored permission set when an update does not mention permissions', async () => {
    mockCtx.get.mockResolvedValue({
      id: 'custom-role',
      exists: () => true,
      data: () => ({ ...STORED_ROLE, permissions: ['inventory:read', 'inventory:write'] }),
    });
    const svc = new RolesService();

    await partialUpdate(svc, 'custom-role', { name: 'Renamed' });

    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'custom-role', col: 'role_permission_index' },
      expect.objectContaining({ permissions: ['inventory:read', 'inventory:write'] }),
    );
  });

  it('removes the projection on deactivation so the role stops being a target', async () => {
    const svc = new RolesService();

    await svc.deactivateRole('custom-role', 'actor-1', 'actor@example.com');

    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
    expect(mockCtx.delete).toHaveBeenCalledWith({ id: 'custom-role', col: 'role_permission_index' });
    expect(projectionSetCall()).toBeUndefined();
  });

  it('restores the projection on reactivation, from the role still stored', async () => {
    mockCtx.get.mockResolvedValue({
      id: 'custom-role',
      exists: () => true,
      data: () => ({ ...STORED_ROLE, isActive: false }),
    });
    const svc = new RolesService();

    await svc.reactivateRole('custom-role', 'actor-1', 'actor@example.com');

    expect(mockCtx.set).toHaveBeenCalledWith(
      { id: 'custom-role', col: 'role_permission_index' },
      {
        roleId: 'custom-role',
        permissions: ['products:read'],
        createdAt: { __sentinel: 'serverTimestamp' },
        createdBy: 'actor-1',
        updatedAt: { __sentinel: 'serverTimestamp' },
      },
    );
    expect(mockCtx.delete).not.toHaveBeenCalled();
  });

  it('keeps a legacy role without isActive projectable, and drops one that is already inactive', async () => {
    mockCtx.get.mockResolvedValue({
      id: 'custom-role',
      exists: () => true,
      data: () => ({ ...STORED_ROLE, isActive: undefined }),
    });
    const svc = new RolesService();
    await partialUpdate(svc, 'custom-role', { name: 'Renamed' });
    expect(projectionSetCall()).toBeDefined();

    vi.clearAllMocks();
    mockCtx.get.mockResolvedValue({
      id: 'custom-role',
      exists: () => true,
      data: () => ({ ...STORED_ROLE, isActive: false }),
    });
    await partialUpdate(svc, 'custom-role', { description: 'still retired' });
    expect(projectionDeleteCall()).toBeDefined();
    expect(projectionSetCall()).toBeUndefined();
  });

  it('aborts the whole role mutation when the projection cannot be written', async () => {
    mockCtx.docRef.mockImplementationOnce(() => {
      throw new Error('projection write denied');
    });
    const svc = new RolesService();

    await expect(partialUpdate(svc, 'custom-role', { name: 'X' })).rejects.toThrow(/projection write denied/);
    expect(mockCtx.set).not.toHaveBeenCalled();
  });
});

// ???????????????????????????????????????????????????????????????????????????
// Phase 3 — roles authorization hardening
// ???????????????????????????????????????????????????????????????????????????

describe('RolesService — roles:write authorization', () => {
  const withCaller = (permissions: string[]) =>
    mockRequirePermission.mockResolvedValue({
      userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin-role', permissions,
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    mockCtx.get.mockResolvedValue({ id: 'custom-role', exists: () => true, data: () => STORED_ROLE });
    mockGetById.mockResolvedValue(STORED_ROLE);
    mockGetAll.mockResolvedValue([STORED_ROLE]);
    withCaller(['roles:write']);
    mockUserQuery.mockResolvedValue([
      { id: 'holder-1', firebaseUid: 'holder-1', email: 'h1@x.test', displayName: 'H1', roleId: 'custom-role', isActive: true, deletedAt: null },
    ]);
  });

  it('requires exactly the roles:write permission on every mutation', async () => {
    const svc = new RolesService();
    await svc.createRole({ name: 'W', description: 'd', permissions: ['inventory:read'] }, 'actor-1', 'actor@example.com');
    await svc.updateRole('custom-role', { name: 'C', description: 'd', permissions: ['products:read'] }, 'actor-1', 'actor@example.com');
    await svc.deactivateRole('custom-role', 'actor-1', 'actor@example.com');
    await svc.reactivateRole('custom-role', 'actor-1', 'actor@example.com');

    expect(mockRequirePermission).toHaveBeenCalledTimes(4);
    for (const call of mockRequirePermission.mock.calls) {
      expect(call[0]).toBe('roles:write');
    }
  });

  it('rejects createRole when the caller lacks roles:write, and writes nothing', async () => {
    mockRequirePermission.mockRejectedValue(new Error('Missing required permission: roles:write'));
    const svc = new RolesService();

    await expect(
      svc.createRole({ name: 'X', description: 'd', permissions: [] }, 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(/roles:write/);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
    expect(mockCtx.set).not.toHaveBeenCalled();
  });

  it('rejects updateRole, deactivateRole and reactivateRole when the caller lacks roles:write', async () => {
    const svc = new RolesService();
    mockRequirePermission.mockRejectedValue(new Error('Missing required permission: roles:write'));

    await expect(svc.updateRole('custom-role', { name: 'X', description: 'd', permissions: [] }, 'a', 'a@b')).rejects.toThrow(/roles:write/);
    await expect(svc.deactivateRole('custom-role', 'a', 'a@b')).rejects.toThrow(/roles:write/);
    await expect(svc.reactivateRole('custom-role', 'a', 'a@b')).rejects.toThrow(/roles:write/);

    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  it('rejects a mutation from an unauthenticated caller (NOT_AUTHENTICATED)', async () => {
    mockRequirePermission.mockRejectedValue(Object.assign(new Error('User is not authenticated'), { code: 'NOT_AUTHENTICATED' }));
    const svc = new RolesService();

    await expect(svc.deactivateRole('custom-role', 'a', 'a@b')).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' });
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  it('does not protect reads with roles:write', async () => {
    const svc = new RolesService();
    await svc.getAllRoles();
    expect(mockRequirePermission).not.toHaveBeenCalled();
  });
});

describe('RolesService — system roles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    mockCtx.get.mockResolvedValue({ id: 'x', exists: () => true, data: () => STORED_ROLE });
    mockRequirePermission.mockResolvedValue({
      userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin-role', permissions: ['roles:write'],
    });
    mockUserQuery.mockResolvedValue([
      { id: 'holder-1', firebaseUid: 'holder-1', email: 'h1@x.test', displayName: 'H1', roleId: 'admin-role', isActive: true, deletedAt: null },
    ]);
  });

  it('refuses to reconfigure a system role', async () => {
    mockGetById.mockResolvedValue({ ...STORED_ROLE, id: 'admin-role', isSystem: true });
    mockGetAll.mockResolvedValue([{ ...STORED_ROLE, id: 'admin-role', isSystem: true }]);
    const svc = new RolesService();

    await expect(
      svc.updateRole('admin-role', { name: 'Hacked', description: 'd', permissions: ['users:delete'] }, 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(/system role/i);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  it('refuses to deactivate a system role', async () => {
    mockGetById.mockResolvedValue({ ...STORED_ROLE, id: 'admin-role', isSystem: true });
    const svc = new RolesService();

    await expect(svc.deactivateRole('admin-role', 'actor-1', 'actor@example.com'))
      .rejects.toThrow(/system role/i);
    expect(mockCtx.update).not.toHaveBeenCalled();
  });

  it('permits reactivation of a system role, so a stranded one is recoverable', async () => {
    mockGetById.mockResolvedValue({ ...STORED_ROLE, id: 'admin-role', isSystem: true, isActive: false });
    const svc = new RolesService();

    await svc.reactivateRole('admin-role', 'actor-1', 'actor@example.com');
    expect(mockCtx.update).toHaveBeenCalledWith(
      { id: 'admin-role', col: 'roles' },
      { isActive: true, updatedBy: 'actor-1', updatedAt: { __sentinel: 'serverTimestamp' } },
    );
  });

  it('allows a normal (non-system) role to be reconfigured when authorized', async () => {
    mockGetById.mockResolvedValue({ ...STORED_ROLE, isSystem: false });
    mockGetAll.mockResolvedValue([{ ...STORED_ROLE, isSystem: false }]);
    const svc = new RolesService();

    await svc.updateRole('custom-role', { name: 'Renamed', description: 'd', permissions: ['products:read'] }, 'actor-1', 'actor@example.com');
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  it('rejects a mutation of a role that does not exist', async () => {
    mockGetById.mockResolvedValue(null);
    const svc = new RolesService();
    await expect(svc.deactivateRole('ghost', 'actor-1', 'actor@example.com')).rejects.toThrow(/not found/i);
  });
});

describe('RolesService — last effective roles:write holder floor', () => {
  const role = (id: string, permissions: string[], isActive = true) => ({
    id, name: id, description: '', permissions, isSystem: false, isActive,
  });
  const user = (id: string, roleId: string, isActive = true, deletedAt: unknown = null) => ({
    id, firebaseUid: id, email: `${id}@x.test`, displayName: id, roleId, isActive, deletedAt,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    mockCtx.get.mockResolvedValue({ id: 'r', exists: () => true, data: () => role('r', ['roles:write']) });
    mockRequirePermission.mockResolvedValue({
      userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin-role', permissions: ['roles:write'],
    });
  });

  it('1. rejects deactivating the role holding the ONLY effective roles:write', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write', 'users:read'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write', 'users:read']));
    mockUserQuery.mockResolvedValue([user('u1', 'r')]);
    const svc = new RolesService();

    await expect(svc.deactivateRole('r', 'actor-1', 'actor@example.com'))
      .rejects.toThrow(/last active account able to manage roles/i);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  it('1b. rejects removing roles:write from the only role that grants it', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write', 'users:read'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write', 'users:read']));
    mockUserQuery.mockResolvedValue([user('u1', 'r')]);
    const svc = new RolesService();

    await expect(
      svc.updateRole('r', { name: 'r', description: '', permissions: ['users:read'] }, 'actor-1', 'actor@example.com'),
    ).rejects.toThrow(/last active account able to manage roles/i);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
  });

  it('2. allows removing authority when a SECOND active holder exists on another role', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write']), role('backup', ['roles:write', 'users:read'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write']));
    mockUserQuery.mockResolvedValue([user('u1', 'r'), user('u2', 'backup')]);
    const svc = new RolesService();

    await svc.updateRole('r', { name: 'r', description: '', permissions: ['users:read'] }, 'actor-1', 'actor@example.com');
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  it('3. rejects deactivating one of two roles when the OTHER role is inactive', async () => {
    // Effective permissions, not names: `backup` grants roles:write on paper but
    // is deactivated, so it grants nothing, so `r` is the only real authority.
    mockGetAll.mockResolvedValue([role('r', ['roles:write']), role('backup', ['roles:write'], false)]);
    mockGetById.mockResolvedValue(role('r', ['roles:write']));
    mockUserQuery.mockResolvedValue([user('u1', 'r'), user('u2', 'backup')]);
    const svc = new RolesService();

    await expect(svc.deactivateRole('r', 'actor-1', 'actor@example.com'))
      .rejects.toThrow(/last active account able to manage roles/i);
  });

  it('4. allows deactivating a role when another ACTIVE holder remains', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write']), role('backup', ['roles:write'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write']));
    mockUserQuery.mockResolvedValue([user('u1', 'r'), user('u2', 'backup')]);
    const svc = new RolesService();

    await svc.deactivateRole('r', 'actor-1', 'actor@example.com');
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  it('5. allows removing roles:write from one role while another still grants it', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write', 'users:read']), role('keep', ['roles:write'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write', 'users:read']));
    mockUserQuery.mockResolvedValue([user('u1', 'keep')]);
    const svc = new RolesService();

    await svc.updateRole('r', { name: 'r', description: '', permissions: ['users:read'] }, 'actor-1', 'actor@example.com');
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  // The three tests below all use the same shape: one ACTIVE holder of the role
  // being deactivated (so `before` is 1 and the floor is armed), plus a second
  // candidate on a different role who is inactive / soft-deleted / a deactivated
  // owner. If the filter were wrong and that second candidate counted, `after`
  // would be 1 and the mutation would be ALLOWED — so each test fails if the
  // filter is removed.

  it('6. an INACTIVE user does not count as a holder', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write']), role('backup', ['roles:write'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write']));
    mockUserQuery.mockResolvedValue([user('u1', 'r'), user('u2', 'backup', false)]);
    const svc = new RolesService();

    // before = 1 (u1), after = 0 (u2 is inactive) -> refused.
    await expect(svc.deactivateRole('r', 'actor-1', 'actor@example.com'))
      .rejects.toThrow(/last active account able to manage roles/i);
  });

  it('6b. a SOFT-DELETED user does not count as a holder', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write']), role('backup', ['roles:write'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write']));
    mockUserQuery.mockResolvedValue([user('u1', 'r'), user('u2', 'backup', true, new Date())]);
    const svc = new RolesService();

    await expect(svc.deactivateRole('r', 'actor-1', 'actor@example.com'))
      .rejects.toThrow(/last active account able to manage roles/i);
  });

  it('7. an active owner holder satisfies the floor, because owner can restore any role', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write']), role('backup', ['roles:write'], false)]);
    mockGetById.mockResolvedValue(role('r', ['roles:write']));
    mockUserQuery.mockResolvedValue([user('owner-1', 'owner')]);
    const svc = new RolesService();

    await svc.deactivateRole('r', 'actor-1', 'actor@example.com');
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  it('7b. a DEACTIVATED owner does not satisfy the floor', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write']), role('backup', ['roles:write'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write']));
    mockUserQuery.mockResolvedValue([user('u1', 'r'), user('owner-1', 'owner', false)]);
    const svc = new RolesService();

    // The active owner is the only thing that would have kept authority alive.
    await expect(svc.deactivateRole('r', 'actor-1', 'actor@example.com'))
      .rejects.toThrow(/last active account able to manage roles/i);
  });

  it('does not deadlock a deployment that has ALREADY lost its last holder', async () => {
    // Before = 0, so the floor must not refuse: refusing would freeze role
    // administration forever, including the edit that would restore authority.
    mockGetAll.mockResolvedValue([role('r', ['users:read'])]);
    mockGetById.mockResolvedValue(role('r', ['users:read']));
    mockUserQuery.mockResolvedValue([user('u1', 'r')]);
    const svc = new RolesService();

    await svc.deactivateRole('r', 'actor-1', 'actor@example.com');
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  it('creating a role never trips the floor (creation only adds authority)', async () => {
    mockGetAll.mockResolvedValue([role('r', ['roles:write'])]);
    mockUserQuery.mockResolvedValue([user('u1', 'r')]);
    const svc = new RolesService();

    await svc.createRole({ name: 'New', description: 'd', permissions: ['roles:write'] }, 'actor-1', 'actor@example.com');
    expect(mockRunBusinessTransaction).toHaveBeenCalledTimes(1);
  });

  it('reads the users collection rather than the role_permission_index projection', async () => {
    // A second roles:write holder exists so the floor is not what is under test.
    mockGetAll.mockResolvedValue([role('r', ['roles:write']), role('keep', ['roles:write'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write']));
    mockUserQuery.mockResolvedValue([user('u1', 'keep')]);
    const svc = new RolesService();

    await svc.updateRole('r', { name: 'r', description: '', permissions: ['users:read'] }, 'actor-1', 'actor@example.com');
    expect(mockUserQuery).toHaveBeenCalled();
    const writtenCollections = [
      ...mockCtx.set.mock.calls.map((c) => (c[0] as { col?: string })?.col),
      ...mockCtx.update.mock.calls.map((c) => (c[0] as { col?: string })?.col),
    ];
    // The projection is still written (it is a notification cache), but the
    // floor never reads it, and no users document is ever written.
    expect(writtenCollections).not.toContain('users');
  });
});

describe('RolesService — role-mutation cache invalidation', () => {
  const role = (id: string, permissions: string[]) => ({
    id, name: id, description: '', permissions, isSystem: false, isActive: true,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    mockRequirePermission.mockResolvedValue({
      userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin-role', permissions: ['roles:write'],
    });
    mockGetAll.mockResolvedValue([role('r', ['roles:write']), role('keep', ['roles:write'])]);
    mockGetById.mockResolvedValue(role('r', ['roles:write']));
  });

  it('invalidates the cached context of every holder of the mutated role, and nobody else', async () => {
    mockUserQuery.mockResolvedValue([
      { id: 'h1', firebaseUid: 'h1', email: 'h1@x.test', displayName: 'H1', roleId: 'r', isActive: true, deletedAt: null },
      { id: 'h2', firebaseUid: 'h2', email: 'h2@x.test', displayName: 'H2', roleId: 'r', isActive: true, deletedAt: null },
      { id: 'z1', firebaseUid: 'z1', email: 'z1@x.test', displayName: 'Z1', roleId: 'keep', isActive: true, deletedAt: null },
    ]);
    const svc = new RolesService();

    await svc.updateRole('r', { name: 'r', description: '', permissions: ['users:read'] }, 'actor-1', 'actor@example.com');

    const invalidated = mockInvalidateCache.mock.calls.map((c) => c[0]).sort();
    expect(invalidated).toEqual(['h1', 'h2']);
  });

  it('invalidates holders on deactivation as well', async () => {
    mockUserQuery.mockResolvedValue([
      { id: 'h1', firebaseUid: 'h1', email: 'h1@x.test', displayName: 'H1', roleId: 'r', isActive: true, deletedAt: null },
      { id: 'z1', firebaseUid: 'z1', email: 'z1@x.test', displayName: 'Z1', roleId: 'keep', isActive: true, deletedAt: null },
    ]);
    const svc = new RolesService();

    await svc.deactivateRole('r', 'actor-1', 'actor@example.com');
    expect(mockInvalidateCache.mock.calls.map((c) => c[0])).toEqual(['h1']);
  });

  it('does not invalidate anything for a role that has no holders', async () => {
    mockUserQuery.mockResolvedValue([
      { id: 'z1', firebaseUid: 'z1', email: 'z1@x.test', displayName: 'Z1', roleId: 'keep', isActive: true, deletedAt: null },
    ]);
    const svc = new RolesService();

    await svc.updateRole('r', { name: 'r', description: '', permissions: ['users:read'] }, 'actor-1', 'actor@example.com');
    expect(mockInvalidateCache).not.toHaveBeenCalled();
  });

  it('a refused mutation creates no audit entry and invalidates nothing', async () => {
    mockRequirePermission.mockRejectedValue(new Error('Missing required permission: roles:write'));
    mockUserQuery.mockResolvedValue([
      { id: 'h1', firebaseUid: 'h1', email: 'h1@x.test', displayName: 'H1', roleId: 'r', isActive: true, deletedAt: null },
    ]);
    const svc = new RolesService();

    await expect(svc.updateRole('r', { name: 'x', description: '', permissions: [] }, 'actor-1', 'actor@example.com'))
      .rejects.toThrow(/roles:write/);
    expect(mockRunBusinessTransaction).not.toHaveBeenCalled();
    expect(mockInvalidateCache).not.toHaveBeenCalled();
  });
});
