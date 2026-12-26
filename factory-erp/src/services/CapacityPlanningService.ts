import {
  calculateCapacityPlan,
  getOrderWindow,
  normalizeCapacitySettings,
  parseDateOnly,
  type CapacityCalculationInput,
  type CapacityPlanningResult,
  type CapacityPlanningSettings,
  type CapacityStageLike,
} from './CapacityPlanning';
import { productionService } from './ProductionService';
import { productionStageService } from './ProductionStageService';
import { workCenterService } from './WorkCenterService';

/**
 * CapacityPlanningService — loads work centers and production orders for a
 * date range and returns planned/available/actual load per work center.
 *
 * Read-only: planning never mutates orders, stages, or work centers.
 */
export class CapacityPlanningService {
  async getCapacityPlan(settings: CapacityPlanningSettings): Promise<CapacityPlanningResult> {
    const normalized = normalizeCapacitySettings(settings);
    const [workCenters, { orders, truncated }] = await Promise.all([
      workCenterService.listWorkCenters({ limit: 500 }),
      productionService.listProductionOrdersForPlanning(),
    ]);

    const stagesByOrder = new Map<string, CapacityStageLike[]>();
    const periodStart = parseDateOnly(normalized.startDate).getTime();
    const periodEnd = parseDateOnly(normalized.endDate).getTime();
    for (const order of orders) {
      if (order.status === 'cancelled') continue;
      if (!normalized.includeCompleted && order.status === 'completed') continue;
      const window = getOrderWindow(order);
      // Stages are only fetched for orders that can contribute load; a wide
      // order book (years of history) must not cost one read per order per page view.
      if (!window || window.to < periodStart || window.from > periodEnd) continue;
      stagesByOrder.set(order.id, await productionStageService.getStagesByOrder(order.id));
    }

    const input: CapacityCalculationInput = {
      workCenters: workCenters.data,
      orders,
      stagesByOrder,
      settings: normalized,
      ordersTruncated: truncated,
    };

    return calculateCapacityPlan(input);
  }
}

export const capacityPlanningService = new CapacityPlanningService();