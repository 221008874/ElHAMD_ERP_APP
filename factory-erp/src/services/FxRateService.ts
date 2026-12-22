import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
import { COLLECTIONS } from '../constants/collections';
import type { FxRate } from '../types/firebase/fx_rates';

export class FxRateService extends BaseService<FxRate> {
  constructor() {
    super(COLLECTIONS.FX_RATES);
  }

  /** Guarded + audited like every other accounting master-data mutation. */
  async createFxRate(data: Partial<FxRate> & Record<string, unknown>, userId: string, userEmail: string): Promise<FxRate> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    return this.createWithAudit(data, userId, userEmail);
  }

  async updateFxRate(id: string, data: Partial<FxRate> & Record<string, unknown>, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    return this.updateWithAudit(id, data, userId, userEmail);
  }

  async getRate(baseCurrency: string, targetCurrency: string, asOf: Date = new Date()): Promise<number | null> {
    if (baseCurrency === targetCurrency) return 1;
    const rates = await this.query({
      constraints: [where('baseCurrency', '==', baseCurrency), where('targetCurrency', '==', targetCurrency)],
      orderByField: 'effectiveDate',
      orderDirection: 'desc',
    });
    // Find most recent rate effective on or before asOf
    for (const r of rates) {
      const eff = (r.effectiveDate as unknown as { toDate?: () => Date })?.toDate?.() ?? (r.effectiveDate as unknown as Date);
      const effTime = eff instanceof Date ? eff.getTime() : new Date(eff as unknown as string).getTime();
      if (effTime <= asOf.getTime()) return r.rate;
    }
    // No rate was effective yet at `asOf`: return null. The query is ordered
    // `effectiveDate DESC`, so `rates[0]` is the NEWEST rate -- returning it
    // would apply a rate from the future to a historical document. Callers
    // that need a conversion must decide what an absent rate means (see
    // AccountingReportService's inverse-rate fallback); silently using a
    // future rate is the one option that is always wrong.
    return null;
  }

  async convert(amount: number, baseCurrency: string, targetCurrency: string, asOf?: Date): Promise<number> {
    const rate = await this.getRate(baseCurrency, targetCurrency, asOf);
    if (rate == null) throw new Error(`No FX rate found for ${baseCurrency}→${targetCurrency}`);
    return amount * rate;
  }
}

export const fxRateService = new FxRateService();
