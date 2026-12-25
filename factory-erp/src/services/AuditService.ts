import {
  collection,
  addDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getDocs,
  getCountFromServer,
  serverTimestamp,
  type DocumentData,
  type QueryConstraint,
  type Timestamp,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { COLLECTIONS } from '../constants/collections';
import { sanitizeAuditMetadata } from './auditRedaction';
import type { AuditLog } from '../types/firebase/audit_logs';

const COLLECTION = COLLECTIONS.AUDIT_LOGS;

export interface AuditQuery {
  /** Maximum rows to return (the query fetches one extra row to detect more). */
  pageSize?: number;
  /** Cursor returned by a previous page. */
  cursor?: unknown;
  /** Exact action key. */
  action?: string;
  /** Exact actor uid. */
  userId?: string;
  /** Case-insensitive prefix match on the resource name. */
  resourcePrefix?: string;
  /** Inclusive lower bound on `timestamp`. */
  from?: Date;
  /** Inclusive upper bound on `timestamp`. */
  to?: Date;
}

export interface AuditPage {
  logs: AuditLog[];
  hasMore: boolean;
  lastCursor?: unknown;
  /** Total rows matching the filters, independent of the page. */
  totalCount: number;
}

function toLog(id: string, data: DocumentData): AuditLog {
  return {
    id,
    action: data.action,
    resource: data.resource,
    resourceId: data.resourceId,
    userId: data.userId,
    userEmail: data.userEmail,
    details: data.details ?? {},
    ipAddress: data.ipAddress,
    timestamp: data.timestamp as Timestamp,
  } as AuditLog;
}

function filterConstraints(params: AuditQuery): QueryConstraint[] {
  const constraints: QueryConstraint[] = [];
  if (params.action) constraints.push(where('action', '==', params.action));
  if (params.userId) constraints.push(where('userId', '==', params.userId));
  if (params.resourcePrefix) {
    constraints.push(
      where('resource', '>=', params.resourcePrefix.toLowerCase()),
      where('resource', '<=', `${params.resourcePrefix.toLowerCase()}\uf8ff`),
    );
  }
  if (params.from) constraints.push(where('timestamp', '>=', params.from));
  if (params.to) constraints.push(where('timestamp', '<=', params.to));
  return constraints;
}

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
      // `addDoc` is a plain `set`: a FieldValue sentinel in the details (e.g.
      // `deleteField()` from a form clearing an optional field) would be
      // rejected and lose the audit entry. See sanitizeAuditMetadata.
      details: sanitizeAuditMetadata(entry.details),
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
    return snapshot.docs.map((d) => toLog(d.id, d.data()));
  }

  static async getByUser(userId: string, max = 50): Promise<AuditLog[]> {
    const constraints = [
      where('userId', '==', userId),
      orderBy('timestamp', 'desc'),
      limit(max),
    ];
    const q = query(collection(db, COLLECTION), ...constraints);
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => toLog(d.id, d.data()));
  }

  static async getRecent(max = 100): Promise<AuditLog[]> {
    const constraints = [orderBy('timestamp', 'desc'), limit(max)];
    const q = query(collection(db, COLLECTION), ...constraints);
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => toLog(d.id, d.data()));
  }

  /**
   * Filtered, paginated audit query.
   *
   * `getRecent` can only ever see the newest N entries, so an auditor
   * investigating an action recorded months ago got zero rows. Filtering also
   * happened in the browser over that same truncated window. Both the filters
   * and the paging are pushed into the query here, and the total is a
   * server-side count of the same filter set.
   */
  static async queryPage(params: AuditQuery = {}): Promise<AuditPage> {
    const pageSize = params.pageSize ?? 50;
    const filters = filterConstraints(params);
    const pageQuery = query(
      collection(db, COLLECTION),
      ...filters,
      orderBy('timestamp', 'desc'),
      ...(params.cursor ? [startAfter(params.cursor as never)] : []),
      limit(pageSize + 1),
    );
    const snapshot = await getDocs(pageQuery);
    const docs = snapshot.docs.slice(0, pageSize);
    const hasMore = snapshot.docs.length > pageSize;

    const countQuery = query(collection(db, COLLECTION), ...filters);
    const totalCount = typeof getCountFromServer === 'function'
      ? (await getCountFromServer(countQuery)).data().count
      : (await getDocs(countQuery)).size;

    return {
      logs: docs.map((d) => toLog(d.id, d.data())),
      hasMore,
      lastCursor: hasMore ? docs[docs.length - 1] : undefined,
      totalCount,
    };
  }
}

export const auditService = new AuditService();
