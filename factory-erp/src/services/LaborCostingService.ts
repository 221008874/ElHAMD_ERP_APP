import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingSettingsService } from './AccountingService';
import { COLLECTIONS } from '../constants/collections';
import type { ProductionOrder } from '../types/firebase/production_orders';
import type { ProductionRouting, RoutingStep } from '../types/firebase/production_routings';
import type { ProductionStage } from '../types/firebase/production_stages';
import type { WorkCenter } from '../types/firebase/work_centers';
import type { LaborCostStageItem, LaborCostResult } from '../types/firebase/labor_costing';

/**
 * LaborCostingService — F2: computes actual labor cost for production orders.
 *
 * For each completed/started stage, resolves the work center rate and computes:
 *   cost = ((actualSetupTime + actualRunTime) / 60) × costPerHour
 *
 * Falls back to routing step planned times when actual times are not recorded.
 *
 * This service is standalone and testable — it does NOT depend on ProductionService.
 * ProductionService delegates to it for labor cost computation.
 */
export class LaborCostingService {
  private static instance: LaborCostingService;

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

  static getInstance(): LaborCostingService {
    if (!LaborCostingService.instance) {
      LaborCostingService.instance = new LaborCostingService();
    }
    return LaborCostingService.instance;
  }

  /**
   * Compute labor cost for a production order.
   *
   * Loads the order, routing, stages, and work centers. For each stage that
   * has actual or planned times and a valid work center:
   * 1. Resolve actual time from stage (actualSetupTime + actualRunTime)
   * 2. Fall back to routing step planned times when actual time is 0/missing
   * 3. Compute cost: (totalTimeMinutes / 60) × workCenter.costPerHour
   *
   * Only stages with totalTimeMinutes > 0 are included in the result.
   * Skipped stages are excluded.
   */
  async computeLaborCost(productionOrderId: string): Promise<LaborCostResult> {
    const order = await this.productionOrders.getById(productionOrderId);
    if (!order) throw new Error('Production order not found');

    if (!order.routingId) {
      throw new Error('Production order has no routing — labor cost cannot be computed');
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
        totalLaborCost: 0,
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

    const items: LaborCostStageItem[] = [];

    for (const stage of activeStages) {
      const wc = wcMap.get(stage.workCenterId);
      if (!wc) continue;
      // A missing/non-numeric hourly cost used to flow into
      // (minutes/60) * undefined = NaN and land on order.totalLaborCost.
      const rate = wc.costPerHour;
      if (rate == null || typeof rate !== 'number' || !Number.isFinite(rate)) {
        throw new Error(
          `Work center ${wc.name} (${wc.code ?? wc.id}) has no usable hourly cost (resolved: ${String(rate)}) — labor cost cannot be allocated. Set the cost per hour or 0 to declare "no labor cost".`,
        );
      }
      if (rate < 0) {
        throw new Error(`Work center ${wc.name} (${wc.code ?? wc.id}) has a negative hourly cost — labor cost cannot be allocated.`);
      }
      if (rate === 0) continue;

      const routingStep = routingStepMap.get(stage.stepNumber);

      // Resolve time: actual time preferred, then the FROZEN planned time the
      // stage was created with, then the live routing as a last resort.
      //
      // The frozen snapshot is the important one. `createProductionOrder` writes
      // `plannedSetupTimeMinutes` / `plannedRunTimeMinutes` onto the stage at
      // creation precisely so the order's cost basis cannot move under it — the
      // same reason the order carries `bomSnapshot`. Reading the LIVE routing
      // instead meant any edit to an active routing silently re-priced every
      // in-flight order, including ones the operator had already approved against
      // the standard cost they could see at the time.
      //
      // The live routing is still consulted for pre-snapshot stages (written
      // before the snapshot existed), so those orders keep costing rather than
      // silently dropping to zero.
      const actualSetup = stage.actualSetupTimeMinutes ?? 0;
      const actualRun = stage.actualRunTimeMinutes ?? 0;
      const actualTotal = actualSetup + actualRun;

      let setupMinutes: number;
      let runMinutes: number;
      let timeSource: LaborCostStageItem['timeSource'];

      if (actualTotal > 0) {
        setupMinutes = actualSetup;
        runMinutes = actualRun;
        timeSource = 'actual';
      } else if (stage.plannedSetupTimeMinutes != null || stage.plannedRunTimeMinutes != null) {
        setupMinutes = stage.plannedSetupTimeMinutes ?? 0;
        runMinutes = stage.plannedRunTimeMinutes ?? 0;
        timeSource = 'routing_fallback';
      } else if (routingStep) {
        setupMinutes = routingStep.setupTimeMinutes;
        runMinutes = routingStep.runTimeMinutes;
        timeSource = 'routing_fallback';
      } else {
        // No actual time, no snapshot and no matching routing step — skip.
        continue;
      }

      const totalTimeMinutes = setupMinutes + runMinutes;
      if (!Number.isFinite(totalTimeMinutes) || totalTimeMinutes <= 0) continue;

      const totalCost = Math.round((totalTimeMinutes / 60) * rate * 100) / 100;
      if (!Number.isFinite(totalCost)) {
        throw new Error(
          `Stage "${stage.name}" produced a non-finite labor cost — completion aborted rather than booking NaN to the ledger`,
        );
      }

      items.push({
        stageId: stage.id,
        stageName: stage.name,
        stepNumber: stage.stepNumber,
        workCenterId: wc.id,
        workCenterName: wc.name,
        costPerHour: rate,
        setupTimeMinutes: setupMinutes,
        runTimeMinutes: runMinutes,
        totalTimeMinutes,
        totalCost,
        timeSource,
      });
    }

    const totalLaborCost = Math.round(items.reduce((sum, i) => sum + i.totalCost, 0) * 100) / 100;
    if (!Number.isFinite(totalLaborCost)) {
      throw new Error(
        `Labor cost for order ${order.orderNumber} is not a finite number — completion aborted rather than booking NaN to the ledger`,
      );
    }

    return {
      productionOrderId,
      orderNumber: order.orderNumber,
      routingId: routing.id,
      routingName: routing.name,
      stages: items,
      totalLaborCost,
    };
  }

  /**
   * Emit the LABOR_ABSORPTION accounting event with enriched labor data.
   *
   * Posts: Dr WIP / Cr Labor Clearing
   *
   * Enriches the event payload with the per-stage labor cost breakdown
   * (stages array) in addition to the total amount.
   *
   * Returns the journal entry ID on success, or undefined on failure.
   */
  async emitLaborAbsorption(costResult: LaborCostResult): Promise<string | undefined> {
    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled || !settings.defaultWorkInProgressAccountId) return undefined;

    if (costResult.totalLaborCost <= 0) return undefined;

    const order = await this.productionOrders.getById(costResult.productionOrderId);
    const costCenterId = (order as unknown as { costCenterId?: string })?.costCenterId;

    const journalEntryId = await accountingEventHandler.emit({
      eventType: 'LABOR_ABSORPTION',
      sourceDocumentId: costResult.productionOrderId,
      sourceModule: 'production',
      description: `تكلفة أجور العمالة لأمر ${costResult.orderNumber} - ${costResult.routingName}`,
      entryDate: new Date(),
      data: {
        orderNumber: costResult.orderNumber,
        amount: costResult.totalLaborCost,
        costCenterId,
        stages: costResult.stages.map((s) => ({
          stageId: s.stageId,
          stageName: s.stageName,
          stepNumber: s.stepNumber,
          workCenterName: s.workCenterName,
          costPerHour: s.costPerHour,
          setupTimeMinutes: s.setupTimeMinutes,
          runTimeMinutes: s.runTimeMinutes,
          totalTimeMinutes: s.totalTimeMinutes,
          totalCost: s.totalCost,
          timeSource: s.timeSource,
        })),
      },
    });

    return journalEntryId ?? undefined;
  }
}

export const laborCostingService = LaborCostingService.getInstance();
