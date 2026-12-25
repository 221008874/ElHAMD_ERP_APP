import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export type DunningChannel = 'email' | 'letter' | 'call' | 'visit' | 'other';

export interface DunningNotice extends Timestamps {
  id: string;
  noticeNumber: string;
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  /** Escalation level at send time (1 = 1–30d, 2 = 31–60d, 3 = 61+d). */
  level: 1 | 2 | 3;
  daysOverdue: number;
  balance: number;
  currency: string;
  channel: DunningChannel;
  notes?: string;
  sentAt: Timestamp;
  sentBy: string;
}

export interface DunningNoticeCreate {
  invoiceId: string;
  channel: DunningChannel;
  notes?: string;
}
