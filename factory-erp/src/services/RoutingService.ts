import { where, Timestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { ProductionRouting, ProductionRoutingCreate, ProductionRoutingUpdate, ProductionRoutingListParams } from '../types/firebase';
import type { RoutingStep } from '../types/firebase/production_routings';
import { workCenterService } from './WorkCenterService';

export class RoutingService extends BaseService<ProductionRouting> {
  constructor() {
    super(COLLECTIONS.PRODUCTION_ROUTINGS);
  }

  async createRouting(data: ProductionRoutingCreate): Promise<ProductionRouting> {
    if (data.effectiveFrom && data.effectiveTo && data.effectiveTo.getTime() <= data.effectiveFrom.getTime()) {
      throw new Error('Routing effectiveTo must be after effectiveFrom');
    }
    const stepsWithNames = await this.resolveWorkCenterNames(data.steps);
    const totals = this.calculateTotals(stepsWithNames);
    const totalStepsTime = totals.totalSetupTime + totals.totalRunTime;

    return this.create({
      ...data,
      effectiveFrom: data.effectiveFrom ? Timestamp.fromDate(data.effectiveFrom) : undefined,
      effectiveTo: data.effectiveTo ? Timestamp.fromDate(data.effectiveTo) : undefined,
      steps: stepsWithNames,
      totalSetupTime: totals.totalSetupTime,
      totalRunTime: totals.totalRunTime,
      totalLeadTime: totalStepsTime,
      estimatedCostPerUnit: 0,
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
    const routing = await this.getById(id);
    if (!routing) throw new Error('Routing not found');

    const updateData: Partial<ProductionRouting> & Record<string, unknown> = { ...data };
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

  async listRoutings(params: ProductionRoutingListParams & { search?: string } = {}): Promise<PaginatedResult<ProductionRouting>> {
    if (params.search?.trim()) {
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
    const routing = await this.getById(id);
    if (!routing) throw new Error('Routing not found');
    await this.update(id, { status: 'archived' } as Partial<ProductionRouting> & Record<string, unknown>);
  }

  async cloneRouting(sourceId: string, newVersion: string): Promise<ProductionRouting> {
    const source = await this.getById(sourceId);
    if (!source) throw new Error('Source routing not found');
    return this.createRouting({
      productId: source.productId,
      name: `${source.name} (copy)`,
      version: newVersion,
      steps: source.steps,
      notes: `Cloned from ${source.name} v${source.version}`,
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
