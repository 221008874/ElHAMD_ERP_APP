import { where, serverTimestamp } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { runBusinessBatch } from './TransactionContext';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { AuthorizationService } from './AuthorizationService';
import { AuthorizationError } from '../types/errors';
import type { Notification, NotificationCreate } from '../types/firebase/notifications';

export const NOTIFICATION_PAGE_SIZE = 20;
export const NOTIFICATION_BELL_LIMIT = 10;
export const NOTIFICATION_BATCH_SIZE = 400;
export const NOTIFICATION_MARK_ALL_CAP = 2000;

export interface MarkAllAsReadResult {
  markedCount: number;
  failedCount: number;
  failures: string[];
  unreadScanned: number;
  capped: boolean;
}

export class NotificationService extends BaseService<Notification> {
  private static instance: NotificationService;

  private constructor() {
    super(COLLECTIONS.NOTIFICATIONS);
  }

  static getInstance(): NotificationService {
    if (!NotificationService.instance) {
      NotificationService.instance = new NotificationService();
    }
    return NotificationService.instance;
  }

  /**
   * A notification is addressed to exactly one identity: the Firebase Auth uid
   * the recipient signs in with. Any read of another identity's notifications
   * is a read of somebody else's mailbox, so it is refused unless the caller
   * is that recipient or administers notifications (users administration +
   * settings administration — the pair the fanout itself is gated on in
   * `firestore.rules`).
   */
  private static async assertCanAccessUserNotifications(userId: string): Promise<void> {
    const ctx = await AuthorizationService.resolveAuthContext();
    if (ctx.userId === userId) return;
    if (
      ctx.permissions.includes(Permissions.USERS_READ) &&
      ctx.permissions.includes(Permissions.SETTINGS_WRITE)
    ) {
      return;
    }
    throw new AuthorizationError(
      'Not allowed to read another user\'s notifications',
      'PERMISSION_DENIED',
    );
  }

  async send(data: NotificationCreate): Promise<Notification> {
    return this.create({ ...data, isRead: false });
  }

  /**
   * Bounded read of one mailbox page. Every call is capped: the bell asks for
   * NOTIFICATION_BELL_LIMIT documents, the page walks the mailbox with a
   * cursor, and no caller can ask for "everything".
   */
  async getByUser(
    userId: string,
    limitCount: number = NOTIFICATION_PAGE_SIZE,
  ): Promise<Notification[]> {
    const page = await this.getByUserPage(userId, { limitCount });
    return page.data;
  }

  async getByUserPage(
    userId: string,
    options: { limitCount?: number; cursor?: unknown } = {},
  ): Promise<PaginatedResult<Notification>> {
    await NotificationService.assertCanAccessUserNotifications(userId);
    return this.queryPaginated({
      constraints: [where('userId', '==', userId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: options.limitCount ?? NOTIFICATION_PAGE_SIZE,
      cursor: options.cursor,
    });
  }

  async getUnreadCount(userId: string): Promise<number> {
    await NotificationService.assertCanAccessUserNotifications(userId);
    return this.count([
      where('userId', '==', userId),
      where('isRead', '==', false),
    ]);
  }

  async markAsRead(id: string): Promise<void> {
    await this.update(id, { isRead: true } as Partial<Notification> & Record<string, unknown>);
  }

  /**
   * Bulk mark-as-read, batched and honest about partial failure.
   *
   * Each chunk is one atomic Firestore batch (max 500 writes), so a chunk
   * either lands whole or not at all. Chunks run in sequence and a failing
   * chunk is recorded instead of aborting the rest, because leaving 400 of 800
   * notifications unread is strictly better than leaving all 800 unread with
   * no signal that anything happened. The caller gets the real numbers and
   * must not assume unreadCount became 0.
   */
  async markAllAsRead(userId: string): Promise<MarkAllAsReadResult> {
    await NotificationService.assertCanAccessUserNotifications(userId);
    const unread = await this.query({
      constraints: [where('userId', '==', userId), where('isRead', '==', false)],
      limitCount: NOTIFICATION_MARK_ALL_CAP,
    });

    const failures: string[] = [];
    let markedCount = 0;
    for (let offset = 0; offset < unread.length; offset += NOTIFICATION_BATCH_SIZE) {
      const chunk = unread.slice(offset, offset + NOTIFICATION_BATCH_SIZE);
      try {
        await runBusinessBatch({
          operation: async (ctx) => {
            for (const n of chunk) {
              ctx.update(ctx.docRef(COLLECTIONS.NOTIFICATIONS, n.id), {
                isRead: true,
                updatedAt: serverTimestamp(),
              });
            }
            return chunk.length;
          },
        });
        markedCount += chunk.length;
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }

    return {
      markedCount,
      failedCount: unread.length - markedCount,
      failures,
      unreadScanned: unread.length,
      capped: unread.length >= NOTIFICATION_MARK_ALL_CAP,
    };
  }
}

export const notificationService = NotificationService.getInstance();
