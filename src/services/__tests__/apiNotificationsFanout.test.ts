import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';

interface Doc {
  data: Record<string, unknown>;
  exists: boolean;
}

const adminAuthState = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
}));

const store = vi.hoisted(() => ({
  docs: new Map<string, Doc>(),
  auditWrites: [] as Array<{ path: string; data: Record<string, unknown> }>,
  batches: [] as Array<Array<{ path: string; data: Record<string, unknown> }>>,
  failCommit: false,
  nextId: 0,
}));

function snapshot(name: string, id: string) {
  const doc = store.docs.get(`${name}/${id}`) ?? { data: {}, exists: false };
  return { id, exists: doc.exists, data: () => doc.data };
}

function refFor(name: string, id: string) {
  return {
    id,
    path: `${name}/${id}`,
    get: async () => snapshot(name, id),
    set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      const key = `${name}/${id}`;
      const existing = store.docs.get(key);
      store.docs.set(key, {
        data: opts?.merge === true && existing ? { ...existing.data, ...data } : { ...data },
        exists: true,
      });
    },
    update: (data: Record<string, unknown>) => {
      const key = `${name}/${id}`;
      const existing = store.docs.get(key) ?? { data: {}, exists: false };
      store.docs.set(key, { data: { ...existing.data, ...data }, exists: true });
    },
  };
}

/**
 * Provision the active `users` document that api/_lib/auth.ts now requires for
 * every authenticated caller. Seeded per test so it cannot leak into other
 * tests' permission-targeted recipient sets.
 */
function seedCaller(uid: string, roleId: string): void {
  writeDoc('users', uid, { firebaseUid: uid, roleId, isActive: true, deletedAt: null });
}

function collectionFor(name: string) {
  return {
    doc: (id?: string) => refFor(name, id ?? `${name}-auto-${store.nextId++}`),
    get: async () => {
      const docs = [...store.docs.entries()]
        .filter(([key]) => key.startsWith(`${name}/`))
        .map(([key]) => {
          const id = key.slice(name.length + 1);
          const doc = store.docs.get(key) as Doc;
          return { id, exists: doc.exists, data: () => doc.data };
        });
      return { docs, empty: docs.length === 0 };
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
    verifyIdToken: (...args: unknown[]) => adminAuthState.verifyIdToken(...(args as [])),
  }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => ({ __serverTimestamp: true }) },
  getFirestore: () => ({
    collection: (name: string) => collectionFor(name),
    batch: () => {
      const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
      return {
        set: (ref: { path: string }, data: Record<string, unknown>) => {
          writes.push({ path: ref.path, data });
        },
        commit: async () => {
          if (store.failCommit) throw new Error('batch commit failed: unavailable');
          store.batches.push(writes);
          for (const write of writes) {
            const [name, id] = write.path.split('/');
            const name0 = name ?? '';
            const existing = store.docs.get(write.path);
            store.docs.set(write.path, {
              data: name0 === 'users' && existing ? { ...existing.data, ...write.data } : { ...write.data },
              exists: true,
            });
            if (name0 === 'audit_logs') store.auditWrites.push({ path: write.path, data: write.data });
          }
        },
      };
    },
  }),
}));

const fanoutHandler = (await import('../../../api/notifications/fanout.js')).default;
const { parseFanoutRequest, grantsFanoutCapability, isDeliverableUser } = await import(
  '../../../api/_lib/notifications.js'
);
// The fanout endpoint is rate limited per uid; the limiter is module state, so
// it must be cleared between tests or the later ones see a 429.
const { __resetRateLimits } = await import('../../../api/_lib/rateLimit.js');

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

function makeReq(rawBody: string, method = 'POST', authorized = true): IncomingMessage {
  const req = {
    method,
    headers: authorized ? { authorization: 'Bearer test-token' } : {},
    on(event: string, cb: (arg?: unknown) => void) {
      if (event === 'data') queueMicrotask(() => cb(Buffer.from(rawBody)));
      if (event === 'end') queueMicrotask(() => cb());
      return req;
    },
    destroy: vi.fn(),
  } as unknown as IncomingMessage;
  return req;
}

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

async function invoke(body: unknown, method = 'POST', authorized = true): Promise<Captured> {
  const { res, captured } = makeRes();
  const raw = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  await fanoutHandler(makeReq(raw, method, authorized), res);
  return captured;
}

async function invokeChunked(body: string, chunkSize: number): Promise<Captured> {
  const { res, captured } = makeRes();
  await fanoutHandler(makeChunkedReq(body, chunkSize), res);
  return captured;
}

function writeDoc(name: string, id: string, data: Record<string, unknown>): void {
  store.docs.set(`${name}/${id}`, { data, exists: true });
}

function notificationDocs(): Array<Record<string, unknown>> {
  return [...store.docs.entries()]
    .filter(([key]) => key.startsWith('notifications/'))
    .map(([key, doc]) => ({ id: key.slice('notifications/'.length), ...doc.data }));
}

const validBody = {
  title: 'تم استلام طلب شراء',
  message: 'تم إنشاء طلب شراء جديد GR-000001.',
  type: 'success',
  link: '/procurement/goods-receipts',
  permissions: ['inventory:write'],
};

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimits();
  process.env.FIREBASE_SERVICE_ACCOUNT = SERVICE_ACCOUNT;
  store.docs.clear();
  store.auditWrites.length = 0;
  store.batches.length = 0;
  store.failCommit = false;
  store.nextId = 0;

  writeDoc('roles', 'owner', { id: 'owner', permissions: [], isSystem: true });
  writeDoc('roles', 'admin', { id: 'admin', permissions: ['users:read', 'settings:write'], isSystem: true });
  writeDoc('roles', 'sales-rep', {
    id: 'sales-rep',
    permissions: ['sales:read', 'sales:write', 'sales:approve'],
    isSystem: true,
  });
  writeDoc('roles', 'viewer', { id: 'viewer', permissions: ['products:read'], isSystem: true });
  writeDoc('roles', 'deactivated', {
    id: 'deactivated',
    permissions: ['inventory:write'],
    isSystem: true,
    isActive: false,
  });

  writeDoc('users', 'uid-inv-1', {
    firebaseUid: 'uid-inv-1',
    roleId: 'inventory-clerk',
    isActive: true,
    deletedAt: null,
  });
  writeDoc('users', 'uid-inv-2', {
    firebaseUid: 'uid-inv-2',
    roleId: 'inventory-clerk',
    isActive: true,
    deletedAt: null,
  });
  writeDoc('roles', 'inventory-clerk', {
    id: 'inventory-clerk',
    permissions: ['inventory:read', 'inventory:write'],
    isSystem: true,
  });
  writeDoc('users', 'uid-off', {
    firebaseUid: 'uid-off',
    roleId: 'inventory-clerk',
    isActive: false,
    deletedAt: null,
  });
  writeDoc('users', 'uid-deleted', {
    firebaseUid: 'uid-deleted',
    roleId: 'inventory-clerk',
    isActive: true,
    deletedAt: { seconds: 1 },
  });
  writeDoc('users', 'uid-sales', {
    firebaseUid: 'uid-sales',
    roleId: 'sales-rep',
    isActive: true,
    deletedAt: null,
  });
  writeDoc('users', 'doc-id-only', { roleId: 'inventory-clerk', isActive: true, deletedAt: null });
  writeDoc('users', 'uid-deactivated-role', {
    firebaseUid: 'uid-deactivated-role',
    roleId: 'deactivated',
    isActive: true,
    deletedAt: null,
  });
  writeDoc('users', 'uid-actor', {
    firebaseUid: 'uid-actor',
    roleId: 'admin',
    isActive: true,
    deletedAt: null,
  });

  // NOTE: api/_lib/auth.ts now refuses an inactive / deleted / unprovisioned
  // account before any capability check runs, so a caller identity needs a
  // `users` document or the expected 403 would surface as a 401 instead. Those
  // documents are seeded inside the individual tests that need them (see
  // `seedCaller` below) rather than here, because seeding them globally would
  // add extra permission-targeted recipients and change the delivery counts
  // the fanout tests assert.

  adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'uid-actor', roleId: 'admin' });
});

afterEach(() => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
});

describe('api/_lib/notifications capability check', () => {
  it('grants the fanout only to the enumerated broadcast capabilities', () => {
    expect(grantsFanoutCapability(['settings:write'])).toBe(true);
    expect(grantsFanoutCapability(['procurement:approve'])).toBe(true);
    expect(grantsFanoutCapability(['procurement:write'])).toBe(true);
    expect(grantsFanoutCapability(['sales:approve'])).toBe(true);
    expect(grantsFanoutCapability(['production:approve'])).toBe(true);
    expect(grantsFanoutCapability(['inventory:write'])).toBe(true);
    expect(grantsFanoutCapability(['accounting:post'])).toBe(true);
    expect(grantsFanoutCapability(['inventory:transfer'])).toBe(true);
    expect(grantsFanoutCapability(['users:delete'])).toBe(true);
    expect(grantsFanoutCapability(['hr:write'])).toBe(true);
  });

  it('refuses a plain write permission that is not a broadcast capability', () => {
    expect(grantsFanoutCapability(['documents:write'])).toBe(false);
    expect(grantsFanoutCapability(['products:write'])).toBe(false);
    expect(grantsFanoutCapability(['users:write'])).toBe(false);
    expect(grantsFanoutCapability(['documents:write', 'products:write'])).toBe(false);
  });

  it('refuses a read-only role', () => {
    expect(grantsFanoutCapability(['products:read', 'sales:read'])).toBe(false);
    expect(grantsFanoutCapability([])).toBe(false);
  });

  it('requires an active, non-soft-deleted user with a firebase uid', () => {
    expect(isDeliverableUser({ isActive: true, deletedAt: null, firebaseUid: 'u' })).toBe(true);
    expect(isDeliverableUser({ isActive: true, firebaseUid: 'u' })).toBe(true);
    expect(isDeliverableUser({ isActive: false, deletedAt: null, firebaseUid: 'u' })).toBe(false);
    expect(isDeliverableUser({ isActive: true, deletedAt: { seconds: 1 }, firebaseUid: 'u' })).toBe(false);
    expect(isDeliverableUser({ isActive: true, deletedAt: null })).toBe(false);
    expect(isDeliverableUser({ deletedAt: null, firebaseUid: 'u' })).toBe(false);
  });

  it('parses a permission-targeted request', () => {
    const result = parseFanoutRequest({ ...validBody });
    expect(result).toEqual({
      ok: true,
      value: {
        title: validBody.title,
        message: validBody.message,
        type: 'success',
        link: '/procurement/goods-receipts',
        permissions: ['inventory:write'],
        userIds: [],
        excludeUserIds: [],
      },
    });
  });

  it('treats an empty userIds list with permissions as permission targeting', () => {
    const result = parseFanoutRequest({ ...validBody, userIds: [] });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.userIds).toEqual([]);
  });
});

describe('POST /api/notifications/fanout', () => {
  it('resolves recipients server-side and writes stamped notifications', async () => {
    const captured = await invoke(validBody);

    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({ delivered: 2, targeting: 'permissions' });
    expect(notificationDocs()).toHaveLength(2);
    expect(notificationDocs()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: 'uid-inv-1',
          title: validBody.title,
          message: validBody.message,
          type: 'success',
          link: '/procurement/goods-receipts',
          isRead: false,
          createdBy: 'uid-actor',
        }),
      ]),
    );
    expect(notificationDocs()[0]?.createdAt).toEqual({ __serverTimestamp: true });
    expect(notificationDocs()[0]?.updatedAt).toEqual({ __serverTimestamp: true });
  });

  it('never returns the recipient list, so the endpoint is not a uid/role oracle', async () => {
    const captured = await invoke(validBody);
    expect(Object.keys(captured.body).sort()).toEqual(['delivered', 'targeting']);
    expect(JSON.stringify(captured.body)).not.toContain('uid-inv-1');
  });

  it('excludes inactive, soft-deleted and uid-less users', async () => {
    await invoke(validBody);
    const recipients = notificationDocs().map((doc) => doc.userId).sort();
    expect(recipients).toEqual(['uid-inv-1', 'uid-inv-2']);
  });

  it('excludes users whose only matching role is deactivated', async () => {
    await invoke({ ...validBody, permissions: ['products:read'] });
    expect(notificationDocs()).toHaveLength(0);
  });

  it('excludes the roles the caller named that grant none of the permissions', async () => {
    const captured = await invoke({ ...validBody, permissions: ['reports:export'] });
    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({ delivered: 0, targeting: 'permissions' });
    expect(notificationDocs()).toHaveLength(0);
  });

  it('does not exclude the acting user unless the caller excludes it', async () => {
    await invoke({ ...validBody, permissions: ['settings:write'] });
    expect(notificationDocs().map((doc) => doc.userId)).toEqual(['uid-actor']);
  });

  it('honours excludeUserIds by firebase uid', async () => {
    await invoke({ ...validBody, excludeUserIds: ['uid-inv-1'] });
    expect(notificationDocs().map((doc) => doc.userId)).toEqual(['uid-inv-2']);
  });

  it('prefers explicit userIds over permission targeting', async () => {
    const captured = await invoke({
      ...validBody,
      userIds: ['uid-sales', 'uid-sales'],
      permissions: ['inventory:write'],
    });

    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({ delivered: 1, targeting: 'userIds' });
    expect(notificationDocs().map((doc) => doc.userId)).toEqual(['uid-sales']);
  });

  it('deduplicates recipients that appear under several roles or documents', async () => {
    writeDoc('users', 'doc-alt', {
      firebaseUid: 'uid-inv-1',
      roleId: 'sales-rep',
      isActive: true,
      deletedAt: null,
    });

    const captured = await invoke({ ...validBody, permissions: ['inventory:write', 'sales:write'] });

    expect(captured.body).toMatchObject({ delivered: 3 });
    const uids = notificationDocs().map((doc) => doc.userId);
    expect(new Set(uids).size).toBe(uids.length);
    expect([...uids].sort()).toEqual(['uid-inv-1', 'uid-inv-2', 'uid-sales']);
  });

  it('writes an audit entry with counts and no notification content', async () => {
    await invoke({ ...validBody, message: 'CONFIDENTIAL GR-000042 for ACME at 250000' });

    expect(store.auditWrites).toHaveLength(1);
    const entry = store.auditWrites[0]?.data;
    expect(entry).toMatchObject({
      action: 'NOTIFICATION_FANOUT',
      resource: 'notifications',
      userId: 'uid-actor',
      details: {
        targeting: 'permissions',
        delivered: 2,
        permissionCount: 1,
        excludedCount: 0,
        type: 'success',
        relatedId: null,
      },
    });
    const serialized = JSON.stringify(store.auditWrites);
    expect(serialized).not.toContain('ACME');
    expect(serialized).not.toContain('250000');
    expect(serialized).not.toContain('CONFIDENTIAL');
    expect(serialized).not.toContain('uid-inv-1');
  });

  it('records an audit entry even when nothing matched a recipient', async () => {
    const captured = await invoke({ ...validBody, permissions: ['documents:write'] });

    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({ delivered: 0, targeting: 'permissions' });
    expect(store.auditWrites).toHaveLength(1);
    expect(store.auditWrites[0]?.data).toMatchObject({ details: { delivered: 0 } });
  });

  it('carries the audit entry in the same batch as the last chunk', async () => {
    await invoke(validBody);
    expect(store.batches).toHaveLength(1);
    expect(store.batches[0]?.some((write) => write.path.startsWith('audit_logs/'))).toBe(true);
  });

  it('chunks a large fanout and audits only in the final batch', async () => {
    for (let i = 0; i < 401; i++) {
      writeDoc('users', `uid-bulk-${i}`, {
        firebaseUid: `uid-bulk-${i}`,
        roleId: 'inventory-clerk',
        isActive: true,
        deletedAt: null,
      });
    }

    const captured = await invoke(validBody);

    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({ delivered: 403 });
    expect(store.batches).toHaveLength(2);
    expect(store.batches[0]).toHaveLength(400);
    expect(store.batches[1]?.filter((w) => w.path.startsWith('notifications/'))).toHaveLength(3);
    expect(store.batches[0]?.some((write) => write.path.startsWith('audit_logs/'))).toBe(false);
    expect(store.auditWrites).toHaveLength(1);
  });

  it('surfaces the real failure when the batch cannot commit', async () => {
    store.failCommit = true;
    const captured = await invoke(validBody);

    expect(captured.status).toBe(500);
    expect(captured.body).toMatchObject({ error: 'Failed to deliver notification fanout' });
    expect(String(captured.body.detail)).toMatch(/batch commit failed/);
    expect(store.auditWrites).toHaveLength(0);
  });

  it('refuses a caller whose role has no fanout capability', async () => {
    seedCaller('uid-viewer', 'viewer');
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'uid-viewer', roleId: 'viewer' });

    const captured = await invoke(validBody);

    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({
      error: 'Forbidden: insufficient permissions to fan out notifications',
    });
    expect(String(captured.body.detail)).toContain('viewer');
    expect(notificationDocs()).toHaveLength(0);
    expect(store.auditWrites).toHaveLength(0);
  });

  it('refuses a caller with no role at all', async () => {
    seedCaller('uid-orphan', 'orphan');
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'uid-orphan', roleId: undefined });

    expect((await invoke(validBody)).status).toBe(403);
    expect(notificationDocs()).toHaveLength(0);
  });

  it('refuses a deactivated caller role', async () => {
    writeDoc('roles', 'gone', { id: 'gone', permissions: ['sales:write'], isActive: false });
    seedCaller('uid-gone', 'gone');
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'uid-gone', roleId: 'gone' });

    expect((await invoke(validBody)).status).toBe(403);
  });

  it('lets a non-admin business role fan out, which the client rules could not', async () => {
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'uid-sales', roleId: 'sales-rep' });

    const captured = await invoke({ ...validBody, permissions: ['sales:approve'] });

    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({ delivered: 1, targeting: 'permissions' });
  });

  it('refuses a role whose only capability is a plain write permission', async () => {
    writeDoc('roles', 'archivist', {
      id: 'archivist',
      permissions: ['documents:read', 'documents:write'],
      isSystem: true,
    });
    writeDoc('users', 'uid-archivist', {
      firebaseUid: 'uid-archivist',
      roleId: 'archivist',
      isActive: true,
      deletedAt: null,
    });
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'uid-archivist', roleId: 'archivist' });

    const captured = await invoke({ ...validBody, permissions: ['documents:write'] });

    expect(captured.status).toBe(403);
    expect(String(captured.body.detail)).toContain('archivist');
    expect(notificationDocs()).toHaveLength(0);
    expect(store.auditWrites).toHaveLength(0);
  });

  it('lets the owner bypass the capability check', async () => {
    seedCaller('uid-owner', 'owner');
    adminAuthState.verifyIdToken.mockResolvedValue({ uid: 'uid-owner', roleId: 'owner' });

    const captured = await invoke(validBody);

    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({ delivered: 2 });
  });

  it('rejects a non-POST method', async () => {
    expect((await invoke({}, 'GET')).status).toBe(405);
  });

  it('rejects a request with no Authorization header', async () => {
    const captured = await invoke(validBody, 'POST', false);
    expect(captured.status).toBe(401);
    expect(captured.body).toMatchObject({ error: 'Unauthorized' });
    expect(String(captured.body.detail)).toMatch(/Missing Authorization header/);
  });

  it('rejects an unverifiable token with the real reason', async () => {
    adminAuthState.verifyIdToken.mockRejectedValue(new Error('Firebase ID token has expired'));

    const captured = await invoke(validBody);

    expect(captured.status).toBe(401);
    expect(String(captured.body.detail)).toMatch(/expired/);
  });

  it('reports a missing service account configuration as unauthorized', async () => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    const captured = await invoke(validBody);
    expect(captured.status).toBe(401);
    expect(String(captured.body.detail)).toMatch(/FIREBASE_SERVICE_ACCOUNT/);
  });

  it('rejects malformed JSON', async () => {
    expect((await invoke('{not json')).status).toBe(400);
  });

  it('rejects a body that is not an object', async () => {
    expect((await invoke('null')).status).toBe(400);
    expect((await invoke('[]')).status).toBe(400);
    expect((await invoke('"a string"')).status).toBe(400);
  });

  it('rejects a body larger than the fanout cap instead of buffering it', async () => {
    const huge = JSON.stringify({ ...validBody, userIds: ['uid-x'.padEnd(64 * 1024, 'x')] });
    const captured = await invokeChunked(huge, 4096);

    expect(captured.status).toBe(413);
    expect(captured.body).toMatchObject({ error: 'Request body too large' });
    expect(notificationDocs()).toHaveLength(0);
    expect(store.auditWrites).toHaveLength(0);
  });

  it('rejects a missing title, message or type', async () => {
    expect((await invoke({ ...validBody, title: '' })).status).toBe(400);
    expect((await invoke({ ...validBody, message: undefined })).status).toBe(400);
    expect((await invoke({ ...validBody, type: undefined })).status).toBe(400);
    expect((await invoke({ ...validBody, title: 42 })).status).toBe(400);
  });

  it('rejects an unknown notification type', async () => {
    const captured = await invoke({ ...validBody, type: 'urgent' });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'Invalid notification type' });
  });

  it('rejects an over-long title or message', async () => {
    expect((await invoke({ ...validBody, title: 't'.repeat(201) })).status).toBe(400);
    expect((await invoke({ ...validBody, message: 'm'.repeat(1001) })).status).toBe(400);
  });

  it('rejects a link that leaves the application', async () => {
    expect((await invoke({ ...validBody, link: 'https://evil.example/steal' })).status).toBe(400);
    expect((await invoke({ ...validBody, link: '//evil.example' })).status).toBe(400);
    expect((await invoke({ ...validBody, link: '/a/../b' })).status).toBe(400);
  });

  it('rejects a request that targets nobody', async () => {
    const captured = await invoke({ ...validBody, permissions: [] });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'Missing required fields' });
  });

  it('rejects malformed targeting arrays', async () => {
    expect((await invoke({ ...validBody, permissions: 'inventory:write' })).status).toBe(400);
    expect((await invoke({ ...validBody, userIds: [42] })).status).toBe(400);
    expect((await invoke({ ...validBody, permissions: ['Inventory:Write'] })).status).toBe(400);
    expect((await invoke({ ...validBody, userIds: ['uid/../other'] })).status).toBe(400);
  });

  it('rejects an oversized targeting set', async () => {
    const tooMany = Array.from({ length: 21 }, (_, i) => `module${String.fromCharCode(97 + i)}:write`);
    const captured = await invoke({ ...validBody, permissions: tooMany });
    expect(captured.status).toBe(400);
    expect(String(captured.body.error)).toMatch(/At most 20 permissions/);
  });

  it('rejects an over-long related id', async () => {
    expect((await invoke({ ...validBody, relatedId: 'r'.repeat(65) })).status).toBe(400);
  });

  it('stores a valid related id on every notification', async () => {
    const captured = await invoke({ ...validBody, relatedId: 'gr_000001' });
    expect(captured.status).toBe(200);
    expect(notificationDocs()[0]?.relatedId).toBe('gr_000001');
  });
});
