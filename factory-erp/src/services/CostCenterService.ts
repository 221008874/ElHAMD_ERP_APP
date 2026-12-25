import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
import { COLLECTIONS } from '../constants/collections';
import type { CostCenter } from '../types/firebase/cost_centers';
import { isSelectableReference, referencePickerLimit, type ReferencePickerPage } from './referencePicker';

export class CostCenterService extends BaseService<CostCenter> {
  constructor() {
    super(COLLECTIONS.COST_CENTERS);
  }

  /** Guarded + audited like every other accounting master-data mutation. */
  async createCostCenter(data: Partial<CostCenter> & Record<string, unknown>, userId: string, userEmail: string): Promise<CostCenter> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    return this.createWithAudit(data, userId, userEmail);
  }

  async updateCostCenter(id: string, data: Partial<CostCenter> & Record<string, unknown>, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    return this.updateWithAudit(id, data, userId, userEmail);
  }

  /**
   * The read behind every cost-centre / department dropdown.
   *
   * `cost_centers` has NO deployed composite index at all: the
   * `(isActive, name)` entry in `firestore.indexes.json` was never deployed, so
   * the previous `where('isActive','==',true) + orderBy('name')` read failed and
   * every cost-centre dropdown rendered empty. A single-field `name` orderBy /
   * range is served by Firestore's AUTOMATIC single-field index, needs no
   * deploy, and keeps both the alphabetical order and the debounced search.
   *
   * The constraints are literal so `scripts/check-indexes.mjs` reads the real
   * shape; a unit test pins them to `referencePickerConstraints('name', …)`.
   *
   * Consequence, stated plainly: the page is the first `limit` rows by name
   * across ALL rows, so a soft-deleted or deactivated row consumes a slot and is
   * then dropped by the browser-side filter. `hasMore` reports that truthfully
   * instead of presenting the page as the whole list.
   */
  async listForPicker(options: { search?: string; limit?: number } = {}): Promise<ReferencePickerPage<CostCenter>> {
    const term = (options.search ?? '').trim();
    const constraints: QueryConstraint[] = [];
    if (term) {
      constraints.push(where('name', '>=', term), where('name', '<=', `${term}\uf8ff`));
    }
    const page = await this.queryPaginated({
      constraints,
      orderByField: 'name',
      limitCount: referencePickerLimit(options.limit),
    });
    return { data: page.data.filter(isSelectableReference), hasMore: page.hasMore };
  }
}

export const costCenterService = new CostCenterService();
