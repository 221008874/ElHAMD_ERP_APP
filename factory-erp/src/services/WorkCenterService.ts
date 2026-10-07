import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
import { accountingSettingsService } from './AccountingService';
import { COLLECTIONS } from '../constants/collections';
import { codeTakenMessage, nextCode } from '../lib/codeGenerator';
import { normalizeMasterCode } from './MasterDataService';
import { resolveConfiguredBaseCurrency } from '../lib/currency';
import type { WorkCenter, WorkCenterCreate, WorkCenterUpdate, WorkCenterListParams, WorkCenterStatus } from '../types/firebase';

const WORK_CENTER_CODE_PREFIX = 'WC';
const WORK_CENTER_CODE_LABEL = 'Work center';
const WORK_CENTER_CODE_SCAN_LIMIT = 200;
const WORK_CENTER_CODE_SUGGEST_ATTEMPTS = 25;

/**
 * Money/measure guards. A work center feeds labor (costPerHour) and overhead
 * (overheadRate) allocation: a missing or non-numeric rate silently produced
 * NaN there, which propagated into order.totalLaborCost / totalOverheadCost and
 * then into the ledger. These fields are therefore written only as finite,
 * non-negative numbers — never NaN, never undefined, never negative.
 */
function requireNonNegative(label: string, value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Work center ${label} must be a finite number`);
  }
  if (value < 0) {
    throw new Error(`Work center ${label} cannot be negative`);
  }
  return value;
}

export class WorkCenterService extends BaseService<WorkCenter> {
  constructor() {
    super(COLLECTIONS.WORK_CENTERS);
  }

  async createWorkCenter(data: WorkCenterCreate): Promise<WorkCenter> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    const code = normalizeMasterCode(data.code, WORK_CENTER_CODE_LABEL);
    await this.assertCodeAvailable(code);
    const capacity = requireNonNegative('capacity', data.capacity, 0);
    const costPerHour = requireNonNegative('costPerHour', data.costPerHour, 0);
    const overheadRate = requireNonNegative('overheadRate', data.overheadRate, 0);
    const setupTimeMinutes = requireNonNegative('setupTimeMinutes', data.setupTimeMinutes, 0);
    const efficiency = requireNonNegative('efficiency', data.efficiency, 100);
    const wcData = {
      ...data,
      code,
      costCurrency: data.costCurrency || (await this.defaultCostCurrency()),
      capacity,
      capacityUnit: data.capacityUnit || 'units/hour',
      costPerHour,
      overheadRate,
      setupTimeMinutes,
      status: data.status || 'active',
      efficiency,
    };
    return this.create(wcData as Partial<WorkCenter> & Record<string, unknown>);
  }

  async updateWorkCenter(id: string, data: WorkCenterUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    const wc = await this.getById(id);
    if (!wc) throw new Error('Work center not found');
    const update: Partial<WorkCenter> & Record<string, unknown> = { ...data };
    if (data.code !== undefined) {
      const code = normalizeMasterCode(data.code, WORK_CENTER_CODE_LABEL);
      if (code !== normalizeMasterCode(wc.code, WORK_CENTER_CODE_LABEL)) {
        await this.assertCodeAvailable(code);
      }
      update.code = code;
    }
    if (data.capacity !== undefined) update.capacity = requireNonNegative('capacity', data.capacity, wc.capacity);
    if (data.costPerHour !== undefined) update.costPerHour = requireNonNegative('costPerHour', data.costPerHour, wc.costPerHour);
    if (data.overheadRate !== undefined) update.overheadRate = requireNonNegative('overheadRate', data.overheadRate, wc.overheadRate ?? 0);
    if (data.setupTimeMinutes !== undefined) update.setupTimeMinutes = requireNonNegative('setupTimeMinutes', data.setupTimeMinutes, wc.setupTimeMinutes ?? 0);
    if (data.efficiency !== undefined) update.efficiency = requireNonNegative('efficiency', data.efficiency, wc.efficiency ?? 100);
    await this.update(id, update);
  }

  private async assertCodeAvailable(code: string): Promise<void> {
    if (await this.findByExactCode(code)) {
      throw new Error(codeTakenMessage(WORK_CENTER_CODE_LABEL, code));
    }
  }

  async suggestNextCode(): Promise<string> {
    const prefix = `${WORK_CENTER_CODE_PREFIX}-`;
    const hi = String.fromCharCode(0xf8ff);
    const seeded = await this.query({
      constraints: [where('code', '>=', prefix), where('code', '<=', prefix + hi)],
      orderByField: 'code',
      orderDirection: 'desc',
      limitCount: WORK_CENTER_CODE_SCAN_LIMIT,
    });
    const seen = seeded.map((wc) => wc.code);
    let candidate = nextCode(seen, { prefix: WORK_CENTER_CODE_PREFIX });
    for (let attempt = 0; attempt < WORK_CENTER_CODE_SUGGEST_ATTEMPTS; attempt++) {
      if (!(await this.getWorkCenterByCode(candidate))) return candidate;
      seen.push(candidate);
      const bumped = nextCode(seen, { prefix: WORK_CENTER_CODE_PREFIX });
      if (bumped === candidate) return candidate;
      candidate = bumped;
    }
    return candidate;
  }

  /**
   * The accounting settings own the reporting currency for the whole system, so
   * a work center inherits it instead of defaulting to a hardcoded code.
   *
   * `''` means "not configured" — it is not replaced with a guess. A hardcoded
   * fallback here is how a work centre ended up costing in a currency the
   * company never configured, and the wrong cost then flows into every costing
   * and variance report that reads it.
   */
  private async defaultCostCurrency(): Promise<string> {
    try {
      return resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';
    } catch {
      return '';
    }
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
      // Forwarded so the page beyond the first is reachable. Omitting it made the
      // list permanently return the SAME first `limit` rows whatever page the
      // caller asked for.
      cursor: params.cursor,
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

  /**
   * Resolve a work center by code.
   *
   * Codes written through this service are normalized, but documents created
   * before that guarantee may hold any casing, so the stored value is tried
   * first and the normalized form second. Both are indexed equality reads; a
   * full collection scan is not needed to stay compatible with legacy data.
   */
  async getWorkCenterByCode(code: string): Promise<WorkCenter | null> {
    const normalizedCode = normalizeMasterCode(code, WORK_CENTER_CODE_LABEL);
    const stored = await this.findByExactCode(code.trim());
    if (stored) return stored;
    if (normalizedCode === code.trim()) return null;
    return this.findByExactCode(normalizedCode);
  }

  private async findByExactCode(value: string): Promise<WorkCenter | null> {
    const results = await this.query({
      constraints: [where('code', '==', value)],
      limitCount: 1,
    });
    return results[0] ?? null;
  }

  async updateStatus(id: string, status: WorkCenterStatus): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    await this.update(id, { status } as Partial<WorkCenter> & Record<string, unknown>);
  }

  async recordMaintenance(id: string, nextMaintenanceDate?: Date): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PRODUCTION_WRITE);
    await this.update(id, {
      lastMaintenanceDate: new Date(),
      nextMaintenanceDate: nextMaintenanceDate || null,
      status: 'active',
    } as Partial<WorkCenter> & Record<string, unknown>);
  }
}

export const workCenterService = new WorkCenterService();
