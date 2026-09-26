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
import { runBusinessTransaction } from './TransactionContext';
import { assertHardDeleteForbidden } from '../types/firebase/business_document';
import { redactAuditMetadata } from './auditRedaction';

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

  /**
   * Plain (non-audited) create.
   *
   * The actor is resolved from the live session and is REQUIRED: an earlier
   * version swallowed a failed lookup and wrote `createdBy: null`, which
   * produced business documents whose author can never be established — an
   * unfalsifiable record that later reads as "nobody did this". A write whose
   * actor cannot be resolved now fails loudly instead of committing.
   */
  async create(data: Partial<T> & Record<string, unknown>): Promise<T> {
    const authCtx = await this.resolveActorForWrite('create');
    const docRef = await addDoc(this.getCollectionRef(), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: authCtx.userId,
    });
    const newDoc = await getDoc(docRef);
    return { id: docRef.id, ...newDoc.data() } as T;
  }

  async createWithId(id: string, data: Partial<T> & Record<string, unknown>): Promise<T> {
    const authCtx = await this.resolveActorForWrite('createWithId');
    const docRef = this.getDocRef(id);
    await setDoc(docRef, {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: authCtx.userId,
    });
    const newDoc = await getDoc(docRef);
    return { id, ...newDoc.data() } as T;
  }

  private async resolveActorForWrite(operation: 'create' | 'createWithId'): Promise<{ userId: string }> {
    try {
      return await AuthorizationService.resolveAuthContext();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `${operation} refused: the acting user could not be resolved, so the record would have no verifiable author (${reason})`,
        { cause: error },
      );
    }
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
      details: redactAuditMetadata(details ?? {}, this.collectionName),
    });
  }

  protected async createWithAudit(
    data: Partial<T> & Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<T> {
    const ref = doc(this.getCollectionRef());
    await runBusinessTransaction({
      operation: async (ctx) => {
        ctx.set(ref, {
          ...data,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: ctx.userId,
        });
        return ref.id;
      },
      audit: {
        action: 'create',
        resource: this.collectionName,
        resourceId: (result) => result,
        metadata: { data: redactAuditMetadata(data, this.collectionName) },
        userId,
        userEmail,
      },
    });

    const result = await this.getById(ref.id);
    return result ?? ({ id: ref.id, ...data } as T);
  }

  protected async updateWithAudit(
    id: string,
    data: Partial<T> & Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const ref = this.getDocRef(id);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const snapshot = await ctx.get(ref);
        const before = snapshot.exists()
          ? ({ id: snapshot.id, ...snapshot.data() } as T)
          : null;
        const after = { ...data, updatedBy: userId };
        ctx.update(ref, { ...after, updatedAt: serverTimestamp() });
        return { before, after };
      },
      audit: {
        action: 'update',
        resource: this.collectionName,
        resourceId: id,
        metadata: ({ before, after }) => ({
          before: redactAuditMetadata(before, this.collectionName),
          after: redactAuditMetadata(after, this.collectionName),
        }),
        userId,
        userEmail,
      },
    });
  }

  protected async deleteWithAudit(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const old = await this.getById(id);
    await this.delete(id);
    await this.audit('delete', id, userId, userEmail, { deleted: redactAuditMetadata(old, this.collectionName) });
  }
}
