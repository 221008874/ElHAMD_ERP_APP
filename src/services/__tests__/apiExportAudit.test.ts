import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';

const authState = vi.hoisted(() => ({ verifyIdToken: vi.fn() }));

const store = vi.hoisted(() => ({
  auditWrites: [] as Array<{ path: string; data: Record<string, unknown> }>,
  nextAuditId: 0,
  failCommit: false,
  roles: new Map<string, Record<string, unknown>>(),
}));

vi.mock('firebase-admin/app', () => ({
  initializeApp: vi.fn(),
  getApps: vi.fn(() => [{}]),
  cert: vi.fn((c: unknown) => c),
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({ verifyIdToken: (...args: unknown[]) => authState.verifyIdToken(...args) }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => ({ __serverTimestamp: true }) },
  getFirestore: () => ({
    collection: (name: string) => ({
      doc: (id?: string) => {
        const key = id ?? 'auto';
        return {
          path: `${name}/${key}`,
          get: async () => {
            const data = store.roles.get(`${name}/${key}`);
            return { id: key, exists: Boolean(data), data: () => data ?? {} };
          },
        };
      },
      get: async () => ({ docs: [] }),
    }),
    batch: () => {
      const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
      return {
        set: (ref: { path: string }, data: Record<string, unknown>) => {
          writes.push({ path: ref.path, data });
        },
        commit: async () => {
          if (store.failCommit) throw new Error('batch commit failed: unavailable');
          store.auditWrites.push(...writes);
        },
      };
    },
  }),
}));

const recordHandler = (await import('../../../api/exports/record.js')).default;
const reportExportHandler = (await import('../../../api/reports/export.js')).default;
const { parseExportAuditRequest } = await import('../../../api/_lib/exportAudit.js');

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

async function invoke(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  body: unknown,
  method = 'POST',
  authorized = true,
): Promise<Captured> {
  const { res, captured } = makeRes();
  const raw = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  await handler(makeReq(raw, method, authorized), res);
  return captured;
}

const validBody = {
  reportName: 'تقرير مستويات المخزون',
  reportCode: 'stock-levels-report',
  exportFormat: 'csv',
  rowCount: 12,
  sha256: 'a'.repeat(64),
  generatedAt: '2026-09-26T10:00:00.000Z',
  companyName: 'مصنع الاختبار',
  companyTaxId: '3001234567',
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.FIREBASE_SERVICE_ACCOUNT = SERVICE_ACCOUNT;
  store.auditWrites.length = 0;
  store.failCommit = false;
  store.roles.clear();
  store.roles.set('roles/reporter', {
    name: 'Reporter',
    permissions: ['reports:read', 'reports:export'],
    isSystem: true,
  });
  store.roles.set('roles/reader', {
    name: 'Reader',
    permissions: ['reports:read'],
    isSystem: true,
  });
  authState.verifyIdToken.mockResolvedValue({ uid: 'uid-actor', roleId: 'reporter' });
  // api/_lib/auth.ts now refuses an inactive / deleted / unprovisioned account,
  // so every authenticated actor needs a `users` document.
  store.roles.set('users/uid-actor', {
    firebaseUid: 'uid-actor', email: 'actor@example.test', displayName: 'Actor',
    roleId: 'reporter', isActive: true, deletedAt: null,
  });
  store.roles.set('users/uid-reader', {
    firebaseUid: 'uid-reader', email: 'reader@example.test', displayName: 'Reader',
    roleId: 'reader', isActive: true, deletedAt: null,
  });
});

afterEach(() => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
});

describe('parseExportAuditRequest', () => {
  it('accepts a well-formed export record', () => {
    const result = parseExportAuditRequest({ ...validBody });
    expect(result).toEqual({
      ok: true,
      value: {
        reportName: validBody.reportName,
        reportCode: 'stock-levels-report',
        exportFormat: 'csv',
        rowCount: 12,
        sha256: validBody.sha256,
        generatedAt: validBody.generatedAt,
        exportId: null,
        companyName: validBody.companyName,
        companyTaxId: validBody.companyTaxId,
      },
    });
  });

  it('records the printed export id when the client sends one', () => {
    const result = parseExportAuditRequest({ ...validBody, exportId: 'EXP-20261223-QJT788' });
    expect(result).toMatchObject({ ok: true, value: { exportId: 'EXP-20261223-QJT788' } });
  });

  it('rejects an export id that is not a machine token', () => {
    for (const exportId of ['EXP 2026', '../../etc', 'EXP/2026', 'x'.repeat(65), '']) {
      expect(parseExportAuditRequest({ ...validBody, exportId })).toMatchObject({ ok: false });
    }
  });

  it('rejects a payload without a real SHA-256, because the printed claim depends on it', () => {
    expect(parseExportAuditRequest({ ...validBody, sha256: '' })).toMatchObject({ ok: false });
    expect(parseExportAuditRequest({ ...validBody, sha256: 'deadbeef' })).toMatchObject({ ok: false });
    expect(parseExportAuditRequest({ ...validBody, sha256: 'A'.repeat(64) })).toMatchObject({ ok: false });
  });

  it('rejects an unknown format, a negative row count and an unparsable timestamp', () => {
    // `xlsx` is a REAL format since the document-export redesign and must be
    // accepted; the unknown-format case is a format the app never produces.
    expect(parseExportAuditRequest({ ...validBody, exportFormat: 'docx' })).toMatchObject({ ok: false });
    expect(parseExportAuditRequest({ ...validBody, exportFormat: 'xlsx.exe' })).toMatchObject({ ok: false });
    expect(parseExportAuditRequest({ ...validBody, rowCount: -1 })).toMatchObject({ ok: false });
    expect(parseExportAuditRequest({ ...validBody, rowCount: 1.5 })).toMatchObject({ ok: false });
    expect(parseExportAuditRequest({ ...validBody, generatedAt: 'yesterday' })).toMatchObject({ ok: false });
  });

  it('accepts every format the document-export pipeline can produce', () => {
    for (const exportFormat of ['csv', 'xlsx', 'pdf', 'print'] as const) {
      expect(parseExportAuditRequest({ ...validBody, exportFormat })).toMatchObject({ ok: true });
    }
  });

  it('rejects a report code or tax id that is not a plain identifier', () => {
    expect(parseExportAuditRequest({ ...validBody, reportCode: '../../etc/passwd' })).toMatchObject({ ok: false });
    expect(parseExportAuditRequest({ ...validBody, companyTaxId: 'a b' })).toMatchObject({ ok: false });
  });

  /*
    The client half of this contract lives in DocPrintDialog: a print that has
    no machine code must send `reportCode: null`, never its Arabic title. These
    two tests pin both ends -- a fabricated title is refused, and a genuinely
    absent code is accepted and still produces an attributable audit row.
  */
  it('refuses a fabricated Arabic title used as a machine report code', () => {
    // The exact regression: DocPrintDialog defaulted `reportCode` to the
    // document title, so every sales-order / delivery / tax-invoice print was
    // rejected here with 400 and the print lost its QR + hash.
    expect(parseExportAuditRequest({ ...validBody, reportCode: 'أمر بيع' })).toEqual({
      ok: false,
      error: 'Invalid report code',
    });
    expect(parseExportAuditRequest({ ...validBody, reportCode: 'sales order' })).toMatchObject({ ok: false });
  });

  it('accepts an absent report code -- a document need not carry a machine code', () => {
    for (const reportCode of [null, undefined]) {
      const result = parseExportAuditRequest({ ...validBody, reportCode });
      expect(result).toMatchObject({ ok: true, value: { reportCode: null } });
    }
  });
});

describe('POST /api/exports/record', () => {
  it('writes the export audit entry with the verified uid', async () => {
    const captured = await invoke(recordHandler, validBody);

    expect(captured.status).toBe(201);
    expect(captured.body).toMatchObject({ logged: true });
    expect(store.auditWrites).toHaveLength(1);
    expect(store.auditWrites[0]?.data).toMatchObject({
      action: 'export',
      resource: 'documents',
      resourceId: 'stock-levels-report',
      userId: 'uid-actor',
      details: { reportName: validBody.reportName, exportFormat: 'csv', rowCount: 12, sha256: validBody.sha256 },
    });
  });

  it('stores the export id in the audit details so a scanned QR can be looked up', async () => {
    const captured = await invoke(recordHandler, { ...validBody, exportId: 'EXP-20261223-QJT788' });

    expect(captured.status).toBe(201);
    expect(store.auditWrites[0]?.data).toMatchObject({
      details: { exportId: 'EXP-20261223-QJT788', sha256: validBody.sha256 },
    });
  });

  it('rejects an unauthenticated caller without writing an audit entry', async () => {
    const captured = await invoke(recordHandler, validBody, 'POST', false);

    expect(captured.status).toBe(401);
    expect(store.auditWrites).toHaveLength(0);
  });

  it('rejects a non-POST method', async () => {
    expect((await invoke(recordHandler, validBody, 'GET')).status).toBe(405);
  });

  it('rejects a malformed body', async () => {
    expect((await invoke(recordHandler, '{not json')).status).toBe(400);
  });

  it('reports a failed audit write instead of pretending the export is logged', async () => {
    store.failCommit = true;

    const captured = await invoke(recordHandler, validBody);

    expect(captured.status).toBe(500);
    expect(captured.body).toMatchObject({ error: 'Failed to record the export audit entry' });
    expect(store.auditWrites).toHaveLength(0);
  });

  it('records a print that carried no machine code, keyed off the report name', async () => {
    const captured = await invoke(recordHandler, { ...validBody, reportCode: null, exportFormat: 'print' });

    expect(captured.status).toBe(201);
    expect(store.auditWrites).toHaveLength(1);
    // `resourceId: reportCode ?? reportName` -- the row stays attributable and
    // cross-referenceable even with no code.
    expect(store.auditWrites[0]?.data).toMatchObject({
      action: 'export',
      resourceId: validBody.reportName,
      details: { reportName: validBody.reportName, exportFormat: 'print' },
    });
  });

  it('refuses a fabricated Arabic report code rather than logging an unusable key', async () => {
    const captured = await invoke(recordHandler, { ...validBody, reportCode: 'أمر بيع' });

    expect(captured.status).toBe(400);
    expect(captured.body).toMatchObject({ error: 'Invalid report code' });
    expect(store.auditWrites).toHaveLength(0);
  });
});

describe('POST /api/reports/export', () => {
  it('logs a REPORT_EXPORT for a caller holding reports:read and reports:export', async () => {
    const captured = await invoke(reportExportHandler, validBody);

    expect(captured.status).toBe(201);
    expect(store.auditWrites[0]?.data).toMatchObject({
      action: 'REPORT_EXPORT',
      resource: 'reports',
      userId: 'uid-actor',
    });
  });

  it('refuses a role without reports:export, so the permission is enforced off the client', async () => {
    authState.verifyIdToken.mockResolvedValue({ uid: 'uid-reader', roleId: 'reader' });

    const denied = await invoke(reportExportHandler, validBody);

    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({
      error: 'Forbidden: report export requires reports:read and reports:export',
    });
    expect(store.auditWrites).toHaveLength(0);
  });

  it('refuses an unauthenticated caller', async () => {
    const captured = await invoke(reportExportHandler, validBody, 'POST', false);

    expect(captured.status).toBe(401);
    expect(store.auditWrites).toHaveLength(0);
  });
});
