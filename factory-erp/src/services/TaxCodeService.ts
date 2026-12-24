import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
import { COLLECTIONS } from '../constants/collections';
import type { TaxCode } from '../types/firebase/tax_codes';

export class TaxCodeService extends BaseService<TaxCode> {
  constructor() {
    super(COLLECTIONS.TAX_CODES);
  }

  /**
   * Tax codes are accounting master data. `firestore.rules` already gates the
   * collection on accounting:write, but the service boundary is the other half:
   * without it a caller that never touches rules (script, test, future
   * transport) can write, and nothing is attributable. Same guard + audit as
   * every other accounting mutation.
   */
  async createTaxCode(data: Partial<TaxCode> & Record<string, unknown>, userId: string, userEmail: string): Promise<TaxCode> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    return this.createWithAudit(data, userId, userEmail);
  }

  async updateTaxCode(id: string, data: Partial<TaxCode> & Record<string, unknown>, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    return this.updateWithAudit(id, data, userId, userEmail);
  }

  async getActiveCodes(): Promise<TaxCode[]> {
    const all = await this.getAll();
    return all.filter((c) => c.isActive !== false);
  }
}

export const taxCodeService = new TaxCodeService();
