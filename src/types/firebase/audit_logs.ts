import type { Timestamp } from 'firebase/firestore';

export interface AuditLog {
  id: string;
  action: string;
  resource: string;
  resourceId: string;
  userId: string;
  userEmail: string;
  details: Record<string, unknown>;
  ipAddress?: string;
  timestamp: Timestamp;
}
