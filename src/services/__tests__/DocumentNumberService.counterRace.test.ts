/**
 * Concurrent counter allocation.
 *
 * The deployed `document_counters` rule (firestore.rules) admits a create only
 * when `value == 1` and an update only when
 * `request.resource.data.value == resource.data.value + 1`. `resource` is the
 * document as it stands when the write is EVALUATED, not as it stood when the
 * transaction read it.
 *
 * A caller that fans out — `ProductionService.completeOrder` does
 * `Promise.all(entries.map(() => documentNumberService.next('JE')))` — therefore
 * has every increment read the same pre-increment value. The first commit wins;
 * each later commit is checked against the already-incremented value and is
 * rejected with PERMISSION_DENIED, not with a retryable contention error, so the
 * contention retries in `next()` cannot rescue it. Live symptom: production order
 * completion failed with `Missing or insufficient permissions` on
 * `document_counters/JE` while the identical call on the procurement path
 * succeeded.
 *
 * The mock below stages writes and evaluates the counter rule at commit time,
 * which is the real Firestore behaviour the bug depends on.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  commits: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'owner',
  permissions: [] as string[],
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => {
    if (!mockStore.data[name]) mockStore.data[name] = {};
    return { id: name, col: name, collectionName: name };
  },
  doc: vi.fn((first: unknown, second?: string, third?: string) => {
    if (second === undefined) {
      const ref = first as { collectionName?: string; id: string };
      return { col: ref.collectionName ?? ref.id, id: `doc-${mockStore.commits}` };
    }
    if (third === undefined) return { col: second, id: `doc-${mockStore.commits}` };
    return { col: second, id: third };
  }),
  serverTimestamp: vi.fn(() => mockTimestamp),
  Timestamp: {
    now: vi.fn(() => mockTimestamp),
    fromDate: vi.fn((date: Date) => date),
  },
  runTransaction: vi.fn(async (_db: unknown, callback: (txn: unknown) => Promise<unknown>) => {
    const staged = new Map<string, Record<string, unknown> | undefined>();
    const txn = {
      get: async (ref: { col: string; id: string }) => {
        const base = mockStore.data[ref.col]?.[ref.id];
        return base
          ? { id: ref.id, exists: () => true, data: () => ({ ...base }) }
          : { id: ref.id, exists: () => false, data: () => undefined };
      },
      set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
        staged.set(`${ref.col}/${ref.id}`, { ...data });
      },
      update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
        const key = `${ref.col}/${ref.id}`;
        const base = mockStore.data[ref.col]?.[ref.id] ?? {};
        staged.set(key, { ...base, ...data });
      },
      delete: (ref: { col: string; id: string }) => {
        staged.set(`${ref.col}/${ref.id}`, undefined);
      },
    };

    const result = await callback(txn);

    mockStore.commits++;
    for (const [key, data] of staged) {
      const sep = key.lastIndexOf('/');
      const col = key.slice(0, sep);
      const id = key.slice(sep + 1);
      const existing = mockStore.data[col]?.[id];
      if (col === COLLECTIONS.DOCUMENT_COUNTERS) {
        if (existing && data) {
          if (Number(data.value) !== Number(existing.value) + 1) {
            throw new Error('Missing or insufficient permissions.');
          }
        } else if (data && Number(data.value) !== 1) {
          throw new Error('Missing or insufficient permissions.');
        }
      }
      if (!mockStore.data[col]) mockStore.data[col] = {};
      if (data === undefined) delete mockStore.data[col]![id];
      else mockStore.data[col]![id] = { ...data };
    }
    return result;
  }),
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    commit: vi.fn(async () => {}),
  })),
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { DocumentNumberService } = await import('../DocumentNumberService');

function counter(key: string): number {
  return Number(mockStore.data[COLLECTIONS.DOCUMENT_COUNTERS]?.[key]?.value ?? 0);
}

describe('DocumentNumberService concurrent allocation', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.commits = 0;
    vi.clearAllMocks();
  });

  it('gives a fan-out of increments on one counter distinct sequential numbers', async () => {
    const service = new DocumentNumberService();
    const numbers = await Promise.all([
      service.next('JE'),
      service.next('JE'),
      service.next('JE'),
    ]);

    expect(numbers).toEqual(['JE-000001', 'JE-000002', 'JE-000003']);
    expect(counter('JE')).toBe(3);
  });

  it('does not lose an increment to the commit-time counter rule (no PERMISSION_DENIED)', async () => {
    const service = new DocumentNumberService();
    await expect(
      Promise.all(Array.from({ length: 6 }, () => service.next('JE'))),
    ).resolves.toHaveLength(6);
    expect(counter('JE')).toBe(6);
  });

  it('issues every fanned-out number exactly once (no duplicates, no gaps)', async () => {
    const service = new DocumentNumberService();
    const numbers = await Promise.all(
      Array.from({ length: 8 }, () => service.next('JE')),
    );
    expect(new Set(numbers).size).toBe(8);
    expect(numbers.map((n) => Number(n.slice(3)))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('serializes each counter independently', async () => {
    const service = new DocumentNumberService();
    const [je, gr, je2, gr2] = await Promise.all([
      service.next('JE'),
      service.next('GR'),
      service.next('JE'),
      service.next('GR'),
    ]);
    expect(counter('JE')).toBe(2);
    expect(counter('GR')).toBe(2);
    expect(new Set([je, je2]).size).toBe(2);
    expect(new Set([gr, gr2]).size).toBe(2);
  });

  it('keeps working after a failed allocation (chain is not poisoned)', async () => {
    const service = new DocumentNumberService();
    await service.next('JE');
    // Force a hard, non-contention failure: a non-numeric stored counter makes
    // the commit-time `value == existing + 1` check unsatisfiable.
    mockStore.data[COLLECTIONS.DOCUMENT_COUNTERS] = {
      JE: { value: 'garbage' } as unknown as Record<string, unknown>,
    };
    await expect(service.next('JE')).rejects.toThrow(/permissions/);
    // A later caller must still be able to allocate on the same key.
    mockStore.data[COLLECTIONS.DOCUMENT_COUNTERS]!.JE = { value: 7 } as unknown as Record<string, unknown>;
    await expect(service.next('JE')).resolves.toBe('JE-000008');
  });

  it('still increments sequentially for plain sequential callers', async () => {
    const service = new DocumentNumberService();
    expect(await service.next('PR')).toBe('PR-000001');
    expect(await service.next('PR')).toBe('PR-000002');
    expect(await service.next('PR')).toBe('PR-000003');
  });
});
