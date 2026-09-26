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

interface FakeCtx {
  set: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  docRef: (path: string, id: string) => { id: string; col: string };
}

function fakeCtx(): FakeCtx {
  return {
    set: vi.fn(),
    delete: vi.fn(),
    docRef: (path: string, id: string) => ({ id, col: path }),
  };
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

  it('writes only roleId and permissions through the transaction context', () => {
    const ctx = fakeCtx();
    const permissions = ['inventory:read', 'inventory:write'];

    RolePermissionIndexService.project(ctx as never, 'inventory-clerk', permissions as never);

    expect(ctx.set).toHaveBeenCalledWith(
      { id: 'inventory-clerk', col: 'role_permission_index' },
      {
        roleId: 'inventory-clerk',
        permissions: ['inventory:read', 'inventory:write'],
        updatedAt: { __sentinel: 'serverTimestamp' },
      },
    );
    expect(permissions).toEqual(['inventory:read', 'inventory:write']);
  });

  it('copies the permission array so a later mutation cannot rewrite a published set', () => {
    const ctx = fakeCtx();
    const permissions = ['inventory:read'];

    RolePermissionIndexService.project(ctx as never, 'inventory-clerk', permissions as never);
    permissions.push('inventory:write');

    expect(ctx.set.mock.calls[0]?.[1]).toEqual({
      roleId: 'inventory-clerk',
      permissions: ['inventory:read'],
      updatedAt: { __sentinel: 'serverTimestamp' },
    });
  });

  it('removes the projection through the transaction context', () => {
    const ctx = fakeCtx();

    RolePermissionIndexService.remove(ctx as never, 'inventory-clerk');

    expect(ctx.delete).toHaveBeenCalledWith({ id: 'inventory-clerk', col: 'role_permission_index' });
    expect(ctx.set).not.toHaveBeenCalled();
  });
});
