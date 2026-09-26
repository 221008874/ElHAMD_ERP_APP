import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockGetById = vi.fn();
const mockGetAll = vi.fn();
const mockDeleteDoc = vi.fn();
const mockRunBusinessTransaction = vi.hoisted(() => vi.fn());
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
        updatedAt: { __sentinel: 'serverTimestamp' },
      },
    );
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
