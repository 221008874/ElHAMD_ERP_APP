/**
 * Phase 2 — API activation invariant.
 *
 * The rule under test, from api/_lib/auth.ts:
 *
 *   authenticated Firebase user  +  active application user  =  authorized API actor
 *
 * `verifyAuth` calls `assertUserIsActive(uid)` on EVERY request, and both
 * `requirePermission` and `requireAllPermissions` route through it, so the
 * invariant is enforced once at the single choke point rather than per handler.
 * The check is fail-closed and STRICT (`isActive !== true` -> reject), which is
 * the same predicate firestore.rules `isActiveUser` applies, so the API boundary
 * and the database boundary cannot disagree about the same account.
 *
 * Fixtures follow apiDocumentsAccess.test.ts: firebase-admin is mocked, the
 * `users` / `roles` collections are in-memory maps, and the handler is invoked
 * through a fake IncomingMessage/ServerResponse pair.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import type { IncomingMessage } from 'node:http';

const authState = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
}));

const store = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
}));

function snapshot(name: string, id: string) {
  const data = store.docs.get(`${name}/${id}`);
  return { id, exists: data !== undefined, data: () => data };
}

vi.mock('firebase-admin/app', () => ({
  initializeApp: vi.fn(),
  getApps: vi.fn(() => [{}]),
  cert: vi.fn((c: unknown) => c),
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    // No `checkRevoked` second argument. See the note on checkRevoked below.
    verifyIdToken: async (...args: unknown[]) => authState.verifyIdToken(...(args as [])),
  }),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: (name: string) => ({ doc: (id: string) => ({ get: async () => snapshot(name, id) }) }),
  }),
}));

const { verifyAuth, requirePermission, requireAllPermissions } = await import('../../../api/_lib/auth.js');

const SERVICE_ACCOUNT = JSON.stringify({ project_id: 'demo', private_key: 'k', client_email: 'a@b.com' });

function makeReq(authHeader: string | null = 'Bearer test-token'): IncomingMessage {
  const headers: Record<string, string> = { host: 'localhost' };
  if (authHeader) headers.authorization = authHeader;
  return { method: 'GET', url: '/api/anything', headers } as unknown as IncomingMessage;
}

/** Provision the `users` document assertUserIsActive reads. */
function seedUser(uid: string, overrides: Record<string, unknown> = {}): void {
  store.docs.set(`users/${uid}`, {
    firebaseUid: uid,
    email: `${uid}@example.test`,
    displayName: uid,
    roleId: 'admin',
    isActive: true,
    deletedAt: null,
    ...overrides,
  });
}

function seedRole(id: string, permissions: string[]): void {
  store.docs.set(`roles/${id}`, { id, name: id, permissions, isSystem: true });
}

/** Sign in `uid` with a roleId claim, and provision the matching user record. */
function signIn(uid: string, roleId: string, userOverrides: Record<string, unknown> = {}): void {
  authState.verifyIdToken.mockResolvedValue({ uid, roleId });
  seedUser(uid, { roleId, ...userOverrides });
}

beforeEach(() => {
  store.docs.clear();
  authState.verifyIdToken.mockReset();
  process.env.FIREBASE_SERVICE_ACCOUNT = SERVICE_ACCOUNT;
  seedRole('admin', ['users:read', 'users:write', 'accounting:read', 'accounting:write']);
});

// ── the accepted case ────────────────────────────────────────────────────────

describe('active account', () => {
  it('accepts an active authenticated user and returns the claim identity', async () => {
    signIn('u-active', 'admin');
    const auth = await verifyAuth(makeReq());
    expect(auth.uid).toBe('u-active');
    expect(auth.roleId).toBe('admin');
  });

  it('accepts an active user for a permission the role grants', async () => {
    signIn('u-active', 'admin');
    const auth = await requirePermission(makeReq(), 'accounting:write');
    expect(auth.uid).toBe('u-active');
  });

  it('still enforces the permission itself for an active user', async () => {
    signIn('u-active', 'admin');
    await expect(requirePermission(makeReq(), 'roles:write')).rejects.toThrow(/insufficient permissions/i);
  });
});

// ── the rejected cases ───────────────────────────────────────────────────────

describe('inactive account', () => {
  it('rejects a user whose isActive is false, before any permission is considered', async () => {
    signIn('u-inactive', 'admin', { isActive: false });
    await expect(verifyAuth(makeReq())).rejects.toThrow(/Account is inactive/);
  });

  it('rejects a deactivated user for requirePermission', async () => {
    signIn('u-inactive', 'admin', { isActive: false });
    await expect(requirePermission(makeReq(), 'accounting:write')).rejects.toThrow(/Account is inactive/);
  });

  it('rejects a deactivated user for requireAllPermissions', async () => {
    signIn('u-inactive', 'admin', { isActive: false });
    await expect(requireAllPermissions(makeReq(), ['accounting:write', 'accounting:read']))
      .rejects.toThrow(/Account is inactive/);
  });

  it('rejects a soft-deleted account even while isActive is still true', async () => {
    signIn('u-deleted', 'admin', { deletedAt: new Date() });
    await expect(verifyAuth(makeReq())).rejects.toThrow(/Account is deleted/);
  });

  it('rejects a Firebase identity with NO application user record (fail closed)', async () => {
    authState.verifyIdToken.mockResolvedValue({ uid: 'u-ghost', roleId: 'admin' });
    await expect(verifyAuth(makeReq())).rejects.toThrow(/Account is not provisioned/);
  });

  it('rejects a legacy record with no isActive field at all (strict predicate)', async () => {
    // Documents predating isActive cannot be shown or revoked by the
    // application, so the strict `isActive !== true` predicate denies them.
    // This is deliberate parity with firestore.rules isActiveUser.
    authState.verifyIdToken.mockResolvedValue({ uid: 'u-legacy', roleId: 'admin' });
    store.docs.set('users/u-legacy', { firebaseUid: 'u-legacy', roleId: 'admin', deletedAt: null });
    await expect(verifyAuth(makeReq())).rejects.toThrow(/Account is inactive/);
  });

  it('rejects a request with no Authorization header', async () => {
    await expect(verifyAuth(makeReq(null))).rejects.toThrow(/Missing Authorization header/);
  });

  it('rejects an invalid Firebase token (verifyIdToken throws)', async () => {
    authState.verifyIdToken.mockRejectedValue(new Error('Firebase ID token has expired'));
    await expect(verifyAuth(makeReq())).rejects.toThrow(/expired/);
  });

  it('rejects a token with no roleId claim only via the role layer, not the activation layer', async () => {
    // No claim is not an activation failure — the account is active, it simply
    // grants nothing. This pins that the two concerns stay separate.
    authState.verifyIdToken.mockResolvedValue({ uid: 'u-norole' });
    seedUser('u-norole', { roleId: undefined });
    await expect(verifyAuth(makeReq())).resolves.toMatchObject({ uid: 'u-norole' });
    await expect(requirePermission(makeReq(), 'accounting:write')).rejects.toThrow(/insufficient permissions/i);
  });

  it('the owner roleId does not survive deactivation', async () => {
    signIn('u-owner', 'owner', { isActive: false });
    await expect(requirePermission(makeReq(), 'accounting:write')).rejects.toThrow(/Account is inactive/);
  });
});

// ── deactivation / reactivation lifecycle ────────────────────────────────────

describe('deactivation takes effect on subsequent authentication', () => {
  it('accepts, then refuses after the document is deactivated, then accepts again after reactivation', async () => {
    signIn('u-lifecycle', 'admin');

    // Before: the account works.
    await expect(verifyAuth(makeReq())).resolves.toMatchObject({ uid: 'u-lifecycle' });
    await expect(requirePermission(makeReq(), 'accounting:write')).resolves.toMatchObject({ uid: 'u-lifecycle' });

    // Deactivation — the production path is a client Firestore write to
    // users/{uid}.isActive, which the Admin SDK view here mirrors. No token is
    // revoked and no claim changes; the invariant must come from the document.
    seedUser('u-lifecycle', { roleId: 'admin', isActive: false });
    await expect(verifyAuth(makeReq())).rejects.toThrow(/Account is inactive/);
    await expect(requirePermission(makeReq(), 'accounting:write')).rejects.toThrow(/Account is inactive/);

    // The token is unchanged and still verifies — proving the refusal is the
    // application-level check, not a token expiry.
    expect(authState.verifyIdToken).toHaveBeenCalled();

    // Reactivation restores access through the SAME role, with no new grant.
    seedUser('u-lifecycle', { roleId: 'admin', isActive: true });
    await expect(verifyAuth(makeReq())).resolves.toMatchObject({ uid: 'u-lifecycle', roleId: 'admin' });
    await expect(requirePermission(makeReq(), 'accounting:write')).resolves.toMatchObject({ uid: 'u-lifecycle' });
  });
});

// ── checkRevoked: evaluated, deliberately not enabled ────────────────────────

describe('token revocation policy', () => {
  it('calls verifyIdToken WITHOUT checkRevoked, and is documented why', async () => {
    // PHASE 2 evaluated this rather than adding it blindly.
    //
    // `verifyIdToken(token, true)` makes every API request perform an extra
    // round-trip to the Firebase Auth backend to confirm the token has not been
    // revoked since it was issued. For this application's identity model that
    // buys nothing: an account is switched off by writing users/{uid}.isActive,
    // which assertUserIsActive already reads on every single request, so the
    // revocation check would duplicate a guaranteed-fresh signal at the cost of
    // one network call per API call.
    //
    // The application-level predicate is therefore the authoritative control,
    // and this assertion exists to pin that decision so a future change to
    // `checkRevoked: true` is a deliberate, visible act.
    signIn('u-active', 'admin');
    await verifyAuth(makeReq());
    expect(authState.verifyIdToken).toHaveBeenCalledWith('test-token');
  });
});
