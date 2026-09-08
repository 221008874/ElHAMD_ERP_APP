import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { WorkCenter, WorkCenterCreate, WorkCenterUpdate, WorkCenterListParams, WorkCenterStatus } from '../types/firebase';

export class WorkCenterService extends BaseService<WorkCenter> {
  constructor() {
    super(COLLECTIONS.WORK_CENTERS);
  }

  async createWorkCenter(data: WorkCenterCreate): Promise<WorkCenter> {
    const wcData = {
      ...data,
      costCurrency: data.costCurrency || 'USD',
      setupTimeMinutes: data.setupTimeMinutes || 0,
      status: data.status || 'active',
      efficiency: data.efficiency || 100,
    };
    return this.create(wcData as Partial<WorkCenter> & Record<string, unknown>);
  }

  async updateWorkCenter(id: string, data: WorkCenterUpdate): Promise<void> {
    const wc = await this.getById(id);
    if (!wc) throw new Error('Work center not found');
    await this.update(id, data as Partial<WorkCenter> & Record<string, unknown>);
  }

  async listWorkCenters(params: WorkCenterListParams = {}): Promise<PaginatedResult<WorkCenter>> {
    const constraints: QueryConstraint[] = [];
    if (params.status) constraints.push(where('status', '==', params.status));
    if (params.search?.trim()) {
      const term = params.search.trim();
      // High sentinel (same convention as BaseEntityService) so the range
      // covers every string with the prefix. Single-field: no new index.
      const hi = String.fromCharCode(0xf8ff);
      constraints.push(
        where('code', '>=', term),
        where('code', '<=', term + hi),
      );
    }
    return this.queryPaginated({
      constraints,
      orderByField: 'code',
      limitCount: params.limit ?? 50,
    });
  }

  async getWorkCentersByStatus(status: WorkCenterStatus): Promise<WorkCenter[]> {
    return this.query({
      constraints: [where('status', '==', status)],
      orderByField: 'code',
    });
  }

  async getAvailableWorkCenters(): Promise<WorkCenter[]> {
    return this.query({
      constraints: [where('status', '==', 'active')],
      orderByField: 'code',
    });
  }

  async getWorkCenterByCode(code: string): Promise<WorkCenter | null> {
    const results = await this.query({
      constraints: [where('code', '==', code)],
      limitCount: 1,
    });
    return results[0] ?? null;
  }

  async updateStatus(id: string, status: WorkCenterStatus): Promise<void> {
    await this.update(id, { status } as Partial<WorkCenter> & Record<string, unknown>);
  }

  async recordMaintenance(id: string, nextMaintenanceDate?: Date): Promise<void> {
    await this.update(id, {
      lastMaintenanceDate: new Date(),
      nextMaintenanceDate: nextMaintenanceDate || null,
      status: 'active',
    } as Partial<WorkCenter> & Record<string, unknown>);
  }
}

export const workCenterService = new WorkCenterService();
