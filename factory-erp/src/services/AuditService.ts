import { collection, addDoc, query, where, orderBy, limit, getDocs, serverTimestamp, type Timestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { COLLECTIONS } from '../constants/collections';
import type { AuditLog } from '../types/firebase/audit_logs';

const COLLECTION = COLLECTIONS.AUDIT_LOGS;

export class AuditService {
  static async log(entry: {
    action: string;
    resource: string;
    resourceId: string;
    userId: string;
    userEmail: string;
    details: Record<string, unknown>;
    ipAddress?: string;
  }): Promise<void> {
    await addDoc(collection(db, COLLECTION), {
      ...entry,
      timestamp: serverTimestamp(),
    });
  }

  static async getByResource(resource: string, resourceId: string, max = 50): Promise<AuditLog[]> {
    const constraints = [
      where('resource', '==', resource),
      where('resourceId', '==', resourceId),
      orderBy('timestamp', 'desc'),
      limit(max),
    ];
    const q = query(collection(db, COLLECTION), ...constraints);
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        action: data.action,
        resource: data.resource,
        resourceId: data.resourceId,
        userId: data.userId,
        userEmail: data.userEmail,
        details: data.details ?? {},
        ipAddress: data.ipAddress,
        timestamp: data.timestamp as Timestamp,
      } as AuditLog;
    });
  }

  static async getByUser(userId: string, max = 50): Promise<AuditLog[]> {
    const constraints = [
      where('userId', '==', userId),
      orderBy('timestamp', 'desc'),
      limit(max),
    ];
    const q = query(collection(db, COLLECTION), ...constraints);
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        action: data.action,
        resource: data.resource,
        resourceId: data.resourceId,
        userId: data.userId,
        userEmail: data.userEmail,
        details: data.details ?? {},
        ipAddress: data.ipAddress,
        timestamp: data.timestamp as Timestamp,
      } as AuditLog;
    });
  }

  static async getRecent(max = 100): Promise<AuditLog[]> {
    const constraints = [orderBy('timestamp', 'desc'), limit(max)];
    const q = query(collection(db, COLLECTION), ...constraints);
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        action: data.action,
        resource: data.resource,
        resourceId: data.resourceId,
        userId: data.userId,
        userEmail: data.userEmail,
        details: data.details ?? {},
        ipAddress: data.ipAddress,
        timestamp: data.timestamp as Timestamp,
      } as AuditLog;
    });
  }
}

export const auditService = new AuditService();
