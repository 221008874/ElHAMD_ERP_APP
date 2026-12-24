/**
 * H3 / M8 — the mailbox is read in bounded pages and marked read in atomic
 * batches that report partial failure instead of pretending success.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const resolveAuthContext = vi.hoisted(() => vi.fn());
const queryMock = vi.hoisted(() => vi.fn());
const queryPaginatedMock = vi.hoisted(() => vi.fn());
const countMock = vi.hoisted(() => vi.fn());
const runBusinessBatch = vi.hoisted(() => vi.fn());
const createRef = vi.hoisted(() => vi.fn());
const updateRef = vi.hoisted(() => vi.fn());

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { resolveAuthContext: (...a: unknown[]) => resolveAuthContext(...a) },
}));

vi.mock('../TransactionContext', () => ({
  runBusinessBatch: (...a: unknown[]) => runBusinessBatch(...a),
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    protected collectionName: string;
    constructor(collectionName: string) { this.collectionName = collectionName; }
    query = (...a: unknown[]) => queryMock(...a);
    queryPaginated = (...a: unknown[]) => queryPaginatedMock(...a);
    count = (...a: unknown[]) => countMock(...a);
    update = vi.fn();
  },
}));

const { notificationService, NOTIFICATION_BELL_LIMIT, NOTIFICATION_PAGE_SIZE, NOTIFICATION_BATCH_SIZE, NOTIFICATION_MARK_ALL_CAP } =
  await import('../NotificationService');

function actor(uid: string) {
  return { userId: uid, userEmail: `${uid}@example.com`, roleId: 'role', permissions: ['sales:read'] };
}

function fakeCtx() {
  const updates: { id: string; data: unknown }[] = [];
  return {
    updates,
    ctx: {
      userId: 'alice',
      userEmail: 'alice@example.com',
      docRef: (...a: unknown[]) => createRef(...a),
      update: (ref: { id: string }, data: unknown) => { updates.push({ id: ref.id, data }); void updateRef; },
      set: vi.fn(),
      delete: vi.fn(),
      addAuditEntry: vi.fn(),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveAuthContext.mockResolvedValue(actor('alice'));
  queryMock.mockResolvedValue([]);
  queryPaginatedMock.mockResolvedValue({ data: [], hasMore: false, lastCursor: undefined });
  countMock.mockResolvedValue(0);
  runBusinessBatch.mockImplementation(async ({ operation }: { operation: (ctx: unknown) => void }) => {
    operation(fakeCtx().ctx);
    return undefined;
  });
  createRef.mockImplementation((_col: string, id: string) => ({ id }));
});

describe('H3 — bounded mailbox reads', () => {
  it('getByUser always passes a limitCount, so no caller can download the mailbox', async () => {
    await notificationService.getByUser('alice');
    const opts = queryPaginatedMock.mock.calls[0]![0] as { limitCount: number; orderByField: string; orderDirection: string };
    expect(opts.limitCount).toBe(NOTIFICATION_PAGE_SIZE);
    expect(opts.orderByField).toBe('createdAt');
    expect(opts.orderDirection).toBe('desc');
  });

  it('the bell path asks for the bell limit, not the whole mailbox', async () => {
    await notificationService.getByUser('alice', NOTIFICATION_BELL_LIMIT);
    const opts = queryPaginatedMock.mock.calls[0]![0] as { limitCount: number };
    expect(opts.limitCount).toBe(NOTIFICATION_BELL_LIMIT);
    expect(NOTIFICATION_BELL_LIMIT).toBeLessThan(NOTIFICATION_PAGE_SIZE);
  });

  it('getByUserPage forwards the cursor for real pagination', async () => {
    queryPaginatedMock.mockResolvedValue({ data: [{ id: 'n1' }], hasMore: true, lastCursor: { id: 'c1' } });
    const page = await notificationService.getByUserPage('alice', { limitCount: 5, cursor: { id: 'cur' } });
    const opts = queryPaginatedMock.mock.calls[0]![0] as { limitCount: number; cursor: unknown };
    expect(opts.limitCount).toBe(5);
    expect(opts.cursor).toEqual({ id: 'cur' });
    expect(page.hasMore).toBe(true);
    expect(page.lastCursor).toEqual({ id: 'c1' });
  });

  it('getByUser unwraps the page envelope', async () => {
    queryPaginatedMock.mockResolvedValue({ data: [{ id: 'n1' }, { id: 'n2' }], hasMore: false });
    await expect(notificationService.getByUser('alice')).resolves.toEqual([{ id: 'n1' }, { id: 'n2' }]);
  });

  it('the unread count is an aggregate count query, not a document download', async () => {
    countMock.mockResolvedValue(800);
    await expect(notificationService.getUnreadCount('alice')).resolves.toBe(800);
    expect(countMock).toHaveBeenCalledTimes(1);
    expect(queryMock).not.toHaveBeenCalled();
    expect(queryPaginatedMock).not.toHaveBeenCalled();
  });
});

describe('M8 — batched mark-all-as-read', () => {
  it('writes every unread notification through one atomic batch when under the chunk size', async () => {
    const unread = Array.from({ length: 3 }, (_, i) => ({ id: `n${i}` }));
    queryMock.mockResolvedValue(unread);

    const result = await notificationService.markAllAsRead('alice');

    expect(result.markedCount).toBe(3);
    expect(result.failedCount).toBe(0);
    expect(result.unreadScanned).toBe(3);
    expect(result.capped).toBe(false);
    expect(runBusinessBatch).toHaveBeenCalledTimes(1);
  });

  it('bounds the unread scan and reports when the cap was hit', async () => {
    queryMock.mockResolvedValue(Array.from({ length: NOTIFICATION_MARK_ALL_CAP }, (_, i) => ({ id: `n${i}` })));

    const result = await notificationService.markAllAsRead('alice');

    const opts = queryMock.mock.calls[0]![0] as { limitCount: number };
    expect(opts.limitCount).toBe(NOTIFICATION_MARK_ALL_CAP);
    expect(result.capped).toBe(true);
    expect(result.markedCount).toBe(NOTIFICATION_MARK_ALL_CAP);
  });

  it('splits a large mailbox into bounded batches instead of unbatched writes', async () => {
    const total = NOTIFICATION_BATCH_SIZE * 2 + 5;
    queryMock.mockResolvedValue(Array.from({ length: total }, (_, i) => ({ id: `n${i}` })));

    const result = await notificationService.markAllAsRead('alice');

    expect(runBusinessBatch).toHaveBeenCalledTimes(3);
    expect(result.markedCount).toBe(total);
    expect(result.failedCount).toBe(0);
  });

  it('reports a partial failure honestly instead of claiming everything was marked', async () => {
    const total = NOTIFICATION_BATCH_SIZE + 10;
    queryMock.mockResolvedValue(Array.from({ length: total }, (_, i) => ({ id: `n${i}` })));
    runBusinessBatch
      .mockImplementationOnce(async ({ operation }: { operation: (ctx: unknown) => void }) => {
        operation(fakeCtx().ctx);
        return undefined;
      })
      .mockImplementationOnce(async () => {
        throw new Error('PERMISSION_DENIED: write failed');
      });

    const result = await notificationService.markAllAsRead('alice');

    expect(result.markedCount).toBe(NOTIFICATION_BATCH_SIZE);
    expect(result.failedCount).toBe(10);
    expect(result.failures).toEqual(['PERMISSION_DENIED: write failed']);
    expect(result.unreadScanned).toBe(total);
  });

  it('never issues a per-document write: the whole chunk lands in one batch', async () => {
    const spyCtx = fakeCtx();
    runBusinessBatch.mockImplementation(async ({ operation }: { operation: (ctx: unknown) => void }) => {
      operation(spyCtx.ctx);
      return undefined;
    });
    const perDoc = vi.spyOn(notificationService, 'update');
    queryMock.mockResolvedValue([{ id: 'n0' }, { id: 'n1' }]);

    await notificationService.markAllAsRead('alice');

    expect(perDoc).not.toHaveBeenCalled();
    expect(runBusinessBatch).toHaveBeenCalledTimes(1);
    expect(spyCtx.updates.map((u) => u.id)).toEqual(['n0', 'n1']);
    expect(spyCtx.updates[0]!.data).toMatchObject({ isRead: true });
  });
});
