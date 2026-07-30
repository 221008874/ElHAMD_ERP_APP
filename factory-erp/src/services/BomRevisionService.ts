import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { BomRevision, BomRevisionCreate, BomRevisionListParams } from '../types/firebase';
import { getAuth } from 'firebase/auth';

export class BomRevisionService extends BaseService<BomRevision> {
  constructor() {
    super(COLLECTIONS.BOM_REVISIONS);
  }

  async createRevision(data: BomRevisionCreate): Promise<BomRevision> {
    const existingRevisions = await this.query({
      constraints: [where('bomId', '==', data.bomId)],
      orderByField: 'revisionNumber',
      orderDirection: 'desc',
      limitCount: 1,
    });
    const nextRevisionNumber = existingRevisions.length > 0 ? existingRevisions[0]!.revisionNumber + 1 : 1;

    const auth = getAuth();
    const user = auth.currentUser;

    return this.create({
      ...data,
      revisionNumber: nextRevisionNumber,
      changedBy: user?.uid || 'system',
      changedByName: user?.displayName || user?.email || 'System',
      status: 'draft',
    } as Partial<BomRevision> & Record<string, unknown>);
  }

  async listRevisions(params: BomRevisionListParams = {}): Promise<PaginatedResult<BomRevision>> {
    const constraints: QueryConstraint[] = [];
    if (params.bomId) constraints.push(where('bomId', '==', params.bomId));
    return this.queryPaginated({
      constraints,
      orderByField: 'revisionNumber',
      orderDirection: 'desc',
      limitCount: params.limit ?? 50,
    });
  }

  async getRevisionsByBom(bomId: string): Promise<BomRevision[]> {
    return this.query({
      constraints: [where('bomId', '==', bomId)],
      orderByField: 'revisionNumber',
      orderDirection: 'desc',
    });
  }

  async approveRevision(id: string): Promise<void> {
    const revision = await this.getById(id);
    if (!revision) throw new Error('Revision not found');
    if (revision.status === 'approved') throw new Error('Revision already approved');
    await this.update(id, { status: 'approved' } as Partial<BomRevision> & Record<string, unknown>);
  }

  async supersedeRevision(id: string): Promise<void> {
    const revision = await this.getById(id);
    if (!revision) throw new Error('Revision not found');
    await this.update(id, { status: 'superseded' } as Partial<BomRevision> & Record<string, unknown>);
  }
}

export const bomRevisionService = new BomRevisionService();
