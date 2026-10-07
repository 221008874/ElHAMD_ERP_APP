import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingSettingsService } from './AccountingService';
import { COLLECTIONS } from '../constants/collections';
import type { ProductionOrder } from '../types/firebase/production_orders';
import type { ProductionRouting, RoutingStep } from '../types/firebase/production_routings';
import type { ProductionStage } from '../types/firebase/production_stages';
import type { WorkCenter } from '../types/firebase/work_centers';
import type { OverheadCostStageItem, OverheadCostResult } from '../types/firebase/overhead_costing';

/**
 * OverheadAllocationService — F3: computes manufacturing overhead for production orders.
 *
 * For each completed/started stage, resolves the work center overhead rate and computes:
 *   cost = ((actualSetupTime + actualRunTime) / 60) × overheadRate
 *
 * Falls back to routing step planned times when actual times are not recorded.
 * Work centers with overheadRate = 0 (or missing) are skipped — no overhead allocated.
 *
 * This service is standalone and testable — it does NOT depend on ProductionService.
 * ProductionService delegates to it for overhead cost computation.
 */
export class OverheadAllocationService {
  private static instance: OverheadAllocationService;

  private readonly productionOrders: BaseService<ProductionOrder>;
  private readonly routings: BaseService<ProductionRouting>;
  private readonly stages: BaseService<ProductionStage>;
  private readonly workCenters: BaseService<WorkCenter>;

  private constructor() {
    this.productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
    this.routings = new BaseService<ProductionRouting>(COLLECTIONS.PRODUCTION_ROUTINGS);
    this.stages = new BaseService<ProductionStage>(COLLECTIONS.PRODUCTION_STAGES);
    this.workCenters = new BaseService<WorkCenter>(COLLECTIONS.WORK_CENTERS);
  }

  static getInstance(): OverheadAllocationService {
    if (!OverheadAllocationService.instance) {
      OverheadAllocationService.instance = new OverheadAllocationService();
    }
    return OverheadAllocationService.instance;
  }

  /**
   * Compute manufacturing overhead cost for a production order.
   *
   * Loads the order, routing, stages, and work centers. For each stage that
   * has actual or planned times and a work center with overheadRate > 0:
   * 1. Resolve actual time from stage (actualSetupTime + actualRunTime)
   * 2. Fall back to routing step planned times when actual time is 0/missing
   * 3. Compute cost: (totalTimeMinutes / 60) × workCenter.overheadRate
   *
   * Only stages with totalTimeMinutes > 0 and overheadRate > 0 are included.
   * Skipped stages are excluded.
   */
  async computeOverheadCost(productionOrderId: string): Promise<OverheadCostResult> {
    const order = await this.productionOrders.getById(productionOrderId);
    if (!order) throw new Error('Production order not found');

    if (!order.routingId) {
      throw new Error('Production order has no routing — overhead cannot be computed');
    }

    const routing = await this.routings.getById(order.routingId);
    if (!routing) throw new Error('Routing not found');

    // Load all stages for this order
    const allStages = await this.stages.query({
      constraints: [where('productionOrderId', '==', productionOrderId)],
      orderByField: 'stepNumber',
    });

    // Include stages that are started, in_progress, completed — but not pending/skipped/failed
    const activeStages = allStages.filter(
      (s) => s.status !== 'pending' && s.status !== 'skipped' && s.status !== 'failed',
    );

    if (activeStages.length === 0) {
      return {
        productionOrderId,
        orderNumber: order.orderNumber,
        routingId: routing.id,
        routingName: routing.name,
        stages: [],
        totalOverheadCost: 0,
      };
    }

    // Load all work centers referenced by stages + routing steps
    const wcIds = [...new Set([
      ...activeStages.map((s) => s.workCenterId),
      ...routing.steps.map((s) => s.workCenterId),
    ])];
    const workCenters = await Promise.all(wcIds.map((id) => this.workCenters.getById(id)));
    const wcMap = new Map<string, WorkCenter>();
    workCenters.forEach((wc) => { if (wc) wcMap.set(wc.id, wc); });

    // Build routing step lookup by stepNumber
    const routingStepMap = new Map<number, RoutingStep>();
    routing.steps.forEach((step) => routingStepMap.set(step.stepNumber, step));

    const items: OverheadCostStageItem[] = [];

    for (const stage of activeStages) {
      const wc = wcMap.get(stage.workCenterId);
      if (!wc) continue;
      // A missing/non-numeric rate used to flow into (minutes/60) * undefined =
      // NaN, which was written straight onto order.totalOverheadCost. Fail loud
      // instead: an unconfigured rate is a configuration error, not a zero cost.
      const rate = wc.overheadRate;
      if (rate == null || typeof rate !== 'number' || !Number.isFinite(rate)) {
        throw new Error(
          `Work center ${wc.name} (${wc.code ?? wc.id}) has no usable overhead rate (resolved: ${String(rate)}) — overhead cannot be allocated. Set the rate or 0 to declare "no overhead".`,
        );
      }
      if (rate < 0) {
        throw new Error(`Work center ${wc.name} (${wc.code ?? wc.id}) has a negative overhead rate — overhead cannot be allocated.`);
      }
      if (rate === 0) continue;

      const routingStep = routingStepMap.get(stage.stepNumber);

      // Resolve time: actual time preferred, then the FROZEN planned time the
      // stage was created with, then the live routing as a last resort.
      //
      // The snapshot is what makes an order's overhead basis stable: it is written
      // onto the stage at creation, so editing an active routing afterwards cannot
      // re-price orders that are already in production. The live routing is still
      // consulted for pre-snapshot stages so those keep costing.
      const actualSetup = stage.actualSetupTimeMinutes ?? 0;
      const actualRun = stage.actualRunTimeMinutes ?? 0;
      const actualTotal = actualSetup + actualRun;

      let setupMinutes: number;
      let runMinutes: number;

      if (actualTotal > 0) {
        setupMinutes = actualSetup;
        runMinutes = actualRun;
      } else if (stage.plannedSetupTimeMinutes != null || stage.plannedRunTimeMinutes != null) {
        setupMinutes = stage.plannedSetupTimeMinutes ?? 0;
        runMinutes = stage.plannedRunTimeMinutes ?? 0;
      } else if (routingStep) {
        setupMinutes = routingStep.setupTimeMinutes;
        runMinutes = routingStep.runTimeMinutes;
      } else {
        // No actual time, no snapshot and no matching routing step — skip.
        continue;
      }

      const totalTimeMinutes = setupMinutes + runMinutes;
      if (!Number.isFinite(totalTimeMinutes) || totalTimeMinutes <= 0) continue;

      const totalCost = Math.round((totalTimeMinutes / 60) * rate * 100) / 100;
      if (!Number.isFinite(totalCost)) {
        throw new Error(
          `Stage "${stage.name}" produced a non-finite overhead cost — completion aborted rather than booking NaN to the ledger`,
        );
      }

      items.push({
        stageId: stage.id,
        stageName: stage.name,
        stepNumber: stage.stepNumber,
        workCenterId: wc.id,
        workCenterName: wc.name,
        overheadRate: rate,
        setupTimeMinutes: setupMinutes,
        runTimeMinutes: runMinutes,
        totalTimeMinutes,
        totalCost,
      });
    }

    const totalOverheadCost = Math.round(items.reduce((sum, i) => sum + i.totalCost, 0) * 100) / 100;
    if (!Number.isFinite(totalOverheadCost)) {
      throw new Error(
        `Overhead for order ${order.orderNumber} is not a finite number — completion aborted rather than booking NaN to the ledger`,
      );
    }

    return {
      productionOrderId,
      orderNumber: order.orderNumber,
      routingId: routing.id,
      routingName: routing.name,
      stages: items,
      totalOverheadCost,
    };
  }

  /**
   * Emit the OVERHEAD_ABSORPTION accounting event with enriched overhead data.
   *
   * Uses the existing OVERHEAD_ABSORPTION event type which posts:
   *   Dr WIP / Cr Manufacturing Overhead
   *
   * Enriches the event payload with the per-stage overhead cost breakdown
   * (stages array) in addition to the total amount.
   *
   * Returns the journal entry ID on success, or undefined on failure.
   */
  async emitOverheadAbsorption(costResult: OverheadCostResult): Promise<string | undefined> {
    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled || !settings.defaultWorkInProgressAccountId) return undefined;

    if (costResult.totalOverheadCost <= 0) return undefined;

    const order = await this.productionOrders.getById(costResult.productionOrderId);
    const costCenterId = (order as unknown as { costCenterId?: string })?.costCenterId;

    const journalEntryId = await accountingEventHandler.emit({
      eventType: 'OVERHEAD_ABSORPTION',
      sourceDocumentId: costResult.productionOrderId,
      sourceModule: 'production',
      description: `مصروفات صناعية لأمر ${costResult.orderNumber} - ${costResult.routingName}`,
      entryDate: new Date(),
      data: {
        orderNumber: costResult.orderNumber,
        amount: costResult.totalOverheadCost,
        costCenterId,
        stages: costResult.stages.map((s) => ({
          stageId: s.stageId,
          stageName: s.stageName,
          stepNumber: s.stepNumber,
          workCenterName: s.workCenterName,
          overheadRate: s.overheadRate,
          setupTimeMinutes: s.setupTimeMinutes,
          runTimeMinutes: s.runTimeMinutes,
          totalTimeMinutes: s.totalTimeMinutes,
          totalCost: s.totalCost,
        })),
      },
    });

    return journalEntryId ?? undefined;
  }
}

export const overheadAllocationService = OverheadAllocationService.getInstance();
