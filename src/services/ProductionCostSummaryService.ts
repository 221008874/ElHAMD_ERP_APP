import { where } from 'firebase/firestore';
import { productionService } from './ProductionService';

export interface ProductionCostSummary {
  orderCount: number;
  totalMaterialCost: number;
  totalLaborCost: number;
  totalOverheadCost: number;
  totalProductionCost: number;
  avgUnitCost: number;
  totalVariance: number;
  avgVariance: number;
}

export interface ProductionCostTrendEntry {
  month: string;
  orderCount: number;
  totalProductionCost: number;
  avgUnitCost: number;
  totalVariance: number;
}

export class ProductionCostSummaryService {
  async getCompletedOrdersCostSummary(): Promise<ProductionCostSummary> {
    const orders = await productionService.productionOrders.query({
      constraints: [where('status', '==', 'completed')],
    });

    const completedWithCosts = orders.filter(
      (o) => o.totalProductionCost != null && o.totalProductionCost > 0,
    );

    if (completedWithCosts.length === 0) {
      return {
        orderCount: 0,
        totalMaterialCost: 0,
        totalLaborCost: 0,
        totalOverheadCost: 0,
        totalProductionCost: 0,
        avgUnitCost: 0,
        totalVariance: 0,
        avgVariance: 0,
      };
    }

    let totalMaterial = 0;
    let totalLabor = 0;
    let totalOverhead = 0;
    let totalProduction = 0;
    let sumUnitCost = 0;
    let sumVariance = 0;
    let varianceCount = 0;

    for (const order of completedWithCosts) {
      totalMaterial += order.totalMaterialCost ?? 0;
      totalLabor += order.totalLaborCost ?? 0;
      totalOverhead += order.totalOverheadCost ?? 0;
      totalProduction += order.totalProductionCost ?? 0;
      sumUnitCost += order.unitCost ?? 0;

      if (order.productionVariance != null) {
        sumVariance += order.productionVariance;
        varianceCount++;
      }
    }

    return {
      orderCount: completedWithCosts.length,
      totalMaterialCost: totalMaterial,
      totalLaborCost: totalLabor,
      totalOverheadCost: totalOverhead,
      totalProductionCost: totalProduction,
      avgUnitCost: sumUnitCost / completedWithCosts.length,
      totalVariance: sumVariance,
      avgVariance: varianceCount > 0 ? sumVariance / varianceCount : 0,
    };
  }

  async getCostTrend(months: number = 6): Promise<ProductionCostTrendEntry[]> {
    const orders = await productionService.productionOrders.query({
      constraints: [where('status', '==', 'completed')],
    });

    const completedWithCosts = orders.filter(
      (o) => o.totalProductionCost != null && o.totalProductionCost > 0,
    );

    const monthMap = new Map<string, { count: number; totalCost: number; sumUnitCost: number; totalVariance: number }>();

    const now = new Date();
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthMap.set(key, { count: 0, totalCost: 0, sumUnitCost: 0, totalVariance: 0 });
    }

    for (const order of completedWithCosts) {
      const endDate = order.endDate?.toDate?.();
      if (!endDate) continue;

      const key = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, '0')}`;
      const entry = monthMap.get(key);
      if (!entry) continue;

      entry.count++;
      entry.totalCost += order.totalProductionCost ?? 0;
      entry.sumUnitCost += order.unitCost ?? 0;
      entry.totalVariance += order.productionVariance ?? 0;
    }

    const result: ProductionCostTrendEntry[] = [];
    for (const [month, data] of monthMap) {
      result.push({
        month,
        orderCount: data.count,
        totalProductionCost: data.totalCost,
        avgUnitCost: data.count > 0 ? data.sumUnitCost / data.count : 0,
        totalVariance: data.totalVariance,
      });
    }

    return result;
  }
}

export const productionCostSummaryService = new ProductionCostSummaryService();
