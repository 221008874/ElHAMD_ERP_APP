import { vi, describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Role assignability contract.
 *
 * `api/_lib/roles.ts` deliberately uses two different predicates for the same
 * document:
 *
 *   - `permissionList()`  (GRANT)  -> opt-out: only `isActive === false` denies
 *   - `isRoleAssignable()` (ASSIGN) -> STRICT: `isActive === true` required
 *
 * Every seeded role used to omit the flag, so such a role granted its full
 * permission set to whoever already held it while `/api/users/create` and
 * `/api/users/update-role` refused to assign it ("Cannot assign an inactive
 * role") — and the Users UI still listed it in the picker. The strict predicate
 * is correct; the DATA was wrong.
 *
 * These tests pin the data side of that contract so a future seed or a new
 * role-creation path cannot reintroduce the split. `api/_lib/roles.ts` is not
 * imported here: it lives behind `api/tsconfig.json` and its predicate is a
 * dynamic-import Admin SDK module, so it is restated below and pinned to the
 * source by comment instead.
 */

/** Local mirror of `isRoleAssignable()` in api/_lib/roles.ts. */
function isRoleAssignable(data: Record<string, unknown> | null): boolean {
  return data !== null && data.isActive === true;
}

/** Local mirror of `permissionList()`'s opt-out check in api/_lib/roles.ts. */
function grantsPermissions(data: Record<string, unknown>): boolean {
  return data.isActive !== false;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.resolve(HERE, '..', '..', '..', 'firestore-seed', 'role-seed.json');

interface SeedShape {
  roles: Record<string, Record<string, unknown>>;
}

function readSeed(): SeedShape {
  return JSON.parse(readFileSync(SEED_PATH, 'utf-8')) as SeedShape;
}

// ---------------------------------------------------------------------------
// Harness: enough of the RolesService write path to observe what a created
// role actually persists. Mirrors RolesService.test.ts.
// ---------------------------------------------------------------------------

const mockGetById = vi.fn();
const mockGetAll = vi.fn();
const mockUserQuery = vi.fn();
const mockRequirePermission = vi.fn();
const mockInvalidateCache = vi.fn();
const mockRunBusinessTransaction = vi.hoisted(() => vi.fn());
const mockCtx = vi.hoisted(() => ({
  userId: 'actor-1',
  userEmail: 'actor@example.com',
  // `createWithAudit` reads the newly created document, and
  // `RolePermissionIndexService.project` reads the existing projection before
  // writing it, so the fake ctx must answer `get` for both.
  get: vi.fn(async () => ({ exists: () => false, data: () => undefined })),
  set: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  docRef: vi.fn((p: string, id: string) => ({ id, col: p })),
  collectionRef: vi.fn((p: string) => ({ id: p, col: p, collectionName: p })),
  addAuditEntry: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  where: vi.fn(),
  doc: vi.fn((first: { collectionName?: string; id: string }, second?: string) => ({
    id: second ?? 'auto-1',
    col: first.collectionName ?? first.id,
  })),
  deleteDoc: vi.fn(),
  serverTimestamp: vi.fn(() => ({ __sentinel: 'serverTimestamp' })),
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: (...args: unknown[]) => mockRunBusinessTransaction(...args),
  runBusinessBatch: vi.fn(),
}));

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
    query = (...args: unknown[]) => mockUserQuery(...args);
  },
}));

const { RolesService } = await import('../RolesService');

/** The payload a role write actually persists, from the transaction ctx. */
function writtenRolePayload(): Record<string, unknown> {
  const call = mockCtx.set.mock.calls.find(
    (c) => (c[0] as { col?: string })?.col === 'roles',
  );
  expect(call, 'no roles write was issued').toBeDefined();
  return (call as [unknown, Record<string, unknown>])[1];
}

describe('seeded roles satisfy the strict assignment contract', () => {
  const seed = readSeed();
  const roleIds = Object.keys(seed.roles);

  it('the seed file declares at least the seven documented roles', () => {
    expect(roleIds.length).toBeGreaterThanOrEqual(7);
  });

  it.each(roleIds)('%s is assignable (isActive === true)', (roleId) => {
    const role = seed.roles[roleId] as Record<string, unknown>;
    // The predicate the API applies on assignment.
    expect(isRoleAssignable(role)).toBe(true);
  });

  it.each(roleIds)('%s still grants its permissions (opt-out grant path)', (roleId) => {
    const role = seed.roles[roleId] as Record<string, unknown>;
    // Both predicates must agree on a seeded role. If a role were only
    // assignable, or only granting, the UI and the API would disagree again.
    expect(grantsPermissions(role)).toBe(true);
    expect(isRoleAssignable(role)).toBe(true);
  });

  it('a role carrying permissions but no isActive is NOT assignable', () => {
    // The exact regression shape: a pre-isActive document.
    const legacy = {
      name: 'Legacy',
      description: 'written before the flag existed',
      isSystem: true,
      permissions: ['users:read', 'roles:write'],
    };
    expect(isRoleAssignable(legacy)).toBe(false);
    // ...yet it still grants to whoever holds it. That is the silent half of
    // the bug: nothing looks broken until someone tries to assign it.
    expect(grantsPermissions(legacy)).toBe(true);
    expect(Array.isArray(legacy.permissions)).toBe(true);
  });

  it('an explicitly deactivated role is not assignable and grants nothing', () => {
    const off = { name: 'Retired', isSystem: false, isActive: false, permissions: ['users:read'] };
    expect(isRoleAssignable(off)).toBe(false);
    expect(grantsPermissions(off)).toBe(false);
  });
});

describe('RolesService.createRole output is assignable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRunBusinessTransaction.mockImplementation(
      async ({ operation }: { operation: (ctx: typeof mockCtx) => Promise<unknown> }) => operation(mockCtx),
    );
    mockRequirePermission.mockResolvedValue({
      userId: 'actor-1', userEmail: 'actor@example.com', roleId: 'admin-role',
      permissions: ['roles:write', 'roles:read'],
    });
    mockGetAll.mockResolvedValue([]);
    mockUserQuery.mockResolvedValue([]);
    // `createWithAudit` re-reads the created doc; return null so it falls back
    // to the payload it just wrote, which is the shape under test.
    mockGetById.mockResolvedValue(null);
  });

  it('persists isActive: true so the role can be assigned to a user', async () => {
    const svc = new RolesService();
    await svc.createRole(
      { name: 'Buyer', description: 'buys things', permissions: ['procurement:read'] },
      'actor-1',
      'actor@example.com',
    );

    const payload = writtenRolePayload();
    expect(payload.isActive).toBe(true);
    // The predicate both the API and this suite agree on.
    expect(isRoleAssignable(payload)).toBe(true);
  });

  it('persists isSystem: false and the requested permission set unchanged', async () => {
    const svc = new RolesService();
    await svc.createRole(
      { name: 'Buyer', description: 'buys things', permissions: ['procurement:read', 'products:read'] },
      'actor-1',
      'actor@example.com',
    );

    const payload = writtenRolePayload();
    expect(payload.isSystem).toBe(false);
    expect(payload.permissions).toEqual(['procurement:read', 'products:read']);
  });

  it('refuses a caller-supplied isSystem flag rather than writing it', async () => {
    const svc = new RolesService();
    await expect(
      svc.createRole(
        { name: 'Sneaky', description: 'x', permissions: [], isSystem: true } as never,
        'actor-1',
        'actor@example.com',
      ),
    ).rejects.toThrow(/isSystem/i);
  });
});
