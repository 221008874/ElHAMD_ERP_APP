import {
  runTransaction,
  writeBatch,
  doc,
  collection,
  serverTimestamp,
  type Transaction,
  type WriteBatch,
  type DocumentReference,
  type DocumentSnapshot,
  type CollectionReference,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { AuthorizationService } from './AuthorizationService';
import { redactAuditMetadata, sanitizeAuditMetadata } from './auditRedaction';
import { COLLECTIONS } from '../constants/collections';
import { AccountingPostingError, AuthorizationError, TransactionError } from '../types/errors';

// ── Public Interfaces ─────────────────────────────────────────

export interface AuditPayload<T = unknown> {
  action: string;
  resource: string;
  resourceId?: string | ((result: T) => string);
  metadata?: Record<string, unknown> | ((result: T) => Record<string, unknown>);
  userId?: string;
  userEmail?: string;
}

export interface BusinessTransactionOptions<T> {
  operation: (ctx: TransactionContext) => Promise<T>;
  audit?: AuditPayload<T> | AuditPayload<T>[];
}

export interface BusinessBatchOptions<T> {
  operation: (ctx: BatchContext) => Promise<T>;
  audit?: AuditPayload<T> | AuditPayload<T>[];
}

/**
 * A TypedFirestore transaction read/write surface.
 *
 * Reads are intentionally limited to single documents via `get()`.
 *
 * There is NO `query()` method on the transaction context, and this is a
 * deliberate, verified constraint of the client SDK, not an omission:
 *
 * Confirmed against the installed `@firebase/firestore` 4.16.0 (backed by
 * `firebase` 12.15.0) implementation — `Transaction.get()` calls
 * `__PRIVATE_validateReference(t, firestore)` which strictly requires a
 * `DocumentReference`, then performs `_transaction.lookup([key])`. It has no
 * query overload, so passing a `Query` throws at runtime; transactional query
 * reads are not supported on the client SDK.
 *
 * The two naive workarounds are also rejected by design:
 *   - Reading a query outside the transaction (e.g. a plain `getDocs`) does
 *     NOT honor the transaction's snapshot isolation, silently breaking the
 *     read-your-writes / consistent-snapshot guarantee.
 *   - Casting a `Query` to a `DocumentReference` to sneak it into
 *     `transaction.get()` is an unsafe cast and crashed in the original
 *     implementation.
 *
 * `query()` had zero in-tree callers, so it was removed rather than faked.
 * Use document-level `get()` reads inside a transaction, or plain
 * non-transactional queries (`BaseService.query({...})`) for collection reads.
 * A historical `query()` that threw/returned garbage would have been worse
 * than an explicit absence: the interface invites you to write
 * transaction-scoped code that only compiles and works at the single-document
 * level, matching the SDK's actual capability.
 */
export interface TransactionContext {
  userId: string;
  userEmail: string;

  get<T>(ref: DocumentReference<T>): Promise<DocumentSnapshot<T>>;
  set<T>(ref: DocumentReference<T>, data: T): void;
  update(ref: DocumentReference, data: Partial<unknown>): void;
  delete(ref: DocumentReference): void;

  docRef(path: string, ...segments: string[]): DocumentReference;
  collectionRef(path: string, ...segments: string[]): CollectionReference;

  addAuditEntry(action: string, resource: string, resourceId: string, metadata?: Record<string, unknown>): void;
}

export interface BatchContext {
  userId: string;
  userEmail: string;

  set<T>(ref: DocumentReference<T>, data: T): void;
  update(ref: DocumentReference, data: Partial<unknown>): void;
  delete(ref: DocumentReference): void;

  docRef(path: string, ...segments: string[]): DocumentReference;
  collectionRef(path: string, ...segments: string[]): CollectionReference;

  addAuditEntry(action: string, resource: string, resourceId: string, metadata?: Record<string, unknown>): void;
}

// ── Internal Audit Entry Type ──────────────────────────────────

interface InternalAuditEntry {
  action: string;
  resource: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  userId?: string;
  userEmail?: string;
}

// ── Transactional Context Implementation ───────────────────────

class TransactionalContextImpl implements TransactionContext {
  private readonly auditEntries: InternalAuditEntry[] = [];

  constructor(
    private readonly transaction: Transaction,
    readonly userId: string,
    readonly userEmail: string,
  ) {}

  get<T>(ref: DocumentReference<T>): Promise<DocumentSnapshot<T>> {
    return this.transaction.get(ref) as Promise<DocumentSnapshot<T>>;
  }

  set<T>(ref: DocumentReference<T>, data: T): void {
    this.transaction.set(ref, this.stampMeta(data) as never);
  }

  private stampMeta<T>(data: T): T {
    const doc: Record<string, unknown> = { ...(data as Record<string, unknown>) };
    if (!('createdAt' in doc)) doc.createdAt = serverTimestamp();
    if (!('updatedAt' in doc)) doc.updatedAt = serverTimestamp();
    if (!('createdBy' in doc)) doc.createdBy = this.userId;
    return doc as T;
  }

  update(ref: DocumentReference, data: Partial<unknown>): void {
    this.transaction.update(ref, stampUpdateData(data));
  }

  delete(ref: DocumentReference): void {
    this.transaction.delete(ref);
  }

  docRef(path: string, ...segments: string[]): DocumentReference {
    return doc(db, path, ...segments);
  }

  collectionRef(path: string, ...segments: string[]): CollectionReference {
    return collection(db, path, ...segments);
  }

  addAuditEntry(action: string, resource: string, resourceId: string, metadata?: Record<string, unknown>): void {
    this.auditEntries.push({ action, resource, resourceId, metadata: metadata ?? {} });
  }

  flush(): void {
    for (const entry of this.auditEntries) {
      const ref = doc(collection(db, COLLECTIONS.AUDIT_LOGS));
      this.transaction.set(ref, {
        action: entry.action,
        resource: entry.resource,
        resourceId: entry.resourceId,
        userId: this.userId,
        userEmail: this.userEmail,
        details: sanitizeAuditMetadata(redactAuditMetadata(entry.metadata, entry.resource)),
        timestamp: serverTimestamp(),
      });
    }
  }
}

// ── Batch Context Implementation ───────────────────────────────

class BatchContextImpl implements BatchContext {
  private readonly auditEntries: InternalAuditEntry[] = [];

  constructor(
    private readonly batch: WriteBatch,
    readonly userId: string,
    readonly userEmail: string,
  ) {}

  set<T>(ref: DocumentReference<T>, data: T): void {
    this.batch.set(ref, this.stampMeta(data) as never);
  }

  private stampMeta<T>(data: T): T {
    const doc: Record<string, unknown> = { ...(data as Record<string, unknown>) };
    if (!('createdAt' in doc)) doc.createdAt = serverTimestamp();
    if (!('updatedAt' in doc)) doc.updatedAt = serverTimestamp();
    if (!('createdBy' in doc)) doc.createdBy = this.userId;
    return doc as T;
  }

  update(ref: DocumentReference, data: Partial<unknown>): void {
    this.batch.update(ref, stampUpdateData(data));
  }

  delete(ref: DocumentReference): void {
    this.batch.delete(ref);
  }

  docRef(path: string, ...segments: string[]): DocumentReference {
    return doc(db, path, ...segments);
  }

  collectionRef(path: string, ...segments: string[]): CollectionReference {
    return collection(db, path, ...segments);
  }

  addAuditEntry(action: string, resource: string, resourceId: string, metadata?: Record<string, unknown>): void {
    this.auditEntries.push({ action, resource, resourceId, metadata: metadata ?? {} });
  }

  flush(): void {
    for (const entry of this.auditEntries) {
      const ref = doc(collection(db, COLLECTIONS.AUDIT_LOGS));
      this.batch.set(ref, {
        action: entry.action,
        resource: entry.resource,
        resourceId: entry.resourceId,
        userId: entry.userId ?? this.userId,
        userEmail: entry.userEmail ?? this.userEmail,
        details: sanitizeAuditMetadata(redactAuditMetadata(entry.metadata, entry.resource)),
        timestamp: serverTimestamp(),
      });
    }
  }
}

// ── Helper ─────────────────────────────────────────────────────

/**
 * Every update carries a fresh `updatedAt`.
 *
 * `firestore.rules` requires `request.resource.data.updatedAt == request.time`
 * on essentially every update branch (all but the audit-log writer, which does
 * not go through this context). Callers used to have to remember it, and a
 * forgotten stamp was a runtime permission-denied. A caller-supplied value is
 * preserved, so flows that write an explicit timestamp are unchanged.
 */
function stampUpdateData(data: Partial<unknown>): Partial<unknown> {
  const payload: Record<string, unknown> = { ...(data as Record<string, unknown>) };
  if (!('updatedAt' in payload)) payload.updatedAt = serverTimestamp();
  return payload;
}

function normalizeAuditEntries<T>(
  audit: AuditPayload<T> | AuditPayload<T>[] | undefined,
  result: T,
): InternalAuditEntry[] {
  if (!audit) return [];
  const entries = Array.isArray(audit) ? audit : [audit];
  return entries.map((e) => ({
    action: e.action,
    resource: e.resource,
    resourceId: typeof e.resourceId === 'function'
      ? e.resourceId(result)
      : (e.resourceId ?? ''),
    metadata: typeof e.metadata === 'function'
      ? (e.metadata(result) as Record<string, unknown>)
      : (e.metadata ?? {}),
    userId: e.userId,
    userEmail: e.userEmail,
  }));
}

// ── Public API ─────────────────────────────────────────────────

/**
 * Re-throw an operation failure without erasing its meaning.
 *
 * Domain errors carry a `code` (`AuthorizationError`) or `reason`
 * (`AccountingPostingError`) that callers branch on, so they keep their class
 * and payload. Everything else is wrapped with the operation name and the
 * original error attached as `cause`, so the stack survives for debugging while
 * the UI can still match on the message.
 */
function rethrowOperationError(error: unknown, operation: string): never {
  if (
    error instanceof TransactionError
    || error instanceof AccountingPostingError
    || error instanceof AuthorizationError
  ) {
    throw error;
  }
  if (error instanceof Error) {
    throw new TransactionError(error.message, operation, { cause: error });
  }
  throw new TransactionError('Transaction failed', operation);
}

/**
 * Execute a business operation inside a Firestore transaction.
 *
 * The auth context is resolved automatically from the current Firebase user.
 * Audit entries are written atomically inside the same transaction.
 * If the transaction fails, no audit entries are created.
 *
 * @example
 * // Inventory adjustment with atomic audit
 * const result = await runBusinessTransaction({
 *   operation: async (ctx) => {
 *     const levelRef = ctx.docRef('stock_levels', 'level-123');
 *     const level = await ctx.get(levelRef);
 *     const data = level.data();
 *     if (!data) throw new Error('Stock level not found');
 *
 *     const newQty = data.quantity + 10;
 *     ctx.update(levelRef, {
 *       quantity: newQty,
 *       availableQuantity: data.availableQuantity + 10,
 *     });
 *
 *     const movementRef = ctx.docRef('stock_movements', 'mov-001');
 *     ctx.set(movementRef, {
 *       productId: 'prod-1', warehouseId: 'wh-1',
 *       movementType: 'adjustment', quantity: 10,
 *       referenceType: 'stock_adjustment', referenceId: 'ADJ-001',
 *       notes: 'Cycle count correction',
 *       createdBy: ctx.userId,
 *     });
 *
 *     return { levelId: levelRef.id, newQty };
 *   },
 *   audit: {
 *     action: 'STOCK_ADJUSTED',
 *     resource: 'stock_levels',
 *     resourceId: (r) => r.levelId,
 *     metadata: { productId: 'prod-1', warehouseId: 'wh-1', delta: 10, newQty: (r) => r.newQty },
 *   },
 * });
 */
export async function runBusinessTransaction<T>(
  options: BusinessTransactionOptions<T>,
): Promise<T> {
  const { userId, userEmail } = await AuthorizationService.resolveAuthContext();

  try {
    return await runTransaction(db, async (transaction) => {
      const ctx = new TransactionalContextImpl(transaction, userId, userEmail);
      const result = await options.operation(ctx);

      const auditEntries = normalizeAuditEntries(options.audit, result);
      for (const entry of auditEntries) {
        const ref = doc(collection(db, COLLECTIONS.AUDIT_LOGS));
        transaction.set(ref, {
          action: entry.action,
          resource: entry.resource,
          resourceId: entry.resourceId,
          userId: entry.userId ?? userId,
          userEmail: entry.userEmail ?? userEmail,
          details: sanitizeAuditMetadata(redactAuditMetadata(entry.metadata, entry.resource)),
          timestamp: serverTimestamp(),
        });
      }

      ctx.flush();

      return result;
    });
  } catch (error) {
    rethrowOperationError(error, 'runBusinessTransaction');
  }
}

/**
 * Execute a business operation inside a Firestore writeBatch.
 *
 * Unlike runBusinessTransaction, this does NOT support reads (get).
 * Use for operations that only need atomic writes.
 *
 * Audit entries are written atomically inside the same batch.
 * If batch.commit() fails, no writes (including audit) are persisted.
 *
 * @example
 * // Sales order creation with atomic audit
 * const result = await runBusinessBatch({
 *   operation: async (ctx) => {
 *     const orderRef = ctx.docRef('sales_orders', 'order-001');
 *     ctx.set(orderRef, {
 *       soNumber: 'SO-001', customerId: 'cust-1',
 *       status: 'pending', items: [],
 *       subtotal: 100, tax: 0, total: 100,
 *       orderedBy: ctx.userId,
 *     });
 *
 *     const quoteRef = ctx.docRef('quotations', 'qte-001');
 *     ctx.update(quoteRef, { status: 'approved' });
 *
 *     return { orderId: orderRef.id };
 *   },
 *   audit: {
 *     action: 'QUOTATION_CONVERTED',
 *     resource: 'sales_orders',
 *     resourceId: (r) => r.orderId,
 *     metadata: { quotationId: 'qte-001', soNumber: 'SO-001' },
 *   },
 * });
 */
export async function runBusinessBatch<T>(
  options: BusinessBatchOptions<T>,
): Promise<T> {
  const { userId, userEmail } = await AuthorizationService.resolveAuthContext();

  const batch = writeBatch(db);
  const ctx = new BatchContextImpl(batch, userId, userEmail);
  let result: T;

  try {
    result = await options.operation(ctx);

    const auditEntries = normalizeAuditEntries(options.audit, result);
    for (const entry of auditEntries) {
      const ref = doc(collection(db, COLLECTIONS.AUDIT_LOGS));
      batch.set(ref, {
        action: entry.action,
        resource: entry.resource,
        resourceId: entry.resourceId,
        userId,
        userEmail,
        details: sanitizeAuditMetadata(redactAuditMetadata(entry.metadata, entry.resource)),
        timestamp: serverTimestamp(),
      });
    }

    ctx.flush();

    // Exactly one commit, after every audit entry and every ctx.flush() write
    // has been staged. It must stay outside the loop above: a per-iteration
    // commit would both drop the later audit entries and throw on the second
    // commit ("A write batch can no longer be used after commit()").
    await batch.commit();
  } catch (error) {
    rethrowOperationError(error, 'runBusinessBatch');
  }

  return result;
}
