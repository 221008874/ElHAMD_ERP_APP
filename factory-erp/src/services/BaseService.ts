import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  query,
  orderBy,
  limit,
  startAfter,
  getCountFromServer,
  type Firestore,
  type QueryConstraint,
  type OrderByDirection,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { AuditService } from './AuditService';
import { AuthorizationService } from './AuthorizationService';
import { assertHardDeleteForbidden } from '../types/firebase/business_document';

export interface QueryOptions {
  constraints?: QueryConstraint[];
  orderByField?: string;
  orderDirection?: OrderByDirection;
  limitCount?: number;
  cursor?: unknown;
}

export interface PaginatedResult<T> {
  data: T[];
  hasMore: boolean;
  lastCursor?: unknown;
}

export class BaseService<T extends { id: string }> {
  protected collectionName: string;
  protected db: Firestore;

  constructor(collectionName: string) {
    this.collectionName = collectionName;
    this.db = db;
  }

  protected getCollectionRef() {
    return collection(this.db, this.collectionName);
  }

  protected getDocRef(id: string) {
    return doc(this.db, this.collectionName, id);
  }

  async getById(id: string): Promise<T | null> {
    const docSnap = await getDoc(this.getDocRef(id));
    if (!docSnap.exists()) return null;
    return { id: docSnap.id, ...docSnap.data() } as T;
  }

  async getAll(): Promise<T[]> {
    const snapshot = await getDocs(this.getCollectionRef());
    return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
  }

  async query(options: QueryOptions): Promise<T[]> {
    const constraints: QueryConstraint[] = [...(options.constraints ?? [])];
    if (options.orderByField) {
      constraints.push(orderBy(options.orderByField, options.orderDirection ?? 'asc'));
    }
    if (options.limitCount) {
      constraints.push(limit(options.limitCount));
    }
    const q = query(this.getCollectionRef(), ...constraints);
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
  }

  async queryPaginated(options: QueryOptions): Promise<PaginatedResult<T>> {
    const constraints: QueryConstraint[] = [...(options.constraints ?? [])];
    if (options.orderByField) {
      constraints.push(orderBy(options.orderByField, options.orderDirection ?? 'asc'));
    }
    if (options.cursor) {
      constraints.push(startAfter(options.cursor));
    }
    const take = (options.limitCount ?? 20) + 1;
    constraints.push(limit(take));
    const q = query(this.getCollectionRef(), ...constraints);
    const snapshot = await getDocs(q);
    const docs = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
    const hasMore = docs.length > (options.limitCount ?? 20);
    if (hasMore) docs.pop();
    return {
      data: docs,
      hasMore,
      lastCursor: hasMore ? snapshot.docs[take - 2] : undefined,
    };
  }

  async create(data: Partial<T> & Record<string, unknown>): Promise<T> {
    const authCtx = await AuthorizationService.resolveAuthContext().catch(() => null);
    const docRef = await addDoc(this.getCollectionRef(), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: authCtx?.userId ?? null,
    });
    const newDoc = await getDoc(docRef);
    return { id: docRef.id, ...newDoc.data() } as T;
  }

  async createWithId(id: string, data: Partial<T> & Record<string, unknown>): Promise<T> {
    const authCtx = await AuthorizationService.resolveAuthContext().catch(() => null);
    const docRef = this.getDocRef(id);
    await setDoc(docRef, {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: authCtx?.userId ?? null,
    });
    const newDoc = await getDoc(docRef);
    return { id, ...newDoc.data() } as T;
  }

  async update(id: string, data: Partial<T> & Record<string, unknown>): Promise<void> {
    await updateDoc(this.getDocRef(id), {
      ...data,
      updatedAt: serverTimestamp(),
    });
  }

  /**
   * PHYSICAL DELETE — forbidden for transactional business documents.
   *
   * Business records (PR/PO/GR, SO/deliveries, invoices, payments, journal
   * entries, transfers, stocktakes, production orders, inspections, NCRs,
   * CAPAs, … — see `TRANSACTIONAL_COLLECTIONS`) must NEVER be physically
   * deleted; their lifecycle ends in cancel / reverse / close so history is
   * preserved. Use `softDeleteWithAudit` (master data) or the domain
   * cancel/reverse flow (transactional docs) instead. For a runtime check,
   * call `assertHardDeleteForbidden(collectionName)` before deleting.
   */
  async delete(id: string): Promise<void> {
    assertHardDeleteForbidden(this.collectionName);
    await deleteDoc(this.getDocRef(id));
  }

  async softDelete(id: string): Promise<void> {
    await updateDoc(this.getDocRef(id), {
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    } as Record<string, unknown>);
  }

  async count(constraints?: QueryConstraint[]): Promise<number> {
    const q = query(this.getCollectionRef(), ...(constraints ?? []));

    // Server-side aggregation: counts without downloading documents. The dashboard
    // fires ~8 of these per load; the previous implementation fetched every
    // matching document just to read snapshot.size.
    //
    // Feature-detected: test mocks build firebase/firestore by hand and omit
    // getCountFromServer, so fall back to the historical snapshot-size behavior
    // there (identical semantics, different cost profile).
    if (typeof getCountFromServer === 'function') {
      const snapshot = await getCountFromServer(q);
      return snapshot.data().count;
    }

    const snapshot = await getDocs(q);
    return snapshot.size;
  }

  protected async audit(
    action: string,
    resourceId: string,
    userId: string,
    userEmail: string,
    details?: Record<string, unknown>,
  ): Promise<void> {
    await AuditService.log({
      action,
      resource: this.collectionName,
      resourceId,
      userId,
      userEmail,
      details: details ?? {},
    });
  }

  protected async createWithAudit(
    data: Partial<T> & Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<T> {
    const result = await this.create(data);
    await this.audit('create', result.id, userId, userEmail, { data });
    return result;
  }

  protected async updateWithAudit(
    id: string,
    data: Partial<T> & Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const old = await this.getById(id);
    // S1b — stamp the editor so the audit trail answers "who" directly.
    // Low-level `update()` (notifications mark-read, put-away progress) is
    // intentionally untouched: those paths are bound by `hasOnly` rules
    // allowlists that would reject an extra key.
    const payload = { ...data, updatedBy: userId };
    await this.update(id, payload);
    await this.audit('update', id, userId, userEmail, { before: old, after: payload });
  }

  protected async deleteWithAudit(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const old = await this.getById(id);
    await this.delete(id);
    await this.audit('delete', id, userId, userEmail, { deleted: old });
  }
}
