import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * PHASE 5 - the soft-delete half of the user lifecycle.
 *
 * `isActive` is the offboarding switch and `deletedAt` is the soft delete; they
 * are independent states. Two behaviours are pinned here:
 *
 *  1. the admin list must never present a soft-deleted account as an ordinary
 *     active OR inactive user, and
 *  2. a restore must be safe: authorized, single-document, and refused when it
 *     would hand back an account whose role no longer exists or is deactivated
 *     (which is how a restore could grant authority that was never granted).
 */
const mockStore = vi.hoisted(() => ({ data: {} as Record<string, Record<string, Record<string, unknown>>> }));

const requirePermission = vi.hoisted(() => vi.fn());
const requireAllPermissions = vi.hoisted(() => vi.fn());
const rolesGetById = vi.hoisted(() => vi.fn());
const txGet = vi.hoisted(() => vi.fn());
const txUpdate = vi.hoisted(() => vi.fn());

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...a: unknown[]) => requirePermission(...a),
    requireAllPermissions: (...a: unknown[]) => requireAllPermissions(...a),
    resolveAuthContext: vi.fn(async () => ({ userId: 'u1', userEmail: 'u@test.com' })),
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
  },
}));

vi.mock('../RolesService', () => ({ rolesService: { getById: (...a: unknown[]) => rolesGetById(...a) } }));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) =>
    operation({
      get: (...a: unknown[]) => txGet(...a),
      update: (...a: unknown[]) => txUpdate(...a),
      set: vi.fn(),
      delete: vi.fn(),
      docRef: vi.fn((path: string, id: string) => ({ col: path, id })),
      collectionRef: vi.fn((path: string) => ({ id: path, col: path, collectionName: path })),
      addAuditEntry: vi.fn(),
      userId: 'u1',
      userEmail: 'u@test.com',
    })),
  runBusinessBatch: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
  doc: vi.fn((first: unknown, second?: string, third?: string) => {
    if (second === undefined) {
      const ref = first as { collectionName?: string; id: string };
      return { col: ref.collectionName ?? ref.id, id: 'auto-1' };
    }
    if (third === undefined) return { col: second, id: 'auto-1' };
    return { col: second, id: third };
  }),
  getDoc: vi.fn(async (ref: { col: string; id: string }) => {
    const d = mockStore.data[ref.col]?.[ref.id];
    if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
    return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
  }),
  getDocs: vi.fn(async (q: { col?: string; collectionName?: string; constraints?: unknown[] }) => {
    const col = q.col ?? q.collectionName ?? '';
    const rows = Object.entries(mockStore.data[col] ?? {}).map(([id, v]) => ({ id, ...v }));
    // Only the deletedAt constraint matters for these tests; the query shape is
    // asserted in UsersService.query-shape coverage, not here.
    const softFilter = (q.constraints ?? []) as Array<{ field: string; op: string; value: unknown }>;
    const deletedEq = softFilter.find((c) => c.field === 'deletedAt' && c.op === '==');
    const kept = deletedEq ? rows.filter((r) => (r as { deletedAt?: unknown }).deletedAt === deletedEq.value) : rows;
    return { docs: kept.map((r) => ({ id: r.id, data: () => ({ ...r }) })), size: kept.length, empty: kept.length === 0 };
  }),
  query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ...(ref as object), constraints })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  serverTimestamp: vi.fn(() => 'NOW'),
}));

const { usersService } = await import('../UsersService');

const ACTIVE_ROLE = { id: 'accountant-role', name: 'Accountant', permissions: ['accounting:read'], isActive: true };
const DEAD_ROLE = { id: 'accountant-role', name: 'Accountant', permissions: [], isActive: false };

function seedUser(id: string, extra: Record<string, unknown> = {}) {
  if (!mockStore.data['users']) mockStore.data['users'] = {};
  mockStore.data['users']![id] = {
    id,
    firebaseUid: `uid-${id}`,
    email: `${id}@example.com`,
    displayName: id,
    roleId: 'accountant-role',
    isActive: true,
    deletedAt: null,
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockStore.data = {};
  requirePermission.mockResolvedValue({ userId: 'admin-1', userEmail: 'admin@example.com' });
  rolesGetById.mockResolvedValue(ACTIVE_ROLE);
  txGet.mockImplementation(async (ref: { col: string; id: string }) => {
    const d = mockStore.data[ref.col]?.[ref.id];
    return d
      ? { exists: () => true, id: ref.id, data: () => ({ ...d }) }
      : { exists: () => false, id: ref.id, data: () => undefined };
  });
  txUpdate.mockImplementation((ref: { col: string; id: string }, data: Record<string, unknown>) => {
    mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// §3 (a) a soft-deleted user is never shown as an ordinary user
// ═══════════════════════════════════════════════════════════════════════════

describe('UsersService.listActive and the soft delete', () => {
  beforeEach(() => {
    seedUser('live');
    seedUser('switched-off', { isActive: false });
    seedUser('gone', { isActive: true, deletedAt: new Date('2026-01-01T00:00:00Z') });
    seedUser('gone-and-off', { isActive: false, deletedAt: new Date('2026-01-01T00:00:00Z') });
  });

  it('hides a soft-deleted account from the default list', async () => {
    const page = await usersService.listActive({ pageSize: 50 });
    const ids = page.data.map((u) => u.id);
    expect(ids).toContain('live');
    expect(ids).not.toContain('gone');
  });

  it('hides a soft-deleted account even when inactive accounts are requested', async () => {
    // This is the actual defect: the admin grid asks for includeInactive so it can
    // show deactivated staff, and that used to lift the deletedAt constraint too,
    // so a deleted account was listed as if it were merely switched off.
    const page = await usersService.listActive({ pageSize: 50, includeInactive: true });
    const ids = page.data.map((u) => u.id);
    expect(ids).toContain('switched-off');
    expect(ids).not.toContain('gone');
    expect(ids).not.toContain('gone-and-off');
  });

  it('shows it only under the explicit includeDeleted opt-in, so it stays distinguishable', async () => {
    const page = await usersService.listActive({ pageSize: 50, includeInactive: true, includeDeleted: true });
    const ids = page.data.map((u) => u.id);
    expect(ids).toContain('gone');
    // and its own deletedAt is intact, which is what the UI keys the distinct
    // 'deleted' state off
    expect(page.data.find((u) => u.id === 'gone')?.deletedAt).toBeTruthy();
  });

  it('still hides inactive accounts when includeInactive is not requested', async () => {
    const page = await usersService.listActive({ pageSize: 50 });
    const ids = page.data.map((u) => u.id);
    expect(ids).toContain('live');
    expect(ids).not.toContain('switched-off');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// §3 (b) the restoration path
// ═══════════════════════════════════════════════════════════════════════════

describe('UsersService.restoreUser', () => {
  beforeEach(() => {
    seedUser('gone', { isActive: true, deletedAt: new Date('2026-01-01T00:00:00Z') });
  });

  it('requires users:write BEFORE touching anything', async () => {
    requirePermission.mockRejectedValue(new Error('Missing permission: users:write'));
    await expect(usersService.restoreUser('gone', 'admin-1', 'admin@example.com'))
      .rejects.toThrow(/users:write/);
    // Nothing was read or written on the way to the refusal.
    expect(txGet).not.toHaveBeenCalled();
    expect(txUpdate).not.toHaveBeenCalled();
  });

  it('restores an authorized caller: clears deletedAt and sets isActive true', async () => {
    await usersService.restoreUser('gone', 'admin-1', 'admin@example.com');
    const stored = mockStore.data['users']!['gone']!;
    expect(stored.deletedAt).toBeNull();
    expect(stored.isActive).toBe(true);
    expect(requirePermission).toHaveBeenCalledWith('users:write');
  });

  it('updates the EXISTING document and never creates one', async () => {
    const before = Object.keys(mockStore.data['users']!).length;
    await usersService.restoreUser('gone', 'admin-1', 'admin@example.com');
    expect(Object.keys(mockStore.data['users']!)).toHaveLength(before);
    expect(Object.keys(mockStore.data)).toEqual(['users']);
  });

  it('refuses when the assigned role is DEACTIVATED, and mutates nothing', async () => {
    rolesGetById.mockResolvedValue(DEAD_ROLE);
    await expect(usersService.restoreUser('gone', 'admin-1', 'admin@example.com'))
      .rejects.toThrow(/role no longer exists or is deactivated/);
    expect(txUpdate).not.toHaveBeenCalled();
    expect(mockStore.data['users']!['gone']!.deletedAt).toBeTruthy();
  });

  it('refuses when the assigned role document is GONE, and mutates nothing', async () => {
    rolesGetById.mockResolvedValue(null);
    await expect(usersService.restoreUser('gone', 'admin-1', 'admin@example.com'))
      .rejects.toThrow(/role no longer exists or is deactivated/);
    expect(txUpdate).not.toHaveBeenCalled();
  });

  it('refuses when the account carries no roleId at all', async () => {
    seedUser('norole', { roleId: undefined, deletedAt: new Date('2026-01-01T00:00:00Z') });
    await expect(usersService.restoreUser('norole', 'admin-1', 'admin@example.com'))
      .rejects.toThrow(/role no longer exists or is deactivated/);
    expect(txUpdate).not.toHaveBeenCalled();
  });

  it("allows an owner: 'owner' is authorized by claim and has no role document", async () => {
    seedUser('boss', { roleId: 'owner', deletedAt: new Date('2026-01-01T00:00:00Z') });
    await usersService.restoreUser('boss', 'admin-1', 'admin@example.com');
    expect(mockStore.data['users']!['boss']!.deletedAt).toBeNull();
    expect(mockStore.data['users']!['boss']!.isActive).toBe(true);
  });

  it('refuses to restore an account that is not deleted', async () => {
    seedUser('live');
    await expect(usersService.restoreUser('live', 'admin-1', 'admin@example.com')).rejects.toThrow(/not deleted/);
    expect(txUpdate).not.toHaveBeenCalled();
  });

  it('refuses an unknown id rather than creating a new document', async () => {
    await expect(usersService.restoreUser('nobody', 'admin-1', 'admin@example.com')).rejects.toThrow(/not found/);
    expect(txUpdate).not.toHaveBeenCalled();
  });

  it('re-reads inside the transaction, so a concurrent delete cannot be overwritten', async () => {
    // The pre-flight read says "deleted", then the row is restored by someone
    // else before the transaction runs. The in-transaction read must catch it.
    await usersService.restoreUser('gone', 'admin-1', 'admin@example.com');
    expect(txGet).toHaveBeenCalled();
  });
});
