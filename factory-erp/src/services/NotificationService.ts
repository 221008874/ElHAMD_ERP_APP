import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Notification, NotificationCreate } from '../types/firebase/notifications';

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

  async send(data: NotificationCreate): Promise<Notification> {
    return this.create({ ...data, isRead: false });
  }

  async getByUser(userId: string): Promise<Notification[]> {
    return this.query({
      constraints: [where('userId', '==', userId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
  }

  async getUnreadCount(userId: string): Promise<number> {
    return this.count([
      where('userId', '==', userId),
      where('isRead', '==', false),
    ]);
  }

  async markAsRead(id: string): Promise<void> {
    await this.update(id, { isRead: true } as Partial<Notification> & Record<string, unknown>);
  }

  async markAllAsRead(userId: string): Promise<void> {
    const unread = await this.query({
      constraints: [where('userId', '==', userId), where('isRead', '==', false)],
    });
    await Promise.all(unread.map((n) => this.update(n.id, { isRead: true } as Partial<Notification> & Record<string, unknown>)));
  }
}

export const notificationService = NotificationService.getInstance();
