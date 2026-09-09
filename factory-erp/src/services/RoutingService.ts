import { where, type QueryConstraint } from 'firebase/firestore';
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
    const stepsWithNames = await this.resolveWorkCenterNames(data.steps);
    const totals = this.calculateTotals(stepsWithNames);
    const totalStepsTime = totals.totalSetupTime + totals.totalRunTime;

    return this.create({
      ...data,
      steps: stepsWithNames,
      totalSetupTime: totals.totalSetupTime,
      totalRunTime: totals.totalRunTime,
      totalLeadTime: totalStepsTime,
      estimatedCostPerUnit: 0,
      status: 'draft',
    } as Partial<ProductionRouting> & Record<string, unknown>);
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
    await this.update(id, { status: 'active' } as Partial<ProductionRouting> & Record<string, unknown>);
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
