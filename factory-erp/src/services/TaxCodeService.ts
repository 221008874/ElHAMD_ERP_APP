import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { TaxCode } from '../types/firebase/tax_codes';

export class TaxCodeService extends BaseService<TaxCode> {
  constructor() {
    super(COLLECTIONS.TAX_CODES);
  }

  async getActiveCodes(): Promise<TaxCode[]> {
    const all = await this.getAll();
    return all.filter((c) => c.isActive !== false);
  }
}

export const taxCodeService = new TaxCodeService();
