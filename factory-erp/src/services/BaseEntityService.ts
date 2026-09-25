import { where, type QueryConstraint, serverTimestamp } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { assertDocumentMutable } from '../types/firebase/business_document';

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
  async listActive(options?: {
    pageSize?: number;
    cursor?: unknown;
    search?: string;
    searchField?: string;
    orderByField?: string;
  }): Promise<PaginatedResult<T>> {
    const constraints: QueryConstraint[] = [where('deletedAt', '==', null)];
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

  async getAllActive(): Promise<T[]> {
    return this.query({
      constraints: [where('deletedAt', '==', null)],
    });
  }

  async createWithAudit(
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<T> {
    const result = await this.create({ ...data, deletedAt: null } as unknown as Partial<T> & Record<string, unknown>);
    await this.audit('create', result.id, userId, userEmail, { data });
    return result;
  }

  async updateWithAudit(
    id: string,
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const old = await this.getById(id);
    // S1b — stamp the editor (see BaseService.updateWithAudit for why only
    // audited edits carry `updatedBy`).
    const payload = { ...data, updatedBy: userId };
    await this.update(id, payload as unknown as Partial<T> & Record<string, unknown>);
    await this.audit('update', id, userId, userEmail, { before: old, after: payload });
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
    const old = await this.getById(id);
    await this.update(id, {
      deletedAt: serverTimestamp(),
    } as unknown as Partial<T> & Record<string, unknown>);
    await this.audit('soft-delete', id, userId, userEmail, { deleted: old });
  }
}
