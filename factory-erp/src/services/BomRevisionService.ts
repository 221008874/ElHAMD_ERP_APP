import { where, serverTimestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { runBusinessTransaction } from './TransactionContext';
import { COLLECTIONS } from '../constants/collections';
import type { Bom, BomRevision, BomRevisionCreate, BomRevisionListParams } from '../types/firebase';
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
    if (revision.status !== 'draft') throw new Error('Only draft revisions can be approved');
    const boms = new BaseService<Bom>(COLLECTIONS.BOMS);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const revRef = ctx.docRef(COLLECTIONS.BOM_REVISIONS, id);
        const revSnap = await ctx.get(revRef);
        const fresh = revSnap.data() as BomRevision | undefined;
        if (!fresh) throw new Error('Revision not found');
        if (fresh.status !== 'draft') throw new Error('Only draft revisions can be approved');

        const bomRef = ctx.docRef(COLLECTIONS.BOMS, fresh.bomId);
        const bomSnap = await ctx.get(bomRef);
        if (!bomSnap.data()) throw new Error('Parent BOM not found');

        // Promote revision into BOM (version + items + totalCost)
        ctx.update(bomRef, {
          version: fresh.version,
          items: fresh.items,
          totalCost: fresh.totalCost,
          updatedAt: serverTimestamp(),
        });
        ctx.update(revRef, { status: 'approved', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'BOM_REVISION_APPROVED',
        resource: COLLECTIONS.BOM_REVISIONS,
        resourceId: id,
        metadata: { bomId: revision.bomId, version: revision.version },
      },
    });

    // Supersede other previously approved revisions for same BOM outside the transaction (best-effort, no strict consistency needed)
    const siblings = await this.query({ constraints: [where('bomId', '==', revision.bomId), where('status', '==', 'approved')] });
    for (const sib of siblings) {
      if (sib.id === id) continue;
      await this.update(sib.id, { status: 'superseded' } as Partial<BomRevision> & Record<string, unknown>).catch(() => {});
    }
  }

  async supersedeRevision(id: string): Promise<void> {
    const revision = await this.getById(id);
    if (!revision) throw new Error('Revision not found');
    await this.update(id, { status: 'superseded' } as Partial<BomRevision> & Record<string, unknown>);
  }
}

export const bomRevisionService = new BomRevisionService();
