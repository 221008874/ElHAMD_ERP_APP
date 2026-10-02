import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockGetAll = vi.fn();

vi.mock('firebase/firestore', () => ({
  serverTimestamp: vi.fn(() => ({ __sentinel: 'serverTimestamp' })),
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    protected collectionName: string;

    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }

    getAll = (...args: unknown[]) => mockGetAll(...args);
    getCollectionRef = () => ({ id: this.collectionName, collectionName: this.collectionName });
    getDocRef = (id: string) => ({ id, col: this.collectionName });
  },
}));

const { RolePermissionIndexService, rolePermissionIndexService } = await import('../RolePermissionIndexService');
const { COLLECTIONS } = await import('../../constants/collections');

const STAMP = { __sentinel: 'serverTimestamp' };

interface FakeSnapshot {
  exists: () => boolean;
  data: () => Record<string, unknown> | undefined;
}

interface FakeCtx {
  userId: string;
  userEmail: string;
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  docRef: (path: string, id: string) => { id: string; col: string };
  /** Ordered log of ctx operations, to assert read-before-write on this document. */
  ops: string[];
}

/**
 * `ctx.get` answers with whatever `storedFor` says, defaulting to "the
 * projection does not exist yet" — the creation path.
 */
function fakeCtx(storedFor?: Record<string, unknown>): FakeCtx {
  const ops: string[] = [];
  const ctx: FakeCtx = {
    userId: 'actor-1',
    userEmail: 'actor@example.com',
    get: vi.fn(async () => {
      ops.push('get');
      if (!storedFor) return { exists: () => false, data: () => undefined } as FakeSnapshot;
      return { exists: () => true, data: () => storedFor } as FakeSnapshot;
    }),
    set: vi.fn(() => { ops.push('set'); }),
    delete: vi.fn(),
    docRef: (path: string, id: string) => ({ id, col: path }),
    ops,
  };
  return ctx;
}

function written(ctx: FakeCtx): Record<string, unknown> {
  return ctx.set.mock.calls[0]?.[1] as Record<string, unknown>;
}

describe('RolePermissionIndexService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the projection collection, not the roles catalogue', async () => {
    mockGetAll.mockResolvedValue([
      { id: 'inventory-clerk', roleId: 'inventory-clerk', permissions: ['inventory:write'] },
    ]);

    const entries = await rolePermissionIndexService.getPermissionIndex();

    expect((rolePermissionIndexService as unknown as { getCollectionRef: () => { id: string } })
      .getCollectionRef().id).toBe(COLLECTIONS.ROLE_PERMISSION_INDEX);
    expect(COLLECTIONS.ROLE_PERMISSION_INDEX).toBe('role_permission_index');
    expect(entries).toEqual([
      { id: 'inventory-clerk', roleId: 'inventory-clerk', permissions: ['inventory:write'] },
    ]);
  });

  it('stamps createdAt and createdBy on FIRST creation', async () => {
    const ctx = fakeCtx();

    await RolePermissionIndexService.project(ctx as never, 'inventory-clerk', ['inventory:read'] as never);

    expect(written(ctx)).toEqual({
      roleId: 'inventory-clerk',
      permissions: ['inventory:read'],
      createdAt: STAMP,
      createdBy: 'actor-1',
      updatedAt: STAMP,
    });
  });

  it('READS the projection before writing it', async () => {
    // Firestore refuses a read of a document after it has been written in the
    // same transaction. Preserving createdAt depends on get-then-set ordering on
    // this one document, so the order is asserted rather than assumed.
    const ctx = fakeCtx();

    await RolePermissionIndexService.project(ctx as never, 'inventory-clerk', ['inventory:read'] as never);

    expect(ctx.ops).toEqual(['get', 'set']);
    expect(ctx.get).toHaveBeenCalledWith({ id: 'inventory-clerk', col: 'role_permission_index' });
  });

  it('PRESERVES createdAt and createdBy on a subsequent update', async () => {
    const original = { __createdAt: '2026-01-01T00:00:00Z', __createdBy: 'first-author' };
    const ctx = fakeCtx({ createdAt: original.__createdAt, createdBy: original.__createdBy });

    await RolePermissionIndexService.project(ctx as never, 'inventory-clerk', ['inventory:write'] as never);

    const payload = written(ctx);
    expect(payload.permissions).toEqual(['inventory:write']);
    // The whole point of the change: these are NOT re-stamped.
    expect(payload.createdAt).toBe(original.__createdAt);
    expect(payload.createdBy).toBe(original.__createdBy);
    // ...while updatedAt follows the project's convention and does move.
    expect(payload.updatedAt).toEqual(STAMP);
  });

  it('keeps createdAt stable across a SEQUENCE of role updates', async () => {
    const birth = '2026-01-01T00:00:00Z';
    const ctx = fakeCtx({ createdAt: birth, createdBy: 'first-author' });

    await RolePermissionIndexService.project(ctx as never, 'r', ['a'] as never);
    await RolePermissionIndexService.project(ctx as never, 'r', ['a', 'b'] as never);
    await RolePermissionIndexService.project(ctx as never, 'r', ['a', 'b', 'c'] as never);

    const createdAts = ctx.set.mock.calls.map((c) => (c[1] as Record<string, unknown>).createdAt);
    expect(createdAts).toEqual([birth, birth, birth]);
    // Each write still reflects the latest permission set.
    const last = ctx.set.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(last.permissions).toEqual(['a', 'b', 'c']);
  });

  it('copies the permission array so a later mutation cannot rewrite a published set', async () => {
    const ctx = fakeCtx();
    const permissions = ['inventory:read'];

    await RolePermissionIndexService.project(ctx as never, 'inventory-clerk', permissions as never);
    permissions.push('inventory:write');

    expect(written(ctx).permissions).toEqual(['inventory:read']);
  });

  it('removes the projection through the transaction context', () => {
    const ctx = fakeCtx();

    RolePermissionIndexService.remove(ctx as never, 'inventory-clerk');

    expect(ctx.delete).toHaveBeenCalledWith({ id: 'inventory-clerk', col: 'role_permission_index' });
    expect(ctx.set).not.toHaveBeenCalled();
  });

  it('remove() does not read, so a deactivated role needs no projection read', () => {
    const ctx = fakeCtx();
    RolePermissionIndexService.remove(ctx as never, 'inventory-clerk');
    expect(ctx.get).not.toHaveBeenCalled();
  });
});
