import { BaseService } from './BaseService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingSettingsService } from './AccountingService';
import { COLLECTIONS } from '../constants/collections';
import type { ProductionOrder } from '../types/firebase/production_orders';
import type { ProductionVarianceResult } from '../types/firebase/production_variance';

/**
 * ProductionVarianceService — F5: computes production cost variance.
 *
 * Compares actual costs (F1 material + F2 labor + F3 overhead) against
 * expected costs (standard costs snapshotted from the routing at order creation).
 *
 *   variance = actualProductionCost − expectedProductionCost
 *
 * Positive variance (unfavorable): actual > expected (cost overrun).
 * Negative variance (favorable): actual < expected (cost underrun).
 *
 * Emits PRODUCTION_VARIANCE accounting event to adjust FG from actual to standard:
 *   Unfavorable: Dr Production Variance / Cr Finished Goods
 *   Favorable:   Dr Finished Goods / Cr Production Variance
 *
 * This service is standalone and testable — it does NOT depend on ProductionService.
 */
export class ProductionVarianceService {
  private static instance: ProductionVarianceService;

  private readonly productionOrders: BaseService<ProductionOrder>;

  private constructor() {
    this.productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
  }

  static getInstance(): ProductionVarianceService {
    if (!ProductionVarianceService.instance) {
      ProductionVarianceService.instance = new ProductionVarianceService();
    }
    return ProductionVarianceService.instance;
  }

  /**
   * Compute production variance for a (possibly partially completed) order.
   *
   * Reads actual costs (totalMaterialCost, totalLaborCost, totalOverheadCost)
   * and expected costs (expectedMaterialCost, expectedLaborCost, expectedOverheadCost)
   * from the production order document.
   *
   * `cumulativeActuals` carries the costs as they stand AFTER the current
   * completion. `progressRatio` is the matching cumulative produced/ordered
   * ratio, and it is what keeps the two sides comparable on a partial
   * completion: `expectedProductionCost` is snapshotted for the WHOLE ordered
   * quantity, so comparing a half-built order's cumulative actual against it
   * would report roughly -50% of the standard cost as a favourable variance and
   * post that to the ledger before the order is half finished. Rating the
   * expected side to the same progress makes the result the order's true
   * running variance, so each completion posts exactly its own share and the
   * parts sum to the whole.
   *
   * `progressRatio` is optional and defaults to 1 (no pro-rating), so a caller
   * that only wants the whole-order comparison keeps the plain arithmetic.
   *
   * Returns null if expected costs are not set (no routing with standard costs).
   */
  async computeProductionVariance(
    productionOrderId: string,
    cumulativeActuals?: { materialCost: number; laborCost: number; overheadCost: number; progressRatio?: number },
  ): Promise<ProductionVarianceResult | null> {
    const order = await this.productionOrders.getById(productionOrderId);
    if (!order) throw new Error('Production order not found');

    // Expected costs must be set (snapshotted from routing at creation)
    if (order.expectedProductionCost == null) return null;

    const actualMaterialCost = cumulativeActuals?.materialCost ?? order.totalMaterialCost ?? 0;
    const actualLaborCost = cumulativeActuals?.laborCost ?? order.totalLaborCost ?? 0;
    const actualOverheadCost = cumulativeActuals?.overheadCost ?? order.totalOverheadCost ?? 0;
    const actualTotalCost = actualMaterialCost + actualLaborCost + actualOverheadCost;

    const ratio = Math.min(1, Math.max(0, cumulativeActuals?.progressRatio ?? 1));
    const rate = (full: number | undefined): number => Math.round((full ?? 0) * ratio * 100) / 100;
    const expectedMaterialCost = rate(order.expectedMaterialCost);
    const expectedLaborCost = rate(order.expectedLaborCost);
    const expectedOverheadCost = rate(order.expectedOverheadCost);
    const expectedTotalCost = Math.round(order.expectedProductionCost * ratio * 100) / 100;

    const variance = Math.round((actualTotalCost - expectedTotalCost) * 100) / 100;

    return {
      productionOrderId,
      orderNumber: order.orderNumber,
      actualMaterialCost,
      actualLaborCost,
      actualOverheadCost,
      actualTotalCost,
      expectedMaterialCost,
      expectedLaborCost,
      expectedOverheadCost,
      expectedTotalCost,
      variance,
      absVariance: Math.abs(variance),
      direction: variance >= 0 ? 'unfavorable' : 'favorable',
    };
  }

  /**
   * Emit the PRODUCTION_VARIANCE accounting event.
   *
   * Posts:
   *   Unfavorable (variance > 0): Dr Production Variance / Cr Finished Goods
   *   Favorable (variance < 0):   Dr Finished Goods / Cr Production Variance
   *
   * Skips if variance is zero or autoPost is disabled.
   * Returns the journal entry ID on success, or undefined on failure.
   */
  async emitProductionVariance(result: ProductionVarianceResult): Promise<string | undefined> {
    if (result.variance === 0) return undefined;

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled || !settings.defaultProductionVarianceAccountId) return undefined;

    const order = await this.productionOrders.getById(result.productionOrderId);
    const costCenterId = (order as unknown as { costCenterId?: string })?.costCenterId;

    const journalEntryId = await accountingEventHandler.emit({
      eventType: 'PRODUCTION_VARIANCE',
      sourceDocumentId: result.productionOrderId,
      sourceModule: 'production',
      description: `انحراف إنتاج لأمر ${result.orderNumber} — ${result.direction} ${result.absVariance.toFixed(2)}`,
      entryDate: new Date(),
      data: {
        orderNumber: result.orderNumber,
        amount: result.variance,
        costCenterId,
        actualTotalCost: result.actualTotalCost,
        expectedTotalCost: result.expectedTotalCost,
        direction: result.direction,
      },
    });

    return journalEntryId ?? undefined;
  }
}

export const productionVarianceService = ProductionVarianceService.getInstance();
