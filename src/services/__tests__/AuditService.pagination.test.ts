/**
 * M6 — the audit log is queryable, not just "the newest N".
 *
 * `getRecent(max)` could only ever return the newest `max` entries, and the
 * admin screen filtered that window in the browser, so an auditor investigating
 * an old action saw zero rows no matter what they searched for. `queryPage`
 * pushes the filters and the paging into the query and returns a total count
 * for the same filter set.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const getDocsMock = vi.hoisted(() => vi.fn());
const getCountFromServerMock = vi.hoisted(() => vi.fn());

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, name: string) => ({ id: name, col: name })),
  addDoc: vi.fn(async () => ({ id: 'a1' })),
  query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => ({ col: colRef.id, constraints: cs })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ kind: 'where', field, op, value })),
  orderBy: vi.fn((field: string, dir: string) => ({ kind: 'orderBy', field, dir })),
  limit: vi.fn((n: number) => ({ kind: 'limit', n })),
  startAfter: vi.fn((cursor: unknown) => ({ kind: 'startAfter', cursor })),
  getDocs: (...a: unknown[]) => getDocsMock(...a),
  getCountFromServer: (...a: unknown[]) => getCountFromServerMock(...a),
  serverTimestamp: vi.fn(() => 'TS'),
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

const { AuditService } = await import('../AuditService');

function docSnap(id: string, data: Record<string, unknown>) {
  return { id, data: () => data };
}

function logDoc(id: string, overrides: Record<string, unknown> = {}) {
  return {
    action: 'create',
    resource: 'products',
    resourceId: 'p-1',
    userId: 'alice',
    userEmail: 'alice@example.com',
    details: {},
    timestamp: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  getCountFromServerMock.mockResolvedValue({ data: () => ({ count: 0 }) });
});

describe('AuditService.queryPage', () => {
  it('returns one page plus a total count for the same filters', async () => {
    getDocsMock.mockResolvedValueOnce({ docs: [docSnap('l1', logDoc('l1')), docSnap('l2', logDoc('l2'))] });
    getCountFromServerMock.mockResolvedValueOnce({ data: () => ({ count: 137 }) });

    const page = await AuditService.queryPage({ pageSize: 2 });

    expect(page.logs.map((l) => l.id)).toEqual(['l1', 'l2']);
    expect(page.totalCount).toBe(137);
    expect(page.hasMore).toBe(false);
  });

  it('detects a further page and hands back the cursor to continue from', async () => {
    getDocsMock.mockResolvedValueOnce({
      docs: [docSnap('l1', logDoc('l1')), docSnap('l2', logDoc('l2')), docSnap('l3', logDoc('l3'))],
    });
    getCountFromServerMock.mockResolvedValueOnce({ data: () => ({ count: 3 }) });

    const page = await AuditService.queryPage({ pageSize: 2 });

    expect(page.logs).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect(page.lastCursor).toBeDefined();
  });

  it('pushes the action, actor, resource and date filters into the query', async () => {
    getDocsMock.mockResolvedValue({ docs: [] });

    const from = new Date('2026-01-01T00:00:00Z');
    const to = new Date('2026-02-01T00:00:00Z');
    await AuditService.queryPage({
      action: 'APPROVED',
      userId: 'alice',
      resourcePrefix: 'Purchase',
      from,
      to,
    });

    const { query } = await import('firebase/firestore');
    const queryMockRef = query as unknown as { mock: { calls: unknown[][] } };
    const constraints = queryMockRef.mock.calls[0]?.slice(1) as Array<Record<string, unknown>>;
    expect(constraints).toEqual(
      expect.arrayContaining([
        { kind: 'where', field: 'action', op: '==', value: 'APPROVED' },
        { kind: 'where', field: 'userId', op: '==', value: 'alice' },
        { kind: 'where', field: 'resource', op: '>=', value: 'purchase' },
        { kind: 'where', field: 'resource', op: '<=', value: 'purchase\uf8ff' },
        { kind: 'where', field: 'timestamp', op: '>=', value: from },
        { kind: 'where', field: 'timestamp', op: '<=', value: to },
        { kind: 'orderBy', field: 'timestamp', dir: 'desc' },
      ]),
    );
  });

  it('continues from a cursor when one is supplied', async () => {
    getDocsMock.mockResolvedValue({ docs: [] });
    const cursor = { id: 'l1' };

    await AuditService.queryPage({ pageSize: 10, cursor });

    const { startAfter } = await import('firebase/firestore');
    expect(startAfter).toHaveBeenCalledWith(cursor);
  });

  it('counts with the filters but without the ordering, so the total is the whole match', async () => {
    getDocsMock.mockResolvedValue({ docs: [] });

    await AuditService.queryPage({ action: 'APPROVED', pageSize: 10 });

    const countQuery = getCountFromServerMock.mock.calls[0]?.[0] as {
      constraints: Array<Record<string, unknown>>;
    };
    expect(countQuery.constraints).toEqual([{ kind: 'where', field: 'action', op: '==', value: 'APPROVED' }]);
    const { query } = await import('firebase/firestore');
    const pageConstraints = (query as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]?.slice(1) as Array<Record<string, unknown>>;
    expect(pageConstraints).toContainEqual({ kind: 'orderBy', field: 'timestamp', dir: 'desc' });
  });

  it('keeps getRecent intact for existing callers', async () => {
    getDocsMock.mockResolvedValue({ docs: [docSnap('l1', logDoc('l1'))] });

    const logs = await AuditService.getRecent(200);

    expect(logs).toHaveLength(1);
    expect(logs[0]?.id).toBe('l1');
  });
});
