import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';

const adminAuthState = vi.hoisted(() => ({
  createUser: vi.fn(),
  getUserByEmail: vi.fn(),
  setCustomUserClaims: vi.fn(async (_uid: string, _claims: object) => undefined),
  deleteUser: vi.fn(async (_uid: string) => undefined),
  verifyIdToken: vi.fn(),
}));

interface Doc {
  data: Record<string, unknown>;
  exists: boolean;
}

const store = vi.hoisted(() => ({
  docs: new Map<string, Doc>(),
  claims: new Map<string, Record<string, unknown>>(),
  auditWrites: [] as Array<{ path: string; data: Record<string, unknown> }>,
  failTransaction: false,
  setTransactionDocMissing: false,
}));

// `DocumentSnapshot.exists` is a boolean PROPERTY in the Admin SDK (unlike the
// client SDK, where it is a getter). Mirroring that exactly is what makes the
// handlers' `!snapshot.exists` guards meaningful in these tests.
function snapshot(name: string, id: string) {
  const doc = store.docs.get(`${name}/${id}`) ?? { data: {}, exists: false };
  return { id, exists: doc.exists, data: () => doc.data };
}

function writeDoc(name: string, id: string, data: Record<string, unknown>, merge: boolean): void {
  const key = `${name}/${id}`;
  const existing = store.docs.get(key);
  store.docs.set(key, { data: merge && existing ? { ...existing.data, ...data } : { ...data }, exists: true });
}

function refFor(name: string, id: string) {
  return {
    id,
    path: `${name}/${id}`,
    get: async () => snapshot(name, id),
    set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      if (store.failTransaction) throw new Error('transaction aborted: unavailable');
      writeDoc(name, id, data, opts?.merge === true);
      if (name === 'audit_logs') store.auditWrites.push({ path: `${name}/${id}`, data });
    },
    update: (data: Record<string, unknown>) => {
      if (store.failTransaction) throw new Error('transaction aborted: unavailable');
      writeDoc(name, id, data, true);
    },
  };
}

vi.mock('firebase-admin/app', () => ({
  initializeApp: vi.fn(),
  getApps: vi.fn(() => [{}]),
  cert: vi.fn((c: unknown) => c),
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    createUser: (...args: unknown[]) => adminAuthState.createUser(...(args as [])),
    getUserByEmail: (...args: unknown[]) => adminAuthState.getUserByEmail(...(args as [])),
    setCustomUserClaims: async (uid: string, claims: object) => {
      await adminAuthState.setCustomUserClaims(uid, claims);
      store.claims.set(uid, claims);
    },
    deleteUser: (...args: unknown[]) => adminAuthState.deleteUser(...(args as [])),
    verifyIdToken: (...args: unknown[]) => adminAuthState.verifyIdToken(...(args as [])),
  }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => ({ __serverTimestamp: true }) },
  getFirestore: () => ({
    collection: (name: string) => ({
      doc: (id?: string) => refFor(name, id ?? `${name}-auto`),
      // Equality-only query shim, enough for the owner floor in update-role.
      where: (field: string, op: string, value: unknown) => ({
        get: async () => {
          const docs = [...store.docs.entries()]
            .filter(([key, d]) => key.startsWith(`${name}/`) && d.exists)
            .filter(([, d]) => (op === '==' ? d.data[field] === value : true))
            .map(([key, d]) => ({
              id: key.slice(name.length + 1),
              exists: true,
              data: () => d.data,
            }));
          return { docs, size: docs.length, empty: docs.length === 0 };
        },
      }),
    }),
    runTransaction: async (fn: (t: unknown) => Promise<void>) => {
      const staged: Array<{ name: string; id: string; data: Record<string, unknown> }> = [];
      const tx = {
        get: async (ref: { path: string }) => {
          if (store.setTransactionDocMissing) return { exists: false, data: () => undefined };
          const [name, id] = ref.path.split('/');
          return snapshot(name ?? '', id ?? '');
        },
        set: (ref: { path: string }, data: Record<string, unknown>) => {
          if (store.failTransaction) throw new Error('transaction aborted: unavailable');
          const [name, id] = ref.path.split('/');
          staged.push({ name: name ?? '', id: id ?? '', data });
        },
        update: (ref: { path: string }, data: Record<string, unknown>) => {
          if (store.failTransaction) throw new Error('transaction aborted: unavailable');
          const [name, id] = ref.path.split('/');
          staged.push({ name: name ?? '', id: id ?? '', data });
        },
      };
      await fn(tx);
      for (const s of staged) {
        writeDoc(s.name, s.id, s.data, s.name === 'users');
        if (s.name === 'audit_logs') store.auditWrites.push({ path: `${s.name}/${s.id}`, data: s.data });
      }
    },
  }),
}));

const createHandler = (await import('../../../api/users/create.js')).default;
const updateRoleHandler = (await import('../../../api/users/update-role.js')).default;
const { evaluateRoleAssignment } = await import('../../../api/_lib/roles.js');

const SERVICE_ACCOUNT = JSON.stringify({ project_id: 'demo', private_key: 'k', client_email: 'a@b.com' });

interface Captured {
  status: number;
  body: Record<string, unknown>;
}

function makeRes(): { res: ServerResponse; captured: Captured } {
  const captured: Captured = { status: 0, body: {} };
  const res = {
    statusCode: 0,
    setHeader: vi.fn(),
    end: (payload: string) => {
      captured.status = res.statusCode;
      captured.body = JSON.parse(payload);
    },
  } as unknown as ServerResponse;
  return { res, captured };
}

function makeReq(rawBody: string, method = 'POST'): IncomingMessage {
  const req = {
    method,
    headers: { authorization: 'Bearer test-token' },
    on(event: string, cb: (arg?: unknown) => void) {
      if (event === 'data') queueMicrotask(() => cb(Buffer.from(rawBody)));
      if (event === 'end') queueMicrotask(() => cb());
      return req;
    },
    destroy: vi.fn(),
  } as unknown as IncomingMessage;
  return req;
}

/** Streams the body in `chunkSize` pieces so the size cap can trip mid-body. */
function makeChunkedReq(rawBody: string, chunkSize: number): IncomingMessage {
  const req = {
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
    on(event: string, cb: (arg?: unknown) => void) {
      if (event === 'data') {
        for (let i = 0; i < rawBody.length; i += chunkSize) {
          queueMicrotask(() => cb(Buffer.from(rawBody.slice(i, i + chunkSize))));
        }
      }
      if (event === 'end') queueMicrotask(() => cb());
      return req;
    },
    destroy: vi.fn(),
  } as unknown as IncomingMessage;
  return req;
}

async function invoke(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  body: unknown,
  method = 'POST',
): Promise<Captured> {
  const { res, captured } = makeRes();
  await handler(makeReq(typeof body === 'string' ? body : JSON.stringify(body ?? {}), method), res);
  return captured;
}

async function invokeChunked(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  body: string,
  chunkSize: number,
): Promise<Captured> {
  const { res, captured } = makeRes();
  await handler(makeChunkedReq(body, chunkSize), res);
  return captured;
}

const userDoc = (id: string) => store.docs.get(`users/${id}`)?.data;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.FIREBASE_SERVICE_ACCOUNT = SERVICE_ACCOUNT;
  store.docs.clear();
  store.claims.clear();
  store.auditWrites.length = 0;
  store.failTransaction = false;
  store.setTransactionDocMissing = false;

  // api/_lib/auth.ts now refuses an inactive / deleted / unprovisioned account,
  // so the authenticated CALLER (uid 'actor-1', per the verifyIdToken mocks
  // below) needs an active `users` document of its own.
  writeDoc('users', 'actor-1', {
    firebaseUid: 'actor-1',
    email: 'actor@example.com',
    displayName: 'Actor',
    roleId: 'admin-role',
    isActive: true,
    deletedAt: null,
  }, false);

  writeDoc('users', 'uid-1', {
    firebaseUid: 'uid-1',
    email: 'existing@example.com',
    displayName: 'Existing',
    roleId: 'viewer-role',
    isActive: true,
    createdAt: { __original: true },
    deletedAt: null,
  }, false);
  // PHASE 3: every seeded role now carries an explicit `isActive: true`.
  // evaluateRoleAssignment checks the TARGET role with a strict
  // `isActive === true` (a new grant of authority held to the Phase 2 standard),
  // so a fixture that omits the field is now correctly refused as unassignable.
  // These four are live roles.
  writeDoc('roles', 'viewer-role', { id: 'viewer-role', name: 'Viewer', permissions: ['products:read'], isSystem: true, isActive: true }, false);
  // A real admin role carries the full permission set. `products:read` is
  // present so that `viewer-role` ([products:read]) is a genuine SUBSET of
  // admin-role -- role assignment is now a subset rule, so an admin that does
  // not itself hold the target role's permissions must not be able to grant
  // them.
  writeDoc('roles', 'admin-role', { id: 'admin-role', name: 'Admin', permissions: ['users:read', 'users:write', 'roles:write', 'products:read'], isSystem: true, isActive: true }, false);
  writeDoc('roles', 'hr-role', { id: 'hr-role', name: 'HR', permissions: ['users:read', 'users:write'], isSystem: true, isActive: true }, false);
  writeDoc('roles', 'superuser', { id: 'superuser', name: 'Superuser', permissions: ['users:read', 'users:write', 'users:delete', 'roles:write'], isSystem: false, isActive: true }, false);
  writeDoc('roles', 'owner', { id: 'owner', name: 'Owner', permissions: [], isSystem: true, isActive: true }, false);

  adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', roleId: 'admin-role' });
  adminAuthState.createUser.mockResolvedValue({ uid: 'uid-new' });
  adminAuthState.getUserByEmail.mockResolvedValue({ uid: 'uid-new' });
  adminAuthState.setCustomUserClaims.mockResolvedValue(undefined);
  adminAuthState.deleteUser.mockResolvedValue(undefined);
});

afterEach(() => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
});

describe('api/_lib/roles privilege-based role assignment', () => {
  it('refuses the bootstrap owner role outright', async () => {
    expect(await evaluateRoleAssignment('owner', { uid: 'a', roleId: 'admin-role' })).toEqual({
      ok: false,
      status: 400,
      error: 'Invalid role',
    });
  });

  it('refuses a role that does not exist', async () => {
    expect(await evaluateRoleAssignment('ghost-role', { uid: 'a', roleId: 'admin-role' })).toEqual({
      ok: false,
      status: 400,
      error: 'Invalid role',
    });
  });

  it('allows the owner bootstrap role to assign anything', async () => {
    expect(await evaluateRoleAssignment('hr-role', { uid: 'a', roleId: 'owner' })).toEqual({ ok: true });
  });

  it('allows a holder of roles:write to assign an ordinary role', async () => {
    expect(await evaluateRoleAssignment('viewer-role', { uid: 'a', roleId: 'admin-role' })).toEqual({ ok: true });
  });

  it('refuses a caller with users:write but no roles:write, even for an ordinary role', async () => {
    expect(await evaluateRoleAssignment('viewer-role', { uid: 'a', roleId: 'hr-role' })).toEqual({
      ok: false,
      status: 403,
      error: 'Insufficient permissions to assign this role',
    });
  });

  it('refuses a caller with no role at all', async () => {
    expect(await evaluateRoleAssignment('viewer-role', { uid: 'a' })).toEqual({
      ok: false,
      status: 403,
      error: 'Insufficient permissions to assign this role',
    });
  });

  it('is not fooled by a privileged role under a different name', async () => {
    // The old guard compared the ROLE NAME ('admin'); a role literally called
    // 'superuser' carrying roles:write + users:delete was previously
    // assignable by anyone with users:write.
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', roleId: 'hr-role' });
    expect((await evaluateRoleAssignment('superuser', { uid: 'a', roleId: 'hr-role' })).status).toBe(403);
  });

  // The owner bypass in `evaluateRoleAssignment` returns unconditionally, so
  // when the self-target guard sat BELOW it the guard was dead code for owner —
  // and `api/users/update-role` passes a caller-controlled `uid` as the target.
  // An owner could therefore re-role their own account and lose `owner`
  // permanently, because `roleId === 'owner'` is refused for every caller and
  // `roleId` is not client-writable.
  it('refuses to let the owner re-role their own account', async () => {
    expect(
      await evaluateRoleAssignment('admin-role', { uid: 'owner-uid', roleId: 'owner' }, 'owner-uid'),
    ).toEqual({
      ok: false,
      status: 403,
      error: 'You cannot assign a role to your own account',
    });
  });

  it('still lets the owner re-role OTHER accounts', async () => {
    // Guards the fix against over-blocking: the owner keeps full authority over
    // everyone except themselves.
    expect(
      await evaluateRoleAssignment('hr-role', { uid: 'owner-uid', roleId: 'owner' }, 'someone-else'),
    ).toEqual({ ok: true });
  });

  it('refuses an authorised non-owner role manager re-roling themselves too', async () => {
    // This caller genuinely holds `roles:write`, so authorisation passes and the
    // self-guard is what stops them — the same wall the owner now hits.
    writeDoc('roles', 'hr-writer', {
      id: 'hr-writer', name: 'HR Writer',
      permissions: ['roles:write', 'users:write'],
      isActive: true,
    });
    expect(
      await evaluateRoleAssignment('hr-writer', { uid: 'manager-uid', roleId: 'hr-writer' }, 'manager-uid'),
    ).toEqual({
      ok: false,
      status: 403,
      error: 'You cannot assign a role to your own account',
    });
  });

  it('still answers `insufficient permissions` to a non-owner WITHOUT roles:write', async () => {
    // Ordering regression guard. `manager-role` has no `roles:write`, so the
    // authorisation check must stay ahead of the self-guard: such a caller has
    // never been able to change any role, including their own, and must keep
    // receiving the same error rather than learning the target is themselves.
    writeDoc('roles', 'hr-writer', {
      id: 'hr-writer', name: 'HR Writer', permissions: ['roles:write'], isActive: true,
    });
    expect(
      await evaluateRoleAssignment('hr-writer', { uid: 'manager-uid', roleId: 'manager-role' }, 'manager-uid'),
    ).toEqual({
      ok: false,
      status: 403,
      error: 'Insufficient permissions to assign this role',
    });
  });

  it('refuses a caller whose role has been deactivated, however privileged it is', async () => {
    writeDoc('roles', 'retired-admin', {
      id: 'retired-admin', name: 'Retired Admin',
      permissions: ['users:read', 'users:write', 'users:delete', 'roles:write'],
      isSystem: true, isActive: false,
    }, false);

    expect(await evaluateRoleAssignment('viewer-role', { uid: 'a', roleId: 'retired-admin' })).toEqual({
      ok: false,
      status: 403,
      error: 'Insufficient permissions to assign this role',
    });
  });

  // PHASE 3: this previously asserted `{ ok: true }` — that a DEACTIVATED role
  // could be assigned, by any caller including `owner`. That was the documented
  // gap. A deactivated role grants nothing, so assigning one locks the target out
  // of every permission the UI believes they hold. The target role's activation
  // state is now checked with a STRICT `isActive === true` before the owner
  // short-circuit, because the owner short-circuit would otherwise skip it
  // entirely.
  it('refuses a deactivated role as the target of an assignment, even for the owner caller', async () => {
    writeDoc('roles', 'retired-admin', {
      id: 'retired-admin', name: 'Retired Admin', permissions: [], isSystem: true, isActive: false,
    }, false);

    expect(await evaluateRoleAssignment('retired-admin', { uid: 'a', roleId: 'owner' })).toEqual({
      ok: false,
      status: 400,
      error: 'Cannot assign an inactive role',
    });
  });

  it('refuses a role with no isActive field at all (strict predicate, not opt-out)', async () => {
    // A lax `isActive !== false` test would accept this document. Phase 2
    // established the same strict standard for the caller's own account
    // (firestore.rules isActiveUser, assertUserIsActive, loadActivation); a new
    // grant of authority is held to the same bar.
    writeDoc('roles', 'flagless-role', {
      id: 'flagless-role', name: 'Flagless', permissions: ['users:read'],
    }, false);

    expect(await evaluateRoleAssignment('flagless-role', { uid: 'a', roleId: 'owner' })).toEqual({
      ok: false,
      status: 400,
      error: 'Cannot assign an inactive role',
    });
  });

  it('still accepts an explicitly active role', async () => {
    writeDoc('roles', 'live-role', {
      id: 'live-role', name: 'Live', permissions: ['users:read'], isActive: true,
    }, false);

    expect(await evaluateRoleAssignment('live-role', { uid: 'a', roleId: 'owner' })).toEqual({ ok: true });
  });

  it('checks the target role before the subset test, so an inactive role cannot pass vacuously', async () => {
    // permissionList() returns [] for an inactive role, which would make the
    // subset check pass trivially; the activation gate must come first.
    writeDoc('roles', 'retired-admin', {
      id: 'retired-admin', name: 'Retired Admin', permissions: ['users:delete'], isSystem: true, isActive: false,
    }, false);

    const result = await evaluateRoleAssignment('retired-admin', { uid: 'a', roleId: 'admin-role' });
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Cannot assign an inactive role');
  });
});

describe('POST /api/users/create', () => {
  const validBody = {
    email: 'new@example.com',
    password: 'password123',
    displayName: 'New User',
    roleId: 'viewer-role',
  };

  it('creates the auth account, the claim, the document and an audit entry', async () => {
    const captured = await invoke(createHandler, validBody);

    expect(captured.status).toBe(201);
    expect(captured.body).toMatchObject({ uid: 'uid-new', email: 'new@example.com', adoptedExistingAuthAccount: false });
    expect(adminAuthState.createUser).toHaveBeenCalledWith({ email: 'new@example.com', password: 'password123', displayName: 'New User' });
    expect(store.claims.get('uid-new')).toEqual({ roleId: 'viewer-role' });

    expect(userDoc('uid-new')).toMatchObject({
      firebaseUid: 'uid-new',
      email: 'new@example.com',
      roleId: 'viewer-role',
      isActive: true,
      createdBy: 'actor-1',
      updatedBy: 'actor-1',
      deletedAt: null,
    });
    expect(userDoc('uid-new')?.createdAt).toEqual({ __serverTimestamp: true });

    expect(store.auditWrites).toHaveLength(1);
    expect(store.auditWrites[0]?.data).toMatchObject({
      action: 'USER_CREATED',
      resource: 'users',
      resourceId: 'uid-new',
      userId: 'actor-1',
      details: { roleId: 'viewer-role', adoptedExistingAuthAccount: false },
    });
  });

  it('keeps PII out of the audit entry', async () => {
    await invoke(createHandler, validBody);
    const serialized = JSON.stringify(store.auditWrites);
    expect(serialized).not.toContain('new@example.com');
    expect(serialized).not.toContain('password123');
  });

  it('adopts an existing auth account on retry instead of failing with email-already-exists', async () => {
    adminAuthState.createUser.mockRejectedValueOnce(
      Object.assign(new Error('already exists'), { code: 'auth/email-already-exists' }),
    );

    const captured = await invoke(createHandler, validBody);

    expect(captured.status).toBe(201);
    expect(captured.body).toMatchObject({ uid: 'uid-new', adoptedExistingAuthAccount: true });
    expect(adminAuthState.getUserByEmail).toHaveBeenCalledWith('new@example.com');
    expect(store.claims.get('uid-new')).toEqual({ roleId: 'viewer-role' });
    expect(userDoc('uid-new')).toMatchObject({ roleId: 'viewer-role' });
    expect(store.auditWrites).toHaveLength(1);
  });

  it('preserves createdAt on an adopted account that already has a document', async () => {
    writeDoc('users', 'uid-new', { firebaseUid: 'uid-new', createdAt: { __earlier: true }, roleId: 'viewer-role' }, false);
    adminAuthState.createUser.mockRejectedValueOnce(
      Object.assign(new Error('already exists'), { code: 'auth/email-already-exists' }),
    );

    await invoke(createHandler, validBody);

    expect(userDoc('uid-new')?.createdAt).toEqual({ __earlier: true });
  });

  it('removes the account it just created when the document write fails, and surfaces the error', async () => {
    store.failTransaction = true;

    const captured = await invoke(createHandler, validBody);

    expect(captured.status).toBe(500);
    expect(captured.body).toMatchObject({ error: 'Failed to create user' });
    expect(String(captured.body.detail)).toMatch(/transaction aborted/);
    expect(adminAuthState.deleteUser).toHaveBeenCalledWith('uid-new');
    expect(userDoc('uid-new')).toBeUndefined();
  });

  it('does not delete an account it merely adopted', async () => {
    adminAuthState.createUser.mockRejectedValueOnce(
      Object.assign(new Error('already exists'), { code: 'auth/email-already-exists' }),
    );
    store.failTransaction = true;

    await invoke(createHandler, validBody);

    expect(adminAuthState.deleteUser).not.toHaveBeenCalled();
  });

  it('rejects a non-POST method', async () => {
    expect((await invoke(createHandler, {}, 'GET')).status).toBe(405);
  });

  it('rejects malformed JSON', async () => {
    expect((await invoke(createHandler, '{not json')).status).toBe(400);
  });

  it('rejects a JSON body that is not an object', async () => {
    expect((await invoke(createHandler, 'null')).status).toBe(400);
    expect((await invoke(createHandler, '"a string"')).status).toBe(400);
    expect((await invoke(createHandler, '[]')).status).toBe(400);
  });

  it('rejects a body larger than the cap instead of buffering it', async () => {
    const huge = JSON.stringify({ ...validBody, displayName: 'x'.repeat(64 * 1024) });
    const captured = await invokeChunked(createHandler, huge, 4096);

    expect(captured.status).toBe(413);
    expect(captured.body).toMatchObject({ error: 'Request body too large' });
    expect(adminAuthState.createUser).not.toHaveBeenCalled();
    expect(store.auditWrites).toHaveLength(0);
  });

  it('rejects a missing roleId', async () => {
    expect((await invoke(createHandler, { ...validBody, roleId: '' })).status).toBe(400);
  });

  it('rejects a short password', async () => {
    expect((await invoke(createHandler, { ...validBody, password: 'short' })).status).toBe(400);
  });

  it('rejects an invalid email', async () => {
    expect((await invoke(createHandler, { ...validBody, email: 'not-an-email' })).status).toBe(400);
  });

  it('accepts an optional phone number', async () => {
    const captured = await invoke(createHandler, { ...validBody, phone: '+20 100 123 4567' });
    expect(captured.status).toBe(201);
    expect(userDoc('uid-new')?.phone).toBe('+20 100 123 4567');
  });

  it('stores the phone trimmed, as validated', async () => {
    const captured = await invoke(createHandler, { ...validBody, phone: '  01001234567  ' });
    expect(captured.status).toBe(201);
    expect(userDoc('uid-new')?.phone).toBe('01001234567');
  });

  it('rejects a whitespace-only display name', async () => {
    const captured = await invoke(createHandler, { ...validBody, displayName: '   ' });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'Display name is required' });
    expect(adminAuthState.createUser).not.toHaveBeenCalled();
  });

  it('trims the display name before writing it to Auth and Firestore', async () => {
    const captured = await invoke(createHandler, { ...validBody, displayName: '  New User  ' });
    expect(captured.status).toBe(201);
    expect(adminAuthState.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: 'New User' }),
    );
    expect(userDoc('uid-new')?.displayName).toBe('New User');
  });

  it('rejects a phone number that is not a number', async () => {
    const captured = await invoke(createHandler, { ...validBody, phone: 'call me maybe' });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'Invalid phone format' });
    expect(adminAuthState.createUser).not.toHaveBeenCalled();
  });

  it('rejects an over-long phone number', async () => {
    const captured = await invoke(createHandler, { ...validBody, phone: '1'.repeat(64) });
    expect(captured.status).toBe(400);
    expect(String(captured.body.error)).toMatch(/at most 32/);
    expect(adminAuthState.createUser).not.toHaveBeenCalled();
  });

  it('rejects an over-long display name', async () => {
    const captured = await invoke(createHandler, { ...validBody, displayName: 'n'.repeat(200) });
    expect(captured.status).toBe(400);
    expect(String(captured.body.error)).toMatch(/at most 120/);
  });

  it('rejects a field of the wrong type', async () => {
    const captured = await invoke(createHandler, { ...validBody, displayName: { first: 'x' } });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'Invalid field types' });
  });

  it('rejects an unknown role before touching Firebase Auth', async () => {
    const captured = await invoke(createHandler, { ...validBody, roleId: 'ghost-role' });
    expect(captured.status).toBe(400);
    expect(adminAuthState.createUser).not.toHaveBeenCalled();
  });

  it('refuses to mint the bootstrap owner role', async () => {
    expect((await invoke(createHandler, { ...validBody, roleId: 'owner' })).status).toBe(400);
  });

  it('refuses a caller without users:write', async () => {
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', roleId: 'viewer-role' });

    const captured = await invoke(createHandler, validBody);

    expect(captured.status).toBe(403);
    expect(adminAuthState.createUser).not.toHaveBeenCalled();
  });

  it('refuses a caller that may write users but may not assign roles', async () => {
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', roleId: 'hr-role' });

    const captured = await invoke(createHandler, validBody);

    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ error: 'Insufficient permissions to assign this role' });
    expect(adminAuthState.createUser).not.toHaveBeenCalled();
  });

  it('reports a missing service account configuration as unauthorized', async () => {
    // requirePermission verifies the token first, so an unconfigured function
    // surfaces as 401 before the handler's own 500 branch is reachable.
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    const captured = await invoke(createHandler, validBody);
    expect(captured.status).toBe(401);
    expect(captured.body).toMatchObject({ error: 'Unauthorized' });
  });

  it('refuses a caller whose role was deactivated, not just one that lacks the permission', async () => {
    writeDoc('roles', 'retired-admin', {
      id: 'retired-admin', name: 'Retired Admin',
      permissions: ['users:read', 'users:write', 'roles:write'],
      isSystem: true, isActive: false,
    }, false);
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', roleId: 'retired-admin' });

    const captured = await invoke(createHandler, validBody);

    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ error: 'Unauthorized' });
    expect(adminAuthState.createUser).not.toHaveBeenCalled();
  });

  it('still authorizes a role document written before the isActive flag existed', async () => {
    writeDoc('roles', 'legacy-admin', {
      id: 'legacy-admin', name: 'Legacy Admin',
      // `products:read` so viewer-role is a subset -- this test is about the
      // missing isActive flag, not about the subset rule.
      permissions: ['users:read', 'users:write', 'roles:write', 'products:read'],
      isSystem: true,
    }, false);
    expect(store.docs.get('roles/legacy-admin')?.data.isActive).toBeUndefined();
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', roleId: 'legacy-admin' });

    const captured = await invoke(createHandler, validBody);

    expect(captured.status).toBe(201);
    expect(userDoc('uid-new')?.roleId).toBe('viewer-role');
  });

  it('refuses a role rewrite by a caller whose role was deactivated', async () => {
    writeDoc('roles', 'retired-admin', {
      id: 'retired-admin', name: 'Retired Admin',
      permissions: ['users:read', 'users:write', 'roles:write'],
      isSystem: true, isActive: false,
    }, false);
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', roleId: 'retired-admin' });

    const captured = await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'admin-role' });

    expect(captured.status).toBe(403);
    expect(userDoc('uid-1')?.roleId).toBe('viewer-role');
    expect(store.claims.has('uid-1')).toBe(false);
  });
});

describe('POST /api/users/update-role', () => {
  it('updates the claim, the document and writes an audit entry', async () => {
    const captured = await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'admin-role' });

    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({ success: true, roleId: 'admin-role' });
    expect(store.claims.get('uid-1')).toEqual({ roleId: 'admin-role' });
    expect(userDoc('uid-1')).toMatchObject({ roleId: 'admin-role', updatedBy: 'actor-1' });

    expect(store.auditWrites).toHaveLength(1);
    expect(store.auditWrites[0]?.data).toMatchObject({
      action: 'USER_ROLE_UPDATED',
      resource: 'users',
      resourceId: 'uid-1',
      userId: 'actor-1',
      details: { previousRoleId: 'viewer-role', roleId: 'admin-role' },
    });
  });

  it('keeps PII out of the audit entry', async () => {
    await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'admin-role' });
    expect(JSON.stringify(store.auditWrites)).not.toContain('existing@example.com');
  });

  it('returns 404 and writes no claim for a user that has no document', async () => {
    const captured = await invoke(updateRoleHandler, { uid: 'ghost', roleId: 'admin-role' });

    expect(captured.status).toBe(404);
    expect(captured.body).toMatchObject({ code: 'USER_NOT_FOUND' });
    expect(store.claims.has('ghost')).toBe(false);
    expect(store.auditWrites).toHaveLength(0);
  });

  it('refuses a role manager re-roling their OWN account', async () => {
    // `evaluateRoleAssignment` implements a self-assignment guard, but it can only
    // fire when the caller passes the target uid. `update-role` omitted that
    // argument, so the guard was unreachable on the only path where an EXISTING
    // target user exists - exactly the case its own comment says it closes. A
    // delegated role manager could therefore hand themselves any role the subset
    // check allowed (after widening their own role document first).
    //
    // The default caller is actor-1 with `admin-role`, which holds `roles:write`.
    // The target is `viewer-role` = ['products:read'], a strict SUBSET of
    // admin-role's permissions, so the subset check allows it. The ONLY thing that
    // can deny this request is the self-assignment guard - and if the guard were
    // missing, actor-1's own role would silently change from admin-role to
    // viewer-role, which is the escalation.
    const captured = await invoke(updateRoleHandler, { uid: 'actor-1', roleId: 'viewer-role' });

    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({
      error: 'You cannot assign a role to your own account',
    });
    // Nothing changed: no claim written and the document untouched.
    expect(store.claims.has('actor-1')).toBe(false);
    expect(userDoc('actor-1')?.roleId).toBe('admin-role');
    expect(store.auditWrites).toHaveLength(0);
  });

  // ── Offboarding floor on the role-change path ─────────────────────────────
  //
  // `owner` is bootstrap-only, so demoting the last one is as unrecoverable as
  // deactivating or deleting it - and the client-side floor in UsersService
  // does not see role changes. `evaluateRoleAssignment` checks only the role
  // being assigned, so without this guard a delegated role manager could
  // demote the last owner.
  describe('last-owner floor', () => {
    const seedOwner = (id: string, extra: Record<string, unknown> = {}) =>
      writeDoc('users', id, {
        firebaseUid: id, email: `${id}@example.com`, displayName: id,
        roleId: 'owner', isActive: true, deletedAt: null, ...extra,
      }, false);

    it('refuses to demote the last active owner', async () => {
      seedOwner('owner-1');

      const captured = await invoke(updateRoleHandler, { uid: 'owner-1', roleId: 'viewer-role' });

      expect(captured.status).toBe(409);
      expect(String(captured.body.error)).toMatch(/last active owner/);
      // Nothing was written: no claim, no document change, no audit entry.
      expect(store.claims.has('owner-1')).toBe(false);
      expect(userDoc('owner-1')?.roleId).toBe('owner');
      expect(store.auditWrites).toHaveLength(0);
    });

    it('allows the demotion when another active owner remains', async () => {
      seedOwner('owner-1');
      seedOwner('owner-2');

      const captured = await invoke(updateRoleHandler, { uid: 'owner-1', roleId: 'viewer-role' });

      expect(captured.status).toBe(200);
      expect(store.claims.get('owner-1')).toEqual({ roleId: 'viewer-role' });
      expect(userDoc('owner-1')?.roleId).toBe('viewer-role');
    });

    it('does not count an INACTIVE owner as a remaining owner', async () => {
      seedOwner('owner-1');
      seedOwner('owner-2', { isActive: false });

      expect((await invoke(updateRoleHandler, { uid: 'owner-1', roleId: 'viewer-role' })).status).toBe(409);
    });

    it('does not count a SOFT-DELETED owner as a remaining owner', async () => {
      seedOwner('owner-1');
      seedOwner('owner-2', { deletedAt: { __ts: 1 } });

      expect((await invoke(updateRoleHandler, { uid: 'owner-1', roleId: 'viewer-role' })).status).toBe(409);
    });

    it('does not block demoting an owner that is already inactive', async () => {
      seedOwner('owner-1', { isActive: false });

      expect((await invoke(updateRoleHandler, { uid: 'owner-1', roleId: 'viewer-role' })).status).toBe(200);
    });
  });

  it('is idempotent: replaying the same request converges without duplicating the document', async () => {
    await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'admin-role' });
    const captured = await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'admin-role' });

    expect(captured.status).toBe(200);
    expect(userDoc('uid-1')?.roleId).toBe('admin-role');
    expect(store.auditWrites.map((a) => a.data.details)).toEqual([
      { previousRoleId: 'viewer-role', roleId: 'admin-role' },
      { previousRoleId: 'admin-role', roleId: 'admin-role' },
    ]);
  });

  it('surfaces the real failure when the document write fails after the claim landed', async () => {
    store.failTransaction = true;

    const captured = await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'admin-role' });

    expect(captured.status).toBe(500);
    expect(captured.body).toMatchObject({ error: 'Failed to update role' });
    expect(String(captured.body.detail)).toMatch(/transaction aborted/);
    expect(store.claims.get('uid-1')).toEqual({ roleId: 'admin-role' });
    expect(userDoc('uid-1')?.roleId).toBe('viewer-role');
  });

  it('reports a document that vanished between the pre-check and the transaction as not found', async () => {
    store.setTransactionDocMissing = true;

    const captured = await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'admin-role' });

    expect(captured.status).toBe(404);
    expect(captured.body).toMatchObject({ code: 'USER_NOT_FOUND' });
    expect(String(captured.body.detail)).toMatch(/disappeared/);
  });

  it('rejects a non-POST method', async () => {
    expect((await invoke(updateRoleHandler, {}, 'DELETE')).status).toBe(405);
  });

  it('rejects a body larger than the cap', async () => {
    const captured = await invokeChunked(
      updateRoleHandler,
      JSON.stringify({ uid: 'uid-1', roleId: 'admin-role', note: 'x'.repeat(64 * 1024) }),
      4096,
    );

    expect(captured.status).toBe(413);
    expect(store.claims.has('uid-1')).toBe(false);
    expect(store.auditWrites).toHaveLength(0);
  });

  it('rejects a JSON body that is not an object', async () => {
    expect((await invoke(updateRoleHandler, 'null')).status).toBe(400);
  });

  it('rejects a field of the wrong type', async () => {
    expect((await invoke(updateRoleHandler, { uid: 42, roleId: 'admin-role' })).status).toBe(400);
  });

  it('refuses a caller that may write users but not read them', async () => {
    writeDoc('roles', 'writeonly-role', { id: 'writeonly-role', name: 'Write Only', permissions: ['users:write', 'roles:write'], isSystem: true }, false);
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', roleId: 'writeonly-role' });

    const captured = await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'admin-role' });

    expect(captured.status).toBe(403);
    expect(userDoc('uid-1')?.roleId).toBe('viewer-role');
    expect(store.claims.has('uid-1')).toBe(false);
    expect(store.auditWrites).toHaveLength(0);
  });

  it('rejects a missing uid', async () => {
    expect((await invoke(updateRoleHandler, { roleId: 'admin-role' })).status).toBe(400);
  });

  it('rejects an unknown role before touching the user document', async () => {
    const captured = await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'ghost-role' });
    expect(captured.status).toBe(400);
    expect(userDoc('uid-1')?.roleId).toBe('viewer-role');
  });

  it('refuses to assign the bootstrap owner role', async () => {
    const captured = await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'owner' });
    expect(captured.status).toBe(400);
    expect(userDoc('uid-1')?.roleId).toBe('viewer-role');
  });

  it('refuses a caller that may write users but may not assign roles', async () => {
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', roleId: 'hr-role' });

    const captured = await invoke(updateRoleHandler, { uid: 'uid-1', roleId: 'admin-role' });

    expect(captured.status).toBe(403);
    expect(userDoc('uid-1')?.roleId).toBe('viewer-role');
    expect(store.claims.has('uid-1')).toBe(false);
  });
});
