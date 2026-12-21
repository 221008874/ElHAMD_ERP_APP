import { doc, where, type QueryConstraint, serverTimestamp } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { runBusinessTransaction, type TransactionContext } from './TransactionContext';
import { assertDocumentMutable } from '../types/firebase/business_document';
import { redactAuditMetadata } from './auditRedaction';
import { isSelectableReference } from './referencePicker';

export interface CompanionWrite<T> {
  mode: 'create' | 'update';
  id: string;
  data: Record<string, unknown>;
  before?: T | null;
}

const GENERIC_EDIT_LIFECYCLE_FIELDS: ReadonlySet<string> = new Set([
  'status',
  'approvedAt',
  'approvedBy',
  'postedAt',
  'postedBy',
  'completedAt',
  'completedBy',
  'cancelledAt',
  'cancelledBy',
  'cancelReason',
  'bouncedAt',
  'bouncedBy',
  'bounceReason',
]);

function assertGenericEditFieldsMutable(data: Record<string, unknown>): void {
  const forbiddenFields = Object.keys(data).filter(
    (key) =>
      GENERIC_EDIT_LIFECYCLE_FIELDS.has(key) ||
      key.startsWith('reversal') ||
      key.startsWith('reversed') ||
      key.startsWith('reverses'),
  );

  if (forbiddenFields.length > 0) {
    throw new Error(
      `Generic edits cannot change lifecycle fields: ${forbiddenFields.join(', ')}. Use the domain workflow instead.`,
    );
  }
}

export class BaseEntityService<T extends { id: string }> extends BaseService<T> {
  /**
   * `includeDeleted` is accepted here so the generic entity hooks can forward
   * it, but this base implementation does NOT act on it: the base's own
   * `includeInactive` behaviour is unchanged, and it is the subclasses that own
   * their soft-delete visibility (`UsersService` implements it, PHASE 5).
   *
   * Deliberately not generalised: the other seven admin pages that pass
   * `includeInactive: true` keep exactly the behaviour they have today, so this
   * is a type widening rather than a cross-collection behaviour change.
   */
  async listActive(options?: {
    pageSize?: number;
    cursor?: unknown;
    search?: string;
    searchField?: string;
    orderByField?: string;
    includeInactive?: boolean;
    includeDeleted?: boolean;
  }): Promise<PaginatedResult<T>> {
    const constraints: QueryConstraint[] = [];
    if (!options?.includeInactive) {
      constraints.push(where('deletedAt', '==', null));
    }
    if (options?.search && options?.searchField) {
      constraints.push(
        where(options.searchField, '>=', options.search),
        where(options.searchField, '<=', options.search + '\uf8ff'),
      );
    }
    return this.queryPaginated({
      constraints,
      orderByField: options?.orderByField ?? 'name',
      limitCount: options?.pageSize ?? 20,
      cursor: options?.cursor,
    });
  }

  /**
   * Every selectable row, on the only shape every collection can serve without a
   * composite: a SINGLE equality, which Firestore indexes automatically.
   *
   * It used to add `where('isActive','==',true)` as well — two equality fields
   * is a `(deletedAt, isActive)` composite, which is not deployed for any of the
   * collections this base class covers, so the read failed and returned nothing.
   * `isActive` is now a browser-side drop; see `./referencePicker`.
   */
  async getAllActive(): Promise<T[]> {
    const rows = await this.query({
      constraints: [where('deletedAt', '==', null)],
    });
    return rows.filter((row) => isSelectableReference(row));
  }

  /**
   * Same-transaction companion writes, run by `createWithAudit` /
   * `updateWithAudit` inside the very transaction that writes the document and
   * its audit entry. A denormalized projection of this document (see
   * `RolesService` -> `role_permission_index`) has to be written in the same
   * transaction, or the two can drift: a role edited without its projection
   * would leave every permission-targeted notification aimed at the previous
   * permission set (or at nobody).
   *
   * Default: no companion writes. Throwing aborts the whole transaction.
   *
   * ORDERING CONTRACT: `createWithAudit` / `updateWithAudit` invoke this BEFORE
   * the entity's own write, so a companion that reads (to merge, e.g.
   * `RolesService` -> `RolePermissionIndexService.project`, which reads the
   * existing projection to preserve its `createdAt`) still does so in the
   * transaction's READ phase. Firestore requires every read in a transaction to
   * precede every write — `failed-precondition: Firestore transactions require
   * all reads to be executed before all writes` — and the constraint is
   * transaction-wide, not per document. Calling this after the entity write made
   * every role create and role update fail at runtime for exactly that reason.
   * A companion must therefore never read the entity document it accompanies.
   */
  protected async writeCompanionDocuments(
    _ctx: TransactionContext,
    _change: CompanionWrite<T>,
  ): Promise<void> {
    return undefined;
  }

  async createWithAudit(
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<T> {
    const ref = doc(this.getCollectionRef());
    await runBusinessTransaction({
      operation: async (ctx) => {
        // Companion first (see the ordering contract above), then the entity
        // write. Both commit together, so the relative order is invisible to
        // the result while keeping every read ahead of every write.
        await this.writeCompanionDocuments(ctx, { mode: 'create', id: ref.id, data });
        ctx.set(ref, {
          ...data,
          deletedAt: null,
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
    return result ?? ({ id: ref.id, ...data, deletedAt: null } as unknown as T);
  }

  async updateWithAudit(
    id: string,
    data: Record<string, unknown>,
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
        // Companion first (see the ordering contract above): its own reads must
        // land before this write, which is the entity's last write of the pair.
        await this.writeCompanionDocuments(ctx, { mode: 'update', id, data, before });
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

  /**
   * S1 — guarded generic edit for business documents.
   *
   * Same as `updateWithAudit` but refuses terminal lifecycle states
   * (posted / completed / cancelled / reversed / paid / expired / converted)
   * via `assertDocumentMutable`. Generic forms and draft-edit pages should
   * prefer this method; domain transitions (posting, payment application,
   * reversal, cancellation) keep using `updateWithAudit` / transactions
   * because they carry their own status checks.
   */
  async updateWithAuditGuarded(
    id: string,
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
    currentStatus?: string | null,
    docLabel = 'Document',
  ): Promise<void> {
    assertGenericEditFieldsMutable(data);
    const status = currentStatus ?? (await this.getById(id) as { status?: string } | null)?.status;
    assertDocumentMutable(status, docLabel);
    await this.updateWithAudit(id, data, userId, userEmail);
  }

  async softDeleteWithAudit(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const ref = this.getDocRef(id);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const snapshot = await ctx.get(ref);
        const deleted = snapshot.exists()
          ? ({ id: snapshot.id, ...snapshot.data() } as T)
          : null;
        ctx.update(ref, {
          deletedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return deleted;
      },
      audit: {
        action: 'soft-delete',
        resource: this.collectionName,
        resourceId: id,
        metadata: (deleted) => ({ deleted: redactAuditMetadata(deleted, this.collectionName) }),
        userId,
        userEmail,
      },
    });
  }
}
