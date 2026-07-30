import { where, type QueryConstraint, serverTimestamp } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';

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
    await this.update(id, data as unknown as Partial<T> & Record<string, unknown>);
    await this.audit('update', id, userId, userEmail, { before: old, after: data });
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
