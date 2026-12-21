import { where, Timestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
import { COLLECTIONS } from '../constants/collections';
import type { ProductionRouting, ProductionRoutingCreate, ProductionRoutingUpdate, ProductionRoutingListParams } from '../types/firebase';
import type { RoutingStep } from '../types/firebase/production_routings';
import { workCenterService } from './WorkCenterService';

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
  constructor() {
    super(COLLECTIONS.PRODUCTION_ROUTINGS);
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

  async activateRouting(id: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    const routing = await this.getById(id);
    if (!routing) throw new Error('Routing not found');
    if (routing.status === 'active') throw new Error('Routing is already active');
    const actives = await this.query({ constraints: [where('productId', '==', routing.productId), where('status', '==', 'active')] });
    const conflict = (actives as ProductionRouting[]).find((eb) => {
      if ((routing.plantId ?? null) !== (eb.plantId ?? null)) return false;
      return this.routingWindowsOverlap(routing as ProductionRouting, eb);
    });
    if (conflict) {
      throw new Error(`Product already has an active routing for this plant/window (${conflict.name} v${conflict.version}). Archive it first or use a non-overlapping window/plant.`);
    }
    await this.update(id, { status: 'active' } as Partial<ProductionRouting> & Record<string, unknown>);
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

  async archiveRouting(id: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    const routing = await this.getById(id);
    if (!routing) throw new Error('Routing not found');
    await this.update(id, { status: 'archived' } as Partial<ProductionRouting> & Record<string, unknown>);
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
