import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';

const authState = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
}));

const store = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
}));

const github = vi.hoisted(() => ({
  calls: [] as Array<{ method: string; url: string }>,
  lookupStatus: 200,
  contentStatus: 200,
  contentType: 'application/pdf',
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
    verifyIdToken: async (...args: unknown[]) => authState.verifyIdToken(...(args as [])),
  }),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: (name: string) => ({ doc: (id: string) => ({ get: async () => snapshot(name, id) }) }),
  }),
}));

const downloadHandler = (await import('../../../api/documents/download.js')).default;
const deleteHandler = (await import('../../../api/documents/delete.js')).default;
const uploadHandler = (await import('../../../api/documents/upload.js')).default;
// The upload endpoint is rate limited per uid; the limiter is module state, so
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

function makeReq(query: string, body = '', method = 'GET'): IncomingMessage {
  const req = {
    method,
    url: `/api/documents${query}`,
    headers: { authorization: 'Bearer test-token', host: 'localhost' },
    on(event: string, cb: (arg?: unknown) => void) {
      if (event === 'data') queueMicrotask(() => cb(Buffer.from(body)));
      if (event === 'end') queueMicrotask(() => cb());
      return req;
    },
    destroy: vi.fn(),
  } as unknown as IncomingMessage;
  return req;
}

async function invoke(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  options: { query?: string; body?: unknown; method?: string } = {},
): Promise<Captured> {
  const { res, captured } = makeRes();
  const body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body ?? {});
  await handler(makeReq(options.query ?? '', body, options.method ?? 'GET'), res);
  return captured;
}

/**
 * Seed the `users` document that api/_lib/auth.ts now requires. verifyAuth reads
 * it after verifying the token and refuses an inactive / deleted / missing
 * account, so every authenticated fixture must provision one.
 */
function seedUser(
  uid: string,
  overrides: Record<string, unknown> = {},
): void {
  store.docs.set(`users/${uid}`, {
    firebaseUid: uid,
    email: `${uid}@example.test`,
    displayName: uid,
    roleId: 'clerk',
    isActive: true,
    deletedAt: null,
    ...overrides,
  });
}

function signIn(roleId?: string, userOverrides: Record<string, unknown> = {}): void {
  authState.verifyIdToken.mockResolvedValue({ uid: 'actor-1', ...(roleId ? { roleId } : {}) });
  seedUser('actor-1', { ...(roleId ? { roleId } : {}), ...userOverrides });
}

function role(id: string, permissions: string[], overrides: Record<string, unknown> = {}): void {
  store.docs.set(`roles/${id}`, { id, name: id, permissions, isSystem: true, ...overrides });
}

function record(collection: string, id: string, data: Record<string, unknown> = { name: id }): void {
  store.docs.set(`${collection}/${id}`, data);
}

const downloadOf = (path: string) => `/download?path=${encodeURIComponent(path)}&name=report.pdf`;
const PDF_BYTES = Buffer.from('%PDF-1.4\n%fixture\n', 'latin1');
const uploadOf = (overrides: Record<string, unknown> = {}) => ({
  fileName: 'report.pdf',
  mimeType: 'application/pdf',
  content: PDF_BYTES.toString('base64'),
  module: 'general',
  referenceType: 'general',
  referenceId: 'general',
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimits();
  process.env.FIREBASE_SERVICE_ACCOUNT = SERVICE_ACCOUNT;
  process.env.GITHUB_TOKEN = 'gh-token';
  process.env.GITHUB_OWNER = 'elhamd';
  process.env.GITHUB_REPO = 'documents';

  store.docs.clear();
  github.calls.length = 0;
  github.lookupStatus = 200;
  github.contentStatus = 200;
  github.contentType = 'application/pdf';

  role('clerk', ['documents:read', 'documents:write', 'products:read', 'inventory:read']);
  role('quality', ['documents:read', 'documents:write', 'quality:read']);
  role('production', ['documents:read', 'documents:write', 'production:read']);
  role('sales', ['documents:read', 'documents:write', 'sales:read']);
  role('full', ['documents:read', 'documents:write', 'quality:read', 'production:read', 'sales:read', 'products:read']);
  role('retired', ['documents:read', 'documents:write', 'quality:read'], { isActive: false });
  role('legacy', ['documents:read', 'documents:write', 'quality:read']);
  role('owner', []);
  role('documents-only', ['documents:read', 'documents:write']);
  role('no-documents', ['products:read', 'quality:read']);

  record('products', 'prd-1');
  record('quality_inspections', 'insp-1');
  record('production_orders', 'po-1');
  record('sales_orders', 'so-1');
  record('customers', 'cus-1');
  record('suppliers', 'sup-1');

  signIn('clerk');

  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string }) => {
    const method = init?.method ?? 'GET';
    github.calls.push({ method, url });
    if (url.includes('api.github.com')) {
      const ok = method === 'GET' ? github.lookupStatus === 200 : github.contentStatus === 200;
      return {
        ok,
        status: ok ? 200 : github.lookupStatus,
        headers: {
          get: (key: string) => (key.toLowerCase() === 'content-type' ? github.contentType : 'request-id'),
        },
        json: async () => ({ sha: 'blob-sha' }),
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  delete process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_OWNER;
  delete process.env.GITHUB_REPO;
});

describe('GET /api/documents/download', () => {
  it('serves a file in the caller\'s own domain', async () => {
    signIn('quality');
    const captured = await invoke(downloadHandler, { query: downloadOf('quality/general/insp-1/1700000000000-report.pdf') });
    expect(captured.status).toBe(200);
    expect(github.calls).toHaveLength(1);
  });

  it('hands an active content type back as an inert download', async () => {
    signIn('quality');
    github.contentType = 'image/svg+xml';

    const captured = await invoke(downloadHandler, {
      query: downloadOf('quality/general/insp-1/1700000000000-logo.svg'),
    });

    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({ mimeType: 'application/octet-stream' });

    github.contentType = 'text/html; charset=utf-8';
    const html = await invoke(downloadHandler, {
      query: downloadOf('quality/general/insp-1/1700000000000-page.html'),
    });
    expect(html.body).toMatchObject({ mimeType: 'application/octet-stream' });
  });

  it('passes an inert content type through unchanged', async () => {
    signIn('quality');
    github.contentType = 'image/png';

    const captured = await invoke(downloadHandler, {
      query: downloadOf('quality/general/insp-1/1700000000000-shot.png'),
    });

    expect(captured.body).toMatchObject({ mimeType: 'image/png' });
  });

  it('denies a documents:read holder without the read permission of the attached record', async () => {
    const captured = await invoke(downloadHandler, { query: downloadOf('quality/general/insp-1/1700000000000-report.pdf') });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({
      error: 'Forbidden: read access to the attached record is required',
      required: ['quality:read'],
    });
    expect(github.calls).toHaveLength(0);
  });

  it('denies the same file reached through the inspection reference type', async () => {
    const captured = await invoke(downloadHandler, { query: downloadOf('quality/inspection/insp-1/1700000000000-report.pdf') });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ required: ['quality:read'] });
  });

  it('derives the required permission from the module when nothing is linked to a record', async () => {
    const captured = await invoke(downloadHandler, { query: downloadOf('quality/general/general/1700000000000-report.pdf') });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ required: ['quality:read'] });
  });

  it('leaves an unlinked general document at documents:read alone', async () => {
    const captured = await invoke(downloadHandler, { query: downloadOf('general/general/general/1700000000000-report.pdf') });
    expect(captured.status).toBe(200);
  });

  it('requires the read permission of the master-data entity a file is attached to', async () => {
    const allowed = await invoke(downloadHandler, { query: downloadOf('master-data/product/prd-1/1700000000000-spec.pdf') });
    expect(allowed.status).toBe(200);

    signIn('quality');
    const denied = await invoke(downloadHandler, { query: downloadOf('master-data/product/prd-1/1700000000000-spec.pdf') });
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ required: ['products:read'] });
  });

  it('resolves an order reference to the collection that actually holds it', async () => {
    signIn('sales');
    const sales = await invoke(downloadHandler, { query: downloadOf('sales/order/so-1/1700000000000-so.pdf') });
    expect(sales.status).toBe(200);

    const productionAttachment = await invoke(downloadHandler, { query: downloadOf('sales/order/po-1/1700000000000-po.pdf') });
    expect(productionAttachment.status).toBe(403);
    expect(productionAttachment.body).toMatchObject({ required: ['production:read'] });
  });

  it('does not let a production reader download a sales order attachment', async () => {
    signIn('production');
    const captured = await invoke(downloadHandler, { query: downloadOf('sales/order/so-1/1700000000000-so.pdf') });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ required: ['sales:read'] });
  });

  it('still serves an attachment whose record is gone, but only to the right domain', async () => {
    signIn('quality');
    const allowed = await invoke(downloadHandler, { query: downloadOf('quality/inspection/purged-1/1700000000000-report.pdf') });
    expect(allowed.status).toBe(200);

    signIn('clerk');
    const denied = await invoke(downloadHandler, { query: downloadOf('quality/inspection/purged-1/1700000000000-report.pdf') });
    expect(denied.status).toBe(403);
  });

  it('requires every permission of an ambiguous order reference when the record cannot be found', async () => {
    signIn('production');
    const captured = await invoke(downloadHandler, { query: downloadOf('general/order/vanished/1700000000000-x.pdf') });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ required: ['production:read', 'sales:read'] });
  });

  it('keeps the documents:read gate in front of the reference check', async () => {
    signIn('no-documents');
    const captured = await invoke(downloadHandler, { query: downloadOf('general/general/general/1700000000000-report.pdf') });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ error: 'Unauthorized' });
  });

  it('grants a deactivated role nothing, whatever its permission list says', async () => {
    signIn('retired');
    const captured = await invoke(downloadHandler, { query: downloadOf('quality/general/insp-1/1700000000000-report.pdf') });
    expect(captured.status).toBe(403);
    expect(github.calls).toHaveLength(0);
  });

  it('still serves a role document written before the isActive flag existed', async () => {
    signIn('legacy');
    const captured = await invoke(downloadHandler, { query: downloadOf('quality/general/insp-1/1700000000000-report.pdf') });
    expect(captured.status).toBe(200);
  });

  it('lets the bootstrap owner through every gate', async () => {
    signIn('owner');
    const captured = await invoke(downloadHandler, { query: downloadOf('quality/general/insp-1/1700000000000-report.pdf') });
    expect(captured.status).toBe(200);
  });

  it('refuses an unsigned caller', async () => {
    authState.verifyIdToken.mockRejectedValue(new Error('token expired'));
    const captured = await invoke(downloadHandler, { query: downloadOf('general/general/general/1700000000000-report.pdf') });
    expect(captured.status).toBe(401);
  });

  it('rejects a traversal before it reaches a permission check', async () => {
    const captured = await invoke(downloadHandler, { query: downloadOf('../secrets/general/general/1700000000000-env') });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'Invalid path' });
    expect(github.calls).toHaveLength(0);
  });

  it('rejects a path outside the store namespace', async () => {
    const captured = await invoke(downloadHandler, { query: downloadOf('.github/workflows/deploy.yml') });
    expect(captured.status).toBe(400);
  });

  it('rejects a POST', async () => {
    expect((await invoke(downloadHandler, { method: 'POST' })).status).toBe(405);
  });

  it('rejects a file name that escapes its directory', async () => {
    const captured = await invoke(downloadHandler, { query: '/download?path=general/general/general/1700000000000-x.pdf&name=..%2F..%2Fenv' });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'Invalid file name' });
  });
});

describe('POST /api/documents/delete', () => {
  const bodyOf = (path: string) => ({ repositoryPath: path });

  it('deletes a file in the caller\'s own domain', async () => {
    signIn('quality');
    const captured = await invoke(deleteHandler, {
      method: 'POST',
      body: bodyOf('quality/inspection/insp-1/1700000000000-report.pdf'),
    });
    expect(captured.status).toBe(200);
    expect(github.calls.map((c) => c.method)).toEqual(['GET', 'DELETE']);
  });

  it('denies a documents:write holder without the read permission of the attached record', async () => {
    const captured = await invoke(deleteHandler, {
      method: 'POST',
      body: bodyOf('quality/inspection/insp-1/1700000000000-report.pdf'),
    });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ required: ['quality:read'] });
    expect(github.calls).toHaveLength(0);
  });

  it('deletes an unlinked inventory document for an inventory reader', async () => {
    const captured = await invoke(deleteHandler, {
      method: 'POST',
      body: bodyOf('inventory/general/general/1700000000000-count.pdf'),
    });
    expect(captured.status).toBe(200);
  });

  it('denies the same document to a caller with documents:write but no inventory access', async () => {
    signIn('quality');
    const captured = await invoke(deleteHandler, {
      method: 'POST',
      body: bodyOf('inventory/general/general/1700000000000-count.pdf'),
    });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ required: ['inventory:read'] });
  });

  it('grants a deactivated role nothing', async () => {
    signIn('retired');
    const captured = await invoke(deleteHandler, {
      method: 'POST',
      body: bodyOf('quality/inspection/insp-1/1700000000000-report.pdf'),
    });
    expect(captured.status).toBe(403);
  });

  it('rejects a traversal before it reaches GitHub', async () => {
    const captured = await invoke(deleteHandler, {
      method: 'POST',
      body: bodyOf('../secrets/general/general/1700000000000-env'),
    });
    expect(captured.status).toBe(400);
    expect(github.calls).toHaveLength(0);
  });

  it('keeps the idempotent answer for a blob that is already gone', async () => {
    github.lookupStatus = 404;
    const captured = await invoke(deleteHandler, {
      method: 'POST',
      body: bodyOf('general/general/general/1700000000000-report.pdf'),
    });
    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({ success: true });
  });
});

describe('POST /api/documents/upload', () => {
  it('accepts a file attached to a record the caller may read', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'master-data', referenceType: 'product', referenceId: 'prd-1' }),
    });
    expect(captured.status).toBe(201);
    expect(String(captured.body.repositoryPath)).toContain('master-data/product/prd-1/');
  });

  it('refuses an attachment to a record that does not exist', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'master-data', referenceType: 'product', referenceId: 'ghost' }),
    });
    expect(captured.status).toBe(404);
    expect(captured.body).toMatchObject({ error: 'Referenced record not found' });
    expect(github.calls).toHaveLength(0);
  });

  it('refuses an attachment to a record the caller may not read', async () => {
    signIn('quality');
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'master-data', referenceType: 'product', referenceId: 'prd-1' }),
    });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ required: ['products:read'] });
    expect(github.calls).toHaveLength(0);
  });

  it('resolves an order attachment to the order kind it names', async () => {
    signIn('sales');
    const sales = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'sales', referenceType: 'order', referenceId: 'so-1' }),
    });
    expect(sales.status).toBe(201);

    const production = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'sales', referenceType: 'order', referenceId: 'po-1' }),
    });
    expect(production.status).toBe(403);
    expect(production.body).toMatchObject({ required: ['production:read'] });
  });

  it('treats the optional-reference sentinel as no record at all', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'general', referenceType: 'product', referenceId: 'general' }),
    });
    expect(captured.status).toBe(201);
  });

  it('falls back to the module permission for an unlinked reference', async () => {
    signIn('quality');
    const denied = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'production', referenceType: 'general', referenceId: 'general' }),
    });
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ required: ['production:read'] });

    signIn('production');
    const allowed = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'production', referenceType: 'general', referenceId: 'general' }),
    });
    expect(allowed.status).toBe(201);
  });

  it('accepts a free-text reference that names no record type', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'general', referenceType: 'general', referenceId: 'PO-2026-0001' }),
    });
    expect(captured.status).toBe(201);
  });

  it('keeps the documents:write gate in front of the reference check', async () => {
    signIn('no-documents');
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'quality', referenceType: 'inspection', referenceId: 'insp-1' }),
    });
    expect(captured.status).toBe(403);
    expect(captured.body).toMatchObject({ error: 'Unauthorized' });
  });

  it('grants a deactivated role nothing', async () => {
    signIn('retired');
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'quality', referenceType: 'general', referenceId: 'general' }),
    });
    expect(captured.status).toBe(403);
    expect(github.calls).toHaveLength(0);
  });

  it('still accepts an upload from a role document written before the isActive flag', async () => {
    signIn('legacy');
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ module: 'quality', referenceType: 'general', referenceId: 'general' }),
    });
    expect(captured.status).toBe(201);
  });

  it('leaves an unlinked general document at documents:write alone', async () => {
    const captured = await invoke(uploadHandler, { method: 'POST', body: uploadOf() });
    expect(captured.status).toBe(201);
  });

  it('rejects a disallowed mime type before the reference check', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ mimeType: 'application/x-msdownload', module: 'quality', referenceType: 'general', referenceId: 'general' }),
    });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'File type not allowed' });
  });

  it('refuses SVG, which is a scriptable document the store would serve inline', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({
        fileName: 'logo.svg',
        mimeType: 'image/svg+xml',
        content: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'latin1').toString('base64'),
      }),
    });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'File type not allowed' });
    expect(github.calls).toHaveLength(0);
  });

  it('refuses content that does not match the declared type', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({
        fileName: 'report.pdf',
        mimeType: 'application/pdf',
        content: Buffer.from('<html><script>fetch("x")</script></html>', 'latin1').toString('base64'),
      }),
    });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'File content does not match the declared type (application/pdf)' });
    expect(github.calls).toHaveLength(0);
  });

  it('refuses a PNG that is really an HTML page', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({
        fileName: 'shot.png',
        mimeType: 'image/png',
        content: Buffer.from('<!doctype html><html></html>', 'latin1').toString('base64'),
      }),
    });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'File content does not match the declared type (image/png)' });
  });

  it('refuses binary bytes declared as text', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({
        fileName: 'notes.txt',
        mimeType: 'text/plain',
        content: Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]).toString('base64'),
      }),
    });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'File content does not match the declared type (text/plain)' });
  });

  it('refuses a body that is not decodable', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ content: '   ' }),
    });
    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'File content could not be decoded' });
  });

  it('accepts real PNG, JPEG, ZIP, DOCX, CSV and plain-text bytes', async () => {
    const fixtures: Array<{ fileName: string; mimeType: string; bytes: Buffer }> = [
      { fileName: 'shot.png', mimeType: 'image/png', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]) },
      { fileName: 'shot.jpg', mimeType: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]) },
      { fileName: 'bundle.zip', mimeType: 'application/zip', bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]) },
      { fileName: 'sheet.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]) },
      { fileName: 'rows.csv', mimeType: 'text/csv', bytes: Buffer.from('a,b\n1,2\n', 'utf8') },
      { fileName: 'notes.txt', mimeType: 'text/plain', bytes: Buffer.from('plain notes\n', 'utf8') },
    ];

    for (const fixture of fixtures) {
      const captured = await invoke(uploadHandler, {
        method: 'POST',
        body: uploadOf({ ...fixture, content: fixture.bytes.toString('base64') }),
      });
      expect(captured.status, `${fixture.fileName} should be accepted`).toBe(201);
    }
  });

  it('refuses an oversized document body before decoding it', async () => {
    const captured = await invoke(uploadHandler, {
      method: 'POST',
      body: uploadOf({ content: 'A'.repeat(3 * 1024 * 1024 * 2) }),
    });
    // 413: the body is refused while it is still being read, which is the
    // correct status for "payload too large" (it used to surface as a generic
    // 400 from the JSON parse).
    expect(captured.status).toBe(413);
    expect(captured.body).toMatchObject({ error: expect.stringContaining('File too large') });
  });
});
