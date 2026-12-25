/**
 * M1 / M2 — user identity resolution and the `isActive` filter.
 *
 * `users` carries two identity keys (document id and `firebaseUid`) and only
 * `firebaseUid` lines up with the auth token and the security rules, so
 * anything identity-bearing has to resolve through it. `isActive` was a dead
 * field: the listing filtered `deletedAt` only, so deactivated employees kept
 * appearing in every picker (including the notification fanout).
 *
 * Both reads used to add `where('isActive','==',true)` (and, for the uid
 * lookup, `where('deletedAt','==',null)`) on top of the identity/deleted
 * equality. That needs the `users(isActive, deletedAt, displayName)` and
 * `users(firebaseUid, deletedAt, displayName)` composites, which
 * `firestore.indexes.json` declares but the live project never deployed — so
 * the reads failed with FAILED_PRECONDITION and every employee picker rendered
 * empty. `isActive` is now a browser-side drop and the uid lookup is a single
 * equality on the automatic index. See `docs/FIRESTORE-INDEXES.md`.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const queryMock = vi.hoisted(() => vi.fn());
const queryPaginatedMock = vi.hoisted(() => vi.fn());
const superListActiveMock = vi.hoisted(() => vi.fn());

// `../BaseService` imports `src/lib/firebase.ts`, which calls `initializeApp()` +
// `initializeFirestore()` at IMPORT time. Stub it so loading the graph under test
// cannot construct a live Firestore client.
// See audit/static/firebase-reachability.mjs.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('firebase/firestore', () => ({
  where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  doc: vi.fn(() => ({ id: 'auto' })),
  collection: vi.fn(() => ({ id: 'users' })),
  serverTimestamp: vi.fn(() => null),
}));

vi.mock('../BaseEntityService', () => ({
  // Prototype methods, not instance fields: an own field on the base instance
  // would shadow UsersService's own `listActive` override and make every
  // assertion below test the wrong code path.
  BaseEntityService: class {
    protected collectionName: string;
    constructor(collectionName: string) { this.collectionName = collectionName; }
    listActive(options?: unknown) { return superListActiveMock(options); }
    query(options?: unknown) { return queryMock(options); }
    queryPaginated(options?: unknown) { return queryPaginatedMock(options); }
  },
}));

const { usersService } = await import('../UsersService');

beforeEach(() => {
  vi.clearAllMocks();
  queryPaginatedMock.mockResolvedValue({ data: [], hasMore: false });
  superListActiveMock.mockResolvedValue({ data: [], hasMore: false });
});

describe('UsersService.listActive', () => {
  it('rides the base read (deployed users(deletedAt, displayName)) instead of adding an isActive equality', async () => {
    await usersService.listActive({ pageSize: 20 });

    // The base read owns the query shape, so UsersService must delegate to it
    // rather than issue its own: an own query would have to re-add the isActive
    // equality (undeployed composite) or duplicate the base logic.
    expect(superListActiveMock).toHaveBeenCalledTimes(1);
    expect(queryPaginatedMock).not.toHaveBeenCalled();
    const options = superListActiveMock.mock.calls[0]?.[0] as { searchField: string; orderByField: string };
    expect(options.searchField).toBe('displayName');
    expect(options.orderByField).toBe('displayName');
  });

  it('honours an explicit orderByField instead of forcing displayName', async () => {
    await usersService.listActive({ pageSize: 20, orderByField: 'email' });

    const options = superListActiveMock.mock.calls[0]?.[0] as { orderByField: string };
    expect(options.orderByField).toBe('email');
  });

  it('drops deactivated and soft-deleted employees in the browser, and keeps rows that never had isActive', async () => {
    superListActiveMock.mockResolvedValue({
      data: [
        { id: 'u1', displayName: 'Live', isActive: true },
        { id: 'u2', displayName: 'Off', isActive: false },
        { id: 'u3', displayName: 'Legacy' },
      ],
      hasMore: false,
    });

    const result = await usersService.listActive({ pageSize: 20 });

    expect(result.data.map((u) => u.id)).toEqual(['u1', 'u3']);
  });

  it('keeps deactivated employees visible for the admin grid when asked', async () => {
    superListActiveMock.mockResolvedValue({
      data: [
        { id: 'u1', displayName: 'Live', isActive: true },
        { id: 'u2', displayName: 'Off', isActive: false },
      ],
      hasMore: false,
    });

    const result = await usersService.listActive({ pageSize: 20, includeInactive: true });

    expect(result.data.map((u) => u.id)).toEqual(['u1', 'u2']);
  });

  it('keeps the admin grid on the orderBy-only shape when inactive rows are requested', async () => {
    await usersService.listActive({ pageSize: 20, includeInactive: true });

    expect(superListActiveMock).toHaveBeenCalledTimes(1);
    expect(queryPaginatedMock).not.toHaveBeenCalled();
  });
});

describe('UsersService.getByFirebaseUid', () => {
  const user = { id: 'doc-42', firebaseUid: 'auth-42', displayName: 'Zoe', roleId: 'r' };

  it('resolves a user by their auth uid', async () => {
    queryMock.mockResolvedValue([user]);

    await expect(usersService.getByFirebaseUid('auth-42')).resolves.toEqual(user);

    const constraints = queryMock.mock.calls[0]?.[0]?.constraints as Array<{ field: string; value: unknown }>;
    expect(constraints).toHaveLength(1);
    expect(constraints[0]).toMatchObject({ field: 'firebaseUid', value: 'auth-42' });
  });

  it('excludes soft-deleted employees without a second equality (the composite is not deployed)', async () => {
    queryMock.mockResolvedValue([
      { id: 'doc-42', firebaseUid: 'auth-42', displayName: 'Gone', deletedAt: new Date() },
    ]);

    await expect(usersService.getByFirebaseUid('auth-42')).resolves.toBeNull();

    const constraints = queryMock.mock.calls[0]?.[0]?.constraints as Array<{ field: string }>;
    expect(constraints.map((c) => c.field)).toEqual(['firebaseUid']);
  });

  it('returns a live row when a soft-deleted duplicate also matches the uid', async () => {
    queryMock.mockResolvedValue([
      { id: 'doc-gone', firebaseUid: 'auth-42', displayName: 'Gone', deletedAt: new Date() },
      { id: 'doc-42', firebaseUid: 'auth-42', displayName: 'Zoe' },
    ]);

    await expect(usersService.getByFirebaseUid('auth-42')).resolves.toMatchObject({ id: 'doc-42' });
  });

  it('returns null when the document id is unknown', async () => {
    queryMock.mockResolvedValue([]);
    await expect(usersService.getByFirebaseUid('ghost')).resolves.toBeNull();
  });

  it('does not query for an empty uid', async () => {
    await expect(usersService.getByFirebaseUid('')).resolves.toBeNull();
    expect(queryMock).not.toHaveBeenCalled();
  });
});
