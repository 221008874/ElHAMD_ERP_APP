import { vi, describe, it, expect, beforeEach } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Public document verification endpoint.
 *
 * The Admin Firestore query is mocked at the module boundary; the handler's
 * transport (method, body parsing, rate limit, response shape) and the
 * verification decision run for real.
 */

const store = vi.hoisted(() => ({
  auditRows: [] as Array<{ id: string; data: Record<string, unknown> }>,
}));

vi.mock('firebase-admin/app', () => ({
  getApps: () => [{}],
  initializeApp: vi.fn(),
  cert: vi.fn((credential: unknown) => credential),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: () => ({
      where: (field: string, _op: string, value: unknown) => ({
        limit: (max: number) => ({
          get: async () => {
            const rows = store.auditRows
              .filter((row) => field.split('.').reduce<unknown>(
                (acc, key) => (acc as Record<string, unknown> | undefined)?.[key],
                row.data,
              ) === value)
              .slice(0, max);
            return { docs: rows.map((row) => ({ id: row.id, data: () => row.data })) };
          },
        }),
      }),
    }),
  }),
}));

const verifyHandler = (await import('../../../api/verify/document.js')).default;
const { __resetRateLimits } = await import('../../../api/_lib/rateLimit.js');

const HASH = 'a'.repeat(64);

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
    headers: {},
    on(event: string, cb: (arg?: unknown) => void) {
      if (event === 'data') queueMicrotask(() => cb(Buffer.from(rawBody)));
      if (event === 'end') queueMicrotask(() => cb());
      return req;
    },
    destroy: vi.fn(),
  } as unknown as IncomingMessage;
  return req;
}

async function invoke(body: unknown, method = 'POST'): Promise<Captured> {
  const { res, captured } = makeRes();
  await verifyHandler(makeReq(JSON.stringify(body ?? {}), method), res);
  return captured;
}

function auditRow(id: string, details: Record<string, unknown>, action = 'REPORT_EXPORT') {
  return { id, data: { action, resource: 'reports', userId: 'uid-1', details } };
}

beforeEach(() => {
  __resetRateLimits();
  store.auditRows = [];
});

describe('POST /api/verify/document', () => {
  it('verifies a hash that exists with the same export id', async () => {
    store.auditRows = [
      auditRow('audit-1', {
        exportId: 'EXP-20261223-QJT788',
        sha256: HASH,
        reportName: 'دفتر الأستاذ العام',
        generatedAt: '2026-12-23T20:55:28.528Z',
        companyName: 'مصنع الحمد',
        exportFormat: 'pdf',
        rowCount: 12,
      }),
    ];

    const captured = await invoke({ exportId: 'EXP-20261223-QJT788', sha256: HASH });

    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({
      verified: true,
      auditId: 'audit-1',
      exportId: 'EXP-20261223-QJT788',
      reportName: 'دفتر الأستاذ العام',
      companyName: 'مصنع الحمد',
      exportFormat: 'pdf',
      rowCount: 12,
    });
  });

  it('verifies a legacy row that has no stored export id', async () => {
    store.auditRows = [auditRow('audit-legacy', { sha256: HASH, reportName: 'تقرير قديم' })];

    const captured = await invoke({ exportId: 'EXP-20261223-QJT788', sha256: HASH });

    expect(captured.body).toMatchObject({ verified: true, exportId: null, reportName: 'تقرير قديم' });
  });

  it('refuses a hash paired with a different export id', async () => {
    store.auditRows = [auditRow('audit-1', { exportId: 'EXP-20261223-AAAAAA', sha256: HASH })];

    const captured = await invoke({ exportId: 'EXP-20261223-QJT788', sha256: HASH });

    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({ verified: false, reason: 'export_id_mismatch' });
  });

  it('reports a hash that is not in the trail as not found', async () => {
    const captured = await invoke({ sha256: HASH });
    expect(captured.body).toEqual({ verified: false, reason: 'not_found' });
  });

  it('verifies by hash alone when no export id is supplied', async () => {
    store.auditRows = [auditRow('audit-1', { exportId: 'EXP-20261223-QJT788', sha256: HASH })];
    const captured = await invoke({ sha256: HASH });
    expect(captured.body).toMatchObject({ verified: true });
  });

  it('picks the row whose export id matches among several with the same hash', async () => {
    store.auditRows = [
      auditRow('audit-old', { exportId: 'EXP-20261222-OLDOLD', sha256: HASH, reportName: 'قديم' }),
      auditRow('audit-new', { exportId: 'EXP-20261223-QJT788', sha256: HASH, reportName: 'الجديد' }),
    ];
    const captured = await invoke({ exportId: 'EXP-20261223-QJT788', sha256: HASH });
    expect(captured.body).toMatchObject({ verified: true, auditId: 'audit-new', reportName: 'الجديد' });
  });

  it('never returns the actor identity or other private audit fields', async () => {
    store.auditRows = [auditRow('audit-1', { exportId: 'EXP-20261223-QJT788', sha256: HASH, reportName: 'ت' })];
    const captured = await invoke({ exportId: 'EXP-20261223-QJT788', sha256: HASH });
    expect(captured.body).not.toHaveProperty('userId');
    expect(captured.body).not.toHaveProperty('userEmail');
  });

  it('rejects a malformed hash and a malformed export id', async () => {
    expect((await invoke({ sha256: 'deadbeef' })).status).toBe(400);
    // Case is normalised rather than rejected: a pasted upper-case digest is
    // the same hash, and the lookup is lower-case.
    expect((await invoke({ sha256: 'A'.repeat(64) })).status).toBe(200);
    expect((await invoke({ sha256: HASH, exportId: '../../etc' })).status).toBe(400);
  });

  it('rejects a non-POST method', async () => {
    expect((await invoke({ sha256: HASH }, 'GET')).status).toBe(405);
  });

  it('rate limits repeated attempts from one client', async () => {
    for (let i = 0; i < 20; i += 1) {
      expect((await invoke({ sha256: HASH })).status).toBe(200);
    }
    expect((await invoke({ sha256: HASH })).status).toBe(429);
  });
});
