import { where, Timestamp, serverTimestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { Permissions } from '../constants/permissions';
import { COLLECTIONS } from '../constants/collections';
import type {
  ProductionRouting,
  ProductionRoutingCreate,
  ProductionRoutingUpdate,
  ProductionRoutingListParams,
  RoutingActivationClaim,
  RoutingActivationClaimEntry,
} from '../types/firebase';
import type { RoutingStep } from '../types/firebase/production_routings';
import { workCenterService } from './WorkCenterService';
import { tryToMillis, type DateLike } from './dateCompatibility';

function roundCost(value: number): number {
  return Math.round(value * 100) / 100;
}

function toDate(value: unknown): Date | undefined {
  const withToDate = value as { toDate?: () => Date };
  if (typeof withToDate?.toDate === 'function') return withToDate.toDate();
  if (value instanceof Date) return value;
  return undefined;
}

/** A standard cost is a per-unit money amount: finite and never negative. */
function requireStandardCost(label: string, value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Routing ${label} must be a finite number`);
  }
  if (value < 0) {
    throw new Error(`Routing ${label} cannot be negative`);
  }
  return value;
}

export class RoutingService extends BaseService<ProductionRouting> {
  /** Contention documents that serialise activation per product+plant. */
  private readonly activationClaims: BaseService<RoutingActivationClaim>;

  constructor() {
    super(COLLECTIONS.PRODUCTION_ROUTINGS);
    this.activationClaims = new BaseService<RoutingActivationClaim>(COLLECTIONS.ROUTING_ACTIVATION_CLAIMS);
  }

  /** `${productId}__${plantId ?? 'global'}` — the single contention doc per product+plant. */
  static claimDocId(productId: string, plantId?: string | null): string {
    return `${productId}__${plantId ?? 'global'}`;
  }

  /** A routing's effective window as comparable millis (missing ends are open). */
  private static routingRange(routing: { effectiveFrom?: unknown; effectiveTo?: unknown }): {
    from: number;
    to: number;
    overlaps: (other: { from: number; to: number }) => boolean;
  } {
    const from = RoutingService.windowMs(routing.effectiveFrom);
    const to = RoutingService.windowMs(routing.effectiveTo);
    const start = Number.isFinite(from) ? from : -Infinity;
    const end = Number.isFinite(to) ? to : Infinity;
    return { from: start, to: end, overlaps: (other) => start <= other.to && other.from <= end };
  }

  private static windowMs(value: unknown): number {
    return tryToMillis(value as DateLike) ?? Number.NaN;
  }

  /**
   * `ctx.set` upserts and stamps a missing `createdAt`/`createdBy`, so a claim
   * document rewritten as a whole array would otherwise lose its creation
   * history. The stamp is carried over explicitly.
   */
  private static carriedCreationMeta(existing?: { createdAt?: unknown; createdBy?: unknown } | null): Record<string, unknown> {
    return {
      ...(existing?.createdAt ? { createdAt: existing.createdAt } : {}),
      ...(existing?.createdBy ? { createdBy: existing.createdBy } : {}),
    };
  }

  async createRouting(data: ProductionRoutingCreate): Promise<ProductionRouting> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    if (data.effectiveFrom && data.effectiveTo && data.effectiveTo.getTime() <= data.effectiveFrom.getTime()) {
      throw new Error('Routing effectiveTo must be after effectiveFrom');
    }
    const standardMaterialCostPerUnit = requireStandardCost('standardMaterialCostPerUnit', data.standardMaterialCostPerUnit);
    const standardLaborCostPerUnit = requireStandardCost('standardLaborCostPerUnit', data.standardLaborCostPerUnit);
    const standardOverheadCostPerUnit = requireStandardCost('standardOverheadCostPerUnit', data.standardOverheadCostPerUnit);
    const estimatedInput = requireStandardCost('estimatedCostPerUnit', data.estimatedCostPerUnit);
    const stepsWithNames = await this.resolveWorkCenterNames(data.steps);
    const totals = this.calculateTotals(stepsWithNames);
    const totalStepsTime = totals.totalSetupTime + totals.totalRunTime;

    const estimatedCostPerUnit = estimatedInput ?? roundCost(
      (standardMaterialCostPerUnit ?? 0)
      + (standardLaborCostPerUnit ?? 0)
      + (standardOverheadCostPerUnit ?? 0),
    );

    return this.create({
      ...data,
      effectiveFrom: data.effectiveFrom ? Timestamp.fromDate(data.effectiveFrom) : undefined,
      effectiveTo: data.effectiveTo ? Timestamp.fromDate(data.effectiveTo) : undefined,
      steps: stepsWithNames,
      totalSetupTime: totals.totalSetupTime,
      totalRunTime: totals.totalRunTime,
      totalLeadTime: totalStepsTime,
      standardMaterialCostPerUnit,
      standardLaborCostPerUnit,
      standardOverheadCostPerUnit,
      estimatedCostPerUnit,
      status: 'draft',
    } as Partial<ProductionRouting> & Record<string, unknown>);
  }

  private routingWindowsOverlap(a: ProductionRouting, b: ProductionRouting): boolean {
    const aFrom = a.effectiveFrom ? (a.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (a.effectiveFrom as unknown as Date)?.getTime?.() ?? -Infinity : -Infinity;
    const aTo = a.effectiveTo ? (a.effectiveTo as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (a.effectiveTo as unknown as Date)?.getTime?.() ?? Infinity : Infinity;
    const bFrom = b.effectiveFrom ? (b.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (b.effectiveFrom as unknown as Date)?.getTime?.() ?? -Infinity : -Infinity;
    const bTo = b.effectiveTo ? (b.effectiveTo as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (b.effectiveTo as unknown as Date)?.getTime?.() ?? Infinity : Infinity;
    return aFrom <= bTo && bFrom <= aTo;
  }

  async updateRouting(id: string, data: ProductionRoutingUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    const routing = await this.getById(id);
    if (!routing) throw new Error('Routing not found');

    // `archived` is terminal — its recipe is frozen for the record, exactly as an
    // archived BOM is.
    if (routing.status === 'archived' && data.steps !== undefined) {
      throw new Error(`Routing "${routing.name}" (version ${routing.version}) is archived and its steps can no longer be edited.`);
    }

    // The activation claim is keyed by product+plant and holds the effective
    // window. Moving either field of an ACTIVE routing in place would leave the
    // claim describing the old position: future activations at the new plant or
    // window would see no conflict, while the stale entry would keep blocking
    // the old one. Archive, edit, re-activate instead.
    if (
      routing.status === 'active'
      && (data.plantId !== undefined || data.effectiveFrom !== undefined || data.effectiveTo !== undefined)
    ) {
      throw new Error(
        `Routing "${routing.name}" (version ${routing.version}) is active: archive it before changing its plant or effective window, then activate the edited version.`,
      );
    }

    // NOTE — why editing an ACTIVE routing cannot re-price work in progress.
    //
    // This looked like the same hazard as an in-place BOM edit, and it is worth
    // spelling out why it is not, because the routing is NOT snapshotted onto the
    // order the way `bomSnapshot` is. Three separate freezes stand in the way:
    //
    //   1. `createProductionOrder` writes the step's planned MINUTES onto each
    //      stage, and `computeLaborCost` / `computeOverheadCost` read that frozen
    //      copy in preference to the live routing.
    //   2. Each stage stores its own `workCenterId`, so reassigning a routing step
    //      to a different work center does not move the rate an existing stage
    //      costs at.
    //   3. `expectedMaterialCost` / `expectedLaborCost` / `expectedOverheadCost`
    //      are snapshotted onto the ORDER at creation, so the standard a variance
    //      is measured against is fixed before the order is approved.
    //
    // So an edit here changes only what FUTURE orders cost, which is the ordinary
    // meaning of editing master data. A blanket refusal would remove a legitimate
    // correction (a typo in a standard cost) to defend against a hazard the
    // snapshots already close.
    //
    // The remaining limitation is activation, not editing: `activateRouting` has no
    // contention document, so two overlapping routings activated at the same
    // instant can both pass the overlap check. Serialising that needs a claim
    // collection like `bom_activation_claims`; it is left as-is here rather than
    // half-solved.

    const updateData: Partial<ProductionRouting> & Record<string, unknown> = { ...data };
    if (data.standardMaterialCostPerUnit !== undefined) {
      updateData.standardMaterialCostPerUnit = requireStandardCost('standardMaterialCostPerUnit', data.standardMaterialCostPerUnit);
    }
    if (data.standardLaborCostPerUnit !== undefined) {
      updateData.standardLaborCostPerUnit = requireStandardCost('standardLaborCostPerUnit', data.standardLaborCostPerUnit);
    }
    if (data.standardOverheadCostPerUnit !== undefined) {
      updateData.standardOverheadCostPerUnit = requireStandardCost('standardOverheadCostPerUnit', data.standardOverheadCostPerUnit);
    }
    const touchesStandardCost =
      data.standardMaterialCostPerUnit !== undefined
      || data.standardLaborCostPerUnit !== undefined
      || data.standardOverheadCostPerUnit !== undefined;
    if (touchesStandardCost && data.estimatedCostPerUnit === undefined) {
      const next = {
        material: updateData.standardMaterialCostPerUnit as number | undefined ?? routing.standardMaterialCostPerUnit,
        labor: updateData.standardLaborCostPerUnit as number | undefined ?? routing.standardLaborCostPerUnit,
        overhead: updateData.standardOverheadCostPerUnit as number | undefined ?? routing.standardOverheadCostPerUnit,
      };
      updateData.estimatedCostPerUnit = roundCost((next.material ?? 0) + (next.labor ?? 0) + (next.overhead ?? 0));
    }
    if (data.estimatedCostPerUnit !== undefined) {
      updateData.estimatedCostPerUnit = requireStandardCost('estimatedCostPerUnit', data.estimatedCostPerUnit);
    }
    if (data.steps) {
      const stepsWithNames = await this.resolveWorkCenterNames(data.steps);
      const totals = this.calculateTotals(stepsWithNames);
      updateData.steps = stepsWithNames;
      updateData.totalSetupTime = totals.totalSetupTime;
      updateData.totalRunTime = totals.totalRunTime;
      updateData.totalLeadTime = totals.totalSetupTime + totals.totalRunTime;
    }

    await this.update(id, updateData);
  }

  async listRoutings(params: ProductionRoutingListParams = {}): Promise<PaginatedResult<ProductionRouting>> {
    if (params.search?.trim()) {
      // Client-side name filter, deliberately left as it is.
      //
      // It would be better as a server-side ascending range on `name`, which is
      // what every other list service does — this branch is the only one in the
      // module that reads a whole collection to filter it in JS. But `name` is not
      // in `firestore.indexes.json`, so that shape would fail at runtime with
      // FAILED_PRECONDITION until a composite index is DEPLOYED
      // (`scripts/deployed-indexes.snapshot.json` proves what is actually live).
      // Shipping an unserved query to fix a read-budget concern would trade a
      // quiet cost for a hard, empty dropdown.
      //
      // Note this branch also cannot be cursor-paginated: a cursor is meaningless
      // against an array already sliced in memory. `RoutingsPage` therefore pages
      // the unsearched list; searching returns the first `limit` matches.
      const term = params.search.trim().toLowerCase();
      const all = await this.query({
        constraints: [
          ...(params.productId ? [where('productId', '==', params.productId)] : []),
          ...(params.status ? [where('status', '==', params.status)] : []),
        ],
        orderByField: 'createdAt',
        orderDirection: 'desc',
      });
      const filtered = all.filter((r) => `${r.name ?? ''}`.toLowerCase().includes(term));
      const limit = params.limit ?? 50;
      return { data: filtered.slice(0, limit), hasMore: filtered.length > limit };
    }
    const constraints: QueryConstraint[] = [];
    if (params.productId) constraints.push(where('productId', '==', params.productId));
    if (params.status) constraints.push(where('status', '==', params.status));
    return this.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.limit ?? 50,
      // Forwarded so the page beyond the first is reachable; without it every
      // page returned the identical first `limit` rows.
      cursor: params.cursor,
    });
  }

  async getRoutingsByProduct(productId: string): Promise<ProductionRouting[]> {
    return this.query({
      constraints: [where('productId', '==', productId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
  }

  async getActiveRoutings(): Promise<ProductionRouting[]> {
    return this.query({
      constraints: [where('status', '==', 'active')],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
  }

  /**
   * Promote a draft routing to active.
   *
   * "One active routing per product+plant+window" is enforced inside a
   * transaction through the contention document `routing_activation_claims`
   * (the client SDK cannot query transactionally): two concurrent activations
   * of overlapping windows both read the same claim, and Firestore's optimistic
   * concurrency makes the loser retry, re-read the committed entry and fail.
   * Without it the overlap check was a plain read-then-write that both
   * activations could pass.
   */
  async activateRouting(id: string): Promise<void> {
    const routing = await this.getById(id);
    if (!routing) throw new Error('Routing not found');
    if (routing.status === 'active') throw new Error('Routing is already active');
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);

    const claimId = RoutingService.claimDocId(routing.productId, routing.plantId);
    const candidateRange = RoutingService.routingRange(routing);

    // Legacy actives (promoted before the claim existed) are in no claim, so the
    // collection query still has to run — outside the transaction, never inside
    // it.
    const existingActives = (await this.query({
      constraints: [where('productId', '==', routing.productId), where('status', '==', 'active')],
    })) as ProductionRouting[];

    await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase — every read happens before the first write.
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ROUTINGS, id);
        const fresh = (await ctx.get(ref)).data() as ProductionRouting | undefined;
        if (!fresh) throw new Error('Routing not found');
        if (fresh.status === 'active') throw new Error('Routing is already active');

        const claimRef = ctx.docRef(COLLECTIONS.ROUTING_ACTIVATION_CLAIMS, claimId);
        const claimDoc = (await ctx.get(claimRef)).data() as RoutingActivationClaim | undefined;
        const claims = Array.isArray(claimDoc?.claims) ? claimDoc.claims : [];

        const committedConflict = claims.find((entry) => (
          entry.routingId !== id
          && entry.fromMs <= candidateRange.to
          && candidateRange.from <= entry.toMs
        ));
        const legacyConflict = existingActives.find((eb) => (
          (eb.plantId ?? null) === (routing.plantId ?? null)
          && this.routingWindowsOverlap(routing, eb)
        ));
        const conflict = committedConflict ?? legacyConflict;
        if (conflict) {
          throw new Error(
            `Product already has an active routing for this plant/window (${conflict.name} v${conflict.version}). Archive it first or use a non-overlapping window/plant.`,
          );
        }

        // WRITE phase.
        ctx.set(claimRef, {
          ...RoutingService.carriedCreationMeta(claimDoc),
          productId: routing.productId,
          plantId: routing.plantId ?? null,
          claims: [
            ...claims.filter((entry) => entry.routingId !== id),
            {
              routingId: id,
              name: routing.name,
              version: routing.version,
              fromMs: candidateRange.from === -Infinity ? -Number.MAX_SAFE_INTEGER : candidateRange.from,
              toMs: candidateRange.to === Infinity ? Number.MAX_SAFE_INTEGER : candidateRange.to,
            },
          ],
        });
        ctx.update(ref, { status: 'active', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'ROUTING_ACTIVATED',
        resource: COLLECTIONS.PRODUCTION_ROUTINGS,
        resourceId: id,
        metadata: { productId: routing.productId, plantId: routing.plantId ?? null, version: routing.version },
      },
    });
  }

  async getEffectiveRouting(productId: string, plantId?: string | null, asOf: Date = new Date()): Promise<ProductionRouting | null> {
    const actives = await this.query({ constraints: [where('productId', '==', productId), where('status', '==', 'active')] });
    const asOfTime = asOf.getTime();
    const candidates = (actives as ProductionRouting[]).filter((r) => {
      if ((r.plantId ?? null) !== (plantId ?? null)) return false;
      const from = r.effectiveFrom ? (r.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (r.effectiveFrom as unknown as Date)?.getTime?.() ?? -Infinity : -Infinity;
      const to = r.effectiveTo ? (r.effectiveTo as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? (r.effectiveTo as unknown as Date)?.getTime?.() ?? Infinity : Infinity;
      return from <= asOfTime && asOfTime <= to;
    });
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0]!;
    candidates.sort((a, b) => {
      const aFrom = a.effectiveFrom ? (a.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? 0 : 0;
      const bFrom = b.effectiveFrom ? (b.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.getTime() ?? 0 : 0;
      return bFrom - aFrom;
    });
    return candidates[0]!;
  }

  /**
   * Archive a routing and release its activation claim in the SAME commit.
   * Leaving the claim behind would block every future activation at that
   * product+plant, and only the archived routing could have cleared it.
   */
  async archiveRouting(id: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    const routing = await this.getById(id);
    if (!routing) throw new Error('Routing not found');

    // Claims for this product, resolved before the transaction (the client SDK
    // cannot query inside one). Releasing only the CURRENT plant key would
    // leave an orphan whenever the routing was claimed under another plant.
    const claimDocs = (await this.activationClaims.query({
      constraints: [where('productId', '==', routing.productId)],
      limitCount: 50,
    })) as RoutingActivationClaim[];
    const currentClaimId = RoutingService.claimDocId(routing.productId, routing.plantId);

    await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase.
        const ref = ctx.docRef(COLLECTIONS.PRODUCTION_ROUTINGS, id);
        const fresh = (await ctx.get(ref)).data() as ProductionRouting | undefined;
        if (!fresh) throw new Error('Routing not found');

        const idsToRelease = [...new Set([currentClaimId, ...claimDocs.map((c) => c.id).filter(Boolean)])];
        const releases: Array<{
          ref: ReturnType<typeof ctx.docRef>;
          doc: RoutingActivationClaim;
          remaining: RoutingActivationClaimEntry[];
        }> = [];
        for (const claimId of idsToRelease) {
          const claimRef = ctx.docRef(COLLECTIONS.ROUTING_ACTIVATION_CLAIMS, claimId);
          const claimDoc = (await ctx.get(claimRef)).data() as RoutingActivationClaim | undefined;
          if (!claimDoc) continue;
          const claims = Array.isArray(claimDoc.claims) ? claimDoc.claims : [];
          const remaining = claims.filter((c) => c.routingId !== id);
          if (claims.length === remaining.length) continue;
          releases.push({ ref: claimRef, doc: claimDoc, remaining });
        }

        // WRITE phase.
        ctx.update(ref, { status: 'archived', updatedAt: serverTimestamp() });
        for (const release of releases) {
          ctx.set(release.ref, {
            ...RoutingService.carriedCreationMeta(release.doc),
            productId: release.doc.productId,
            plantId: release.doc.plantId ?? null,
            claims: release.remaining,
          });
        }
      },
      audit: {
        action: 'ROUTING_ARCHIVED',
        resource: COLLECTIONS.PRODUCTION_ROUTINGS,
        resourceId: id,
        metadata: { productId: routing.productId, plantId: routing.plantId ?? null },
      },
    });
  }

  async cloneRouting(sourceId: string, newVersion: string): Promise<ProductionRouting> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    const source = await this.getById(sourceId);
    if (!source) throw new Error('Source routing not found');
    return this.createRouting({
      productId: source.productId,
      name: `${source.name} (copy)`,
      version: newVersion,
      steps: source.steps,
      standardMaterialCostPerUnit: source.standardMaterialCostPerUnit,
      standardLaborCostPerUnit: source.standardLaborCostPerUnit,
      standardOverheadCostPerUnit: source.standardOverheadCostPerUnit,
      plantId: source.plantId,
      effectiveFrom: source.effectiveFrom ? toDate(source.effectiveFrom) : undefined,
      effectiveTo: source.effectiveTo ? toDate(source.effectiveTo) : undefined,
      notes: `نسخة من ${source.name} إصدار ${source.version}`,
    });
  }

  private async resolveWorkCenterNames(steps: RoutingStep[]): Promise<RoutingStep[]> {
    const workCenterIds = [...new Set(steps.map((s) => s.workCenterId))];
    const workCenters = await Promise.all(
      workCenterIds.map((id) => workCenterService.getById(id)),
    );
    const wcMap = new Map(workCenters.filter(Boolean).map((wc) => [wc!.id, wc!.name]));
    return steps.map((step, i) => ({
      ...step,
      stepNumber: i + 1,
      workCenterName: wcMap.get(step.workCenterId) || '',
    }));
  }

  private calculateTotals(steps: RoutingStep[]) {
    return steps.reduce(
      (acc, step) => ({
        totalSetupTime: acc.totalSetupTime + (step.setupTimeMinutes || 0),
        totalRunTime: acc.totalRunTime + (step.runTimeMinutes || 0),
      }),
      { totalSetupTime: 0, totalRunTime: 0 },
    );
  }
}

export const routingService = new RoutingService();
