import { where, serverTimestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { runBusinessTransaction } from './TransactionContext';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
import { COLLECTIONS } from '../constants/collections';
import { ProductionService } from './ProductionService';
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

    const bom = await new BaseService<Bom>(COLLECTIONS.BOMS).getById(data.bomId);
    if (!bom) throw new Error(`BOM not found: ${data.bomId}`);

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
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    // Sibling revisions are read BEFORE the transaction opens: the client SDK
    // cannot read a collection query inside a transaction, and running the query
    // from inside the callback would read outside the transaction snapshot.
    const siblings = (await this.query({
      constraints: [where('bomId', '==', revision.bomId), where('status', '==', 'approved')],
    })).filter((s) => s.id !== id);

    await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase — every read happens before the first write.
        const revRef = ctx.docRef(COLLECTIONS.BOM_REVISIONS, id);
        const revSnap = await ctx.get(revRef);
        const fresh = revSnap.data() as BomRevision | undefined;
        if (!fresh) throw new Error('Revision not found');
        if (fresh.status !== 'draft') throw new Error('Only draft revisions can be approved');

        const bomRef = ctx.docRef(COLLECTIONS.BOMS, fresh.bomId);
        const bomSnap = await ctx.get(bomRef);
        if (!bomSnap.data()) throw new Error('Parent BOM not found');

        // M9: superseding the previously approved revisions used to run as
        // post-transaction `update(...).catch(() => {})` calls, so a failure was
        // swallowed and the BOM ended up driven by two "approved" revisions
        // (the loser of a concurrent approval race landing last). Every sibling
        // is re-read inside this transaction and flipped with a status
        // precondition in the same commit as the promotion.
        const siblingReads = await Promise.all(
          siblings.map(async (sib) => ({
            ref: ctx.docRef(COLLECTIONS.BOM_REVISIONS, sib.id),
            data: (await ctx.get(ctx.docRef(COLLECTIONS.BOM_REVISIONS, sib.id))).data() as
              { status?: string } | undefined,
          })),
        );

        // WRITE phase
        // The revision's items are validated by the SAME boundary `createBom`
        // uses, and `totalCost` is re-derived from them rather than trusted.
        //
        // Approval previously promoted `items` and a client-supplied
        // `totalCost` verbatim, with no validation at all. That made a revision
        // the one place where a BOM could acquire an unpriced line or a total
        // that contradicted its own lines, bypassing `normalizeBomItems`
        // entirely — and `totalCost` is what the BOM list, the revision dialog
        // and the production-order preview all display.
        //
        // Runs after every read in this transaction and before the first write,
        // so a refused revision commits nothing.
        const { items, totalCost } = ProductionService.validateAndTotalBomItems(fresh.items);

        // Promote revision into BOM (version + items + totalCost)
        ctx.update(bomRef, {
          version: fresh.version,
          items,
          totalCost,
          updatedAt: serverTimestamp(),
        });
        ctx.update(revRef, { status: 'approved', updatedAt: serverTimestamp() });

        for (const sibling of siblingReads) {
          if (sibling.data?.status !== 'approved') continue;
          ctx.update(sibling.ref, { status: 'superseded', updatedAt: serverTimestamp() });
        }
      },
      audit: {
        action: 'BOM_REVISION_APPROVED',
        resource: COLLECTIONS.BOM_REVISIONS,
        resourceId: id,
        metadata: { bomId: revision.bomId, version: revision.version, superseded: siblings.map((s) => s.id) },
      },
    });
  }

  /**
   * Withdraw a revision. `draft` is the "cancel my draft" path (the revision
   * never drove anything); `approved` is the "replace the one in force" path,
   * which is normally driven by approving a newer revision. Terminal
   * `superseded` is refused so a double click cannot rewrite history, and the
   * re-read happens inside the transaction.
   */
  async supersedeRevision(id: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.BOM_REVISIONS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as { status?: string } | undefined;
        if (!data) throw new Error('Revision not found');
        if (data.status !== 'draft' && data.status !== 'approved') {
          throw new Error(`Only draft or approved revisions can be superseded (this one is ${data.status})`);
        }
        ctx.update(ref, { status: 'superseded', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'BOM_REVISION_SUPERSEDED',
        resource: COLLECTIONS.BOM_REVISIONS,
        resourceId: id,
      },
    });
  }
}

export const bomRevisionService = new BomRevisionService();
