import { inventoryService, type InventorySummary } from './InventoryService';
import { procurementService, type ProcurementDashboardSummary } from './ProcurementService';
import { productionService, type ProductionDashboardSummary } from './ProductionService';
import { qualityService } from './QualityService';
import type { QualityDashboardSummary } from '../types/firebase/quality_metrics';
import { maintenanceService } from './MaintenanceService';
import type { MaintenanceMetrics } from '../types/firebase/maintenance';
import { mrpService } from './MrpService';

export interface MrpDashboardSummary {
  totalRuns: number;
  pendingPlannedOrders: number;
  totalShortageCost: number;
  lowStockItems: number;
}

export interface FactoryKpis {
  inventory: InventorySummary;
  procurement: ProcurementDashboardSummary;
  production: ProductionDashboardSummary;
  quality: QualityDashboardSummary;
  maintenance: MaintenanceMetrics;
  mrp: MrpDashboardSummary;
  generatedAt: Date;
}

export class AnalyticsService {
  async getFactoryKpis(): Promise<FactoryKpis> {
    const [inventory, procurement, production, quality, maintenance, mrpRaw] = await Promise.all([
      inventoryService.getStockSummary(),
      procurementService.getDashboardSummary(),
      productionService.getDashboardSummary(),
      qualityService.getDashboardSummary(),
      maintenanceService.getMetrics(),
      mrpService.getDashboardSummary(),
    ]);

    const mrp: MrpDashboardSummary = {
      totalRuns: mrpRaw.totalRuns,
      pendingPlannedOrders: mrpRaw.pendingPlannedOrders,
      totalShortageCost: mrpRaw.totalShortageCost,
      lowStockItems: mrpRaw.lowStockItems,
    };

    return {
      inventory,
      procurement,
      production,
      quality,
      maintenance,
      mrp,
      generatedAt: new Date(),
    };
  }
}

export const analyticsService = new AnalyticsService();
