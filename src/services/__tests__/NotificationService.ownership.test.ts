/**
 * M3 — notification reads are mailbox-scoped.
 *
 * `getByUser` / `getUnreadCount` / `markAllAsRead` took an arbitrary userId and
 * returned whatever was stored under it, so any signed-in caller could read
 * another employee's unread count or notification list. They now resolve the
 * actor and refuse anything but their own mailbox, unless the caller
 * administers notifications (users:read AND settings:write — the same pair
 * `firestore.rules` grants).
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const resolveAuthContext = vi.hoisted(() => vi.fn());
const queryMock = vi.hoisted(() => vi.fn());
const queryPaginatedMock = vi.hoisted(() => vi.fn());
const countMock = vi.hoisted(() => vi.fn());
const updateMock = vi.hoisted(() => vi.fn());

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { resolveAuthContext: (...a: unknown[]) => resolveAuthContext(...a) },
}));

vi.mock('../TransactionContext', () => ({
  runBusinessBatch: vi.fn(async () => undefined),
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    protected collectionName: string;
    constructor(collectionName: string) { this.collectionName = collectionName; }
    query = (...a: unknown[]) => queryMock(...a);
    queryPaginated = (...a: unknown[]) => queryPaginatedMock(...a);
    count = (...a: unknown[]) => countMock(...a);
    update = (...a: unknown[]) => updateMock(...a);
  },
}));

const { notificationService } = await import('../NotificationService');

function actor(uid: string, permissions: string[]) {
  return { userId: uid, userEmail: `${uid}@example.com`, roleId: 'role', permissions };
}

beforeEach(() => {
  vi.clearAllMocks();
  queryMock.mockResolvedValue([]);
  queryPaginatedMock.mockResolvedValue({ data: [], hasMore: false, lastCursor: undefined });
  countMock.mockResolvedValue(0);
});

describe('NotificationService ownership', () => {
  it('lets a user read their own notifications', async () => {
    resolveAuthContext.mockResolvedValue(actor('alice', ['sales:read']));

    await expect(notificationService.getByUser('alice')).resolves.toEqual([]);
    expect(queryPaginatedMock).toHaveBeenCalled();
  });

  it('refuses to read another user\'s notifications', async () => {
    resolveAuthContext.mockResolvedValue(actor('alice', ['sales:read']));

    await expect(notificationService.getByUser('bob')).rejects.toThrow(/another user/);
    expect(queryPaginatedMock).not.toHaveBeenCalled();
  });

  it('refuses to count another user\'s unread notifications', async () => {
    resolveAuthContext.mockResolvedValue(actor('alice', ['sales:read']));

    await expect(notificationService.getUnreadCount('bob')).rejects.toThrow(/another user/);
    expect(countMock).not.toHaveBeenCalled();
  });

  it('refuses to bulk-mark another user\'s notifications as read', async () => {
    resolveAuthContext.mockResolvedValue(actor('alice', ['sales:read']));

    await expect(notificationService.markAllAsRead('bob')).rejects.toThrow(/another user/);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('refuses even a settings:write holder who does not administer users', async () => {
    resolveAuthContext.mockResolvedValue(actor('alice', ['settings:write', 'settings:read']));

    await expect(notificationService.getByUser('bob')).rejects.toThrow(/another user/);
  });

  it('allows a notification administrator to read another mailbox', async () => {
    resolveAuthContext.mockResolvedValue(actor('admin', ['users:read', 'settings:write']));

    await expect(notificationService.getByUser('bob')).resolves.toEqual([]);
    expect(queryPaginatedMock).toHaveBeenCalled();
  });

  it('propagates an unauthenticated caller instead of reading anything', async () => {
    resolveAuthContext.mockRejectedValue(new Error('User is not authenticated'));

    await expect(notificationService.getByUser('alice')).rejects.toThrow(/not authenticated/);
    expect(queryPaginatedMock).not.toHaveBeenCalled();
  });
});
