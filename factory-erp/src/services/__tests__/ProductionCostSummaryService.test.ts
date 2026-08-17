import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProductionCostSummaryService } from '../ProductionCostSummaryService';
import { productionService } from '../ProductionService';
import type { ProductionOrder } from '../../types/firebase/production_orders';

vi.mock('../ProductionService', () => ({
  productionService: {
    productionOrders: {
      query: vi.fn(),
    },
  },
}));

function makeOrder(overrides: Partial<ProductionOrder> = {}): ProductionOrder {
  return {
    id: overrides.id ?? 'ord-1',
    orderNumber: overrides.orderNumber ?? 'PO-001',
    productId: 'prod-1',
    bomId: 'bom-1',
    quantity: overrides.quantity ?? 100,
    producedQuantity: overrides.producedQuantity ?? 100,
    status: overrides.status ?? 'completed',
    createdBy: 'user-1',
    totalMaterialCost: overrides.totalMaterialCost ?? 1000,
    totalLaborCost: overrides.totalLaborCost ?? 500,
    totalOverheadCost: overrides.totalOverheadCost ?? 250,
    totalProductionCost: overrides.totalProductionCost ?? 1750,
    unitCost: overrides.unitCost ?? 17.5,
    expectedProductionCost: overrides.expectedProductionCost,
    productionVariance: overrides.productionVariance,
    ...overrides,
  } as ProductionOrder;
}

describe('ProductionCostSummaryService', () => {
  let service: ProductionCostSummaryService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new ProductionCostSummaryService();
  });

  describe('getCompletedOrdersCostSummary', () => {
    it('returns zeros when no completed orders', async () => {
      vi.mocked(productionService.productionOrders.query).mockResolvedValue([]);

      const result = await service.getCompletedOrdersCostSummary();

      expect(result.orderCount).toBe(0);
      expect(result.totalProductionCost).toBe(0);
      expect(result.avgUnitCost).toBe(0);
    });

    it('returns zeros when completed orders have no costs', async () => {
      vi.mocked(productionService.productionOrders.query).mockResolvedValue([
        makeOrder({ totalProductionCost: 0 }),
        makeOrder({ id: 'ord-2', totalProductionCost: undefined }),
      ]);

      const result = await service.getCompletedOrdersCostSummary();

      expect(result.orderCount).toBe(0);
      expect(result.totalProductionCost).toBe(0);
    });

    it('aggregates costs from multiple completed orders', async () => {
      vi.mocked(productionService.productionOrders.query).mockResolvedValue([
        makeOrder({
          totalMaterialCost: 1000,
          totalLaborCost: 500,
          totalOverheadCost: 250,
          totalProductionCost: 1750,
          unitCost: 17.5,
        }),
        makeOrder({
          id: 'ord-2',
          totalMaterialCost: 2000,
          totalLaborCost: 800,
          totalOverheadCost: 400,
          totalProductionCost: 3200,
          unitCost: 32.0,
        }),
      ]);

      const result = await service.getCompletedOrdersCostSummary();

      expect(result.orderCount).toBe(2);
      expect(result.totalMaterialCost).toBe(3000);
      expect(result.totalLaborCost).toBe(1300);
      expect(result.totalOverheadCost).toBe(650);
      expect(result.totalProductionCost).toBe(4950);
      expect(result.avgUnitCost).toBeCloseTo(24.75);
    });

    it('aggregates variance correctly', async () => {
      vi.mocked(productionService.productionOrders.query).mockResolvedValue([
        makeOrder({ totalProductionCost: 1750, productionVariance: -250 }),
        makeOrder({ id: 'ord-2', totalProductionCost: 3200, productionVariance: 200 }),
        makeOrder({ id: 'ord-3', totalProductionCost: 1000 }),
      ]);

      const result = await service.getCompletedOrdersCostSummary();

      expect(result.totalVariance).toBe(-50);
      expect(result.avgVariance).toBeCloseTo(-25);
    });

    it('queries for status == completed', async () => {
      vi.mocked(productionService.productionOrders.query).mockResolvedValue([]);
      await service.getCompletedOrdersCostSummary();

      expect(productionService.productionOrders.query).toHaveBeenCalledOnce();
      const call = vi.mocked(productionService.productionOrders.query).mock.calls[0];
      expect(call[0].constraints).toHaveLength(1);
    });
  });

  describe('getCostTrend', () => {
    it('returns empty trend when no completed orders', async () => {
      vi.mocked(productionService.productionOrders.query).mockResolvedValue([]);

      const result = await service.getCostTrend(3);

      expect(result).toHaveLength(3);
      expect(result.every((e) => e.orderCount === 0)).toBe(true);
    });

    it('groups orders by month', async () => {
      const now = new Date();
      const thisMonth = new Date(now.getFullYear(), now.getMonth(), 15);
      const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 10);

      const orders: ProductionOrder[] = [
        makeOrder({
          totalProductionCost: 1000,
          unitCost: 10,
          endDate: { toDate: () => thisMonth } as never,
        }),
        makeOrder({
          id: 'ord-2',
          totalProductionCost: 2000,
          unitCost: 20,
          productionVariance: -100,
          endDate: { toDate: () => thisMonth } as never,
        }),
        makeOrder({
          id: 'ord-3',
          totalProductionCost: 1500,
          unitCost: 15,
          productionVariance: 50,
          endDate: { toDate: () => lastMonth } as never,
        }),
      ];

      vi.mocked(productionService.productionOrders.query).mockResolvedValue(orders);

      const result = await service.getCostTrend(3);

      const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const lastKey = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}`;

      const thisEntry = result.find((e) => e.month === currentKey);
      expect(thisEntry).toBeDefined();
      expect(thisEntry!.orderCount).toBe(2);
      expect(thisEntry!.totalProductionCost).toBe(3000);
      expect(thisEntry!.avgUnitCost).toBe(15);
      expect(thisEntry!.totalVariance).toBe(-100);

      const lastEntry = result.find((e) => e.month === lastKey);
      expect(lastEntry).toBeDefined();
      expect(lastEntry!.orderCount).toBe(1);
      expect(lastEntry!.totalProductionCost).toBe(1500);
      expect(lastEntry!.avgUnitCost).toBe(15);
      expect(lastEntry!.totalVariance).toBe(50);
    });

    it('skips orders with null endDate', async () => {
      const orders = [
        makeOrder({ totalProductionCost: 1000, endDate: undefined }),
      ];

      vi.mocked(productionService.productionOrders.query).mockResolvedValue(orders);

      const result = await service.getCostTrend(1);
      expect(result.every((e) => e.orderCount === 0)).toBe(true);
    });
  });
});
