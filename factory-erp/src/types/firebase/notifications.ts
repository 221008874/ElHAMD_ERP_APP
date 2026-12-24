import type { Timestamps } from './common';

export interface Notification extends Timestamps {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'success' | 'error';
  isRead: boolean;
  link?: string;
}

export interface NotificationCreate {
  userId: string;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'success' | 'error';
  link?: string;
}

export interface NotificationUpdate {
  isRead?: boolean;
}
