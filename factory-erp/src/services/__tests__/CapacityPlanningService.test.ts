import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Timestamp } from 'firebase/firestore';
import type { WorkCenter } from '../../types/firebase/work_centers';

vi.mock('firebase/firestore', () => ({}));
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const mocks = vi.hoisted(() => ({
  listWorkCenters: vi.fn(),
  listOrders: vi.fn(),
  getStages: vi.fn(),
}));

vi.mock('../WorkCenterService', () => ({
  workCenterService: { listWorkCenters: mocks.listWorkCenters },
}));
vi.mock('../ProductionService', () => ({
  productionService: { listProductionOrdersForPlanning: mocks.listOrders },
}));
vi.mock('../ProductionStageService', () => ({
  productionStageService: { getStagesByOrder: mocks.getStages },
}));

import { capacityPlanningService } from '../CapacityPlanningService';

function workCenter(overrides: Partial<WorkCenter> & Pick<WorkCenter, 'id' | 'code' | 'name' | 'status'>): WorkCenter {
  return {
    capacity: 100,
    capacityUnit: 'units/hour',
    costPerHour: 10,
    overheadRate: 0,
    costCurrency: 'EGP',
    setupTimeMinutes: 0,
    createdAt: {} as Timestamp,
    updatedAt: {} as Timestamp,
    ...overrides,
  } as WorkCenter;
}

function ts(iso: string): { toDate: () => Date } {
  return { toDate: () => new Date(iso) };
}

describe('CapacityPlanningService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('returns a plan from work centers, orders and their stages', async () => {
    mocks.listWorkCenters.mockResolvedValue({
      data: [
        workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' }),
        workCenter({ id: 'wc-2', code: 'WC-2', name: 'Assembly', status: 'active' }),
      ],
      hasMore: false,
    });
    mocks.listOrders.mockResolvedValue({
      orders: [
        {
          id: 'order-1',
          orderNumber: 'PO-001',
          status: 'approved',
          startDate: ts('2026-01-05T00:00:00Z'),
          endDate: ts('2026-01-06T00:00:00Z'),
        },
        {
          id: 'order-2',
          orderNumber: 'PO-002',
          status: 'pending',
          startDate: ts('2026-03-01T00:00:00Z'),
          endDate: ts('2026-03-02T00:00:00Z'),
        },
      ],
      truncated: false,
    });
    mocks.getStages.mockImplementation(async (orderId: string) => (
      orderId === 'order-1'
        ? [
            { workCenterId: 'wc-1', plannedSetupTimeMinutes: 120, plannedRunTimeMinutes: 60 },
            { workCenterId: 'wc-2', plannedSetupTimeMinutes: 30, plannedRunTimeMinutes: 30 },
          ]
        : [{ workCenterId: 'wc-1', plannedSetupTimeMinutes: 9999 }]
    ));

    const result = await capacityPlanningService.getCapacityPlan({
      startDate: '2026-01-05',
      endDate: '2026-01-06',
      workingHoursPerDay: 8,
      workingDaysPerWeek: 5,
    });

    expect(mocks.listWorkCenters).toHaveBeenCalledWith({ limit: 500 });
    expect(mocks.listOrders).toHaveBeenCalledTimes(1);
    expect(mocks.getStages).toHaveBeenCalledWith('order-1');
    expect(mocks.getStages).not.toHaveBeenCalledWith('order-2');
    expect(result.orders).toHaveLength(1);
    expect(result.totalPlannedHours).toBe(4);
    expect(result.workCenters.find((row) => row.workCenter.id === 'wc-1')!.plannedHours).toBe(3);
    expect(result.workCenters.find((row) => row.workCenter.id === 'wc-2')!.plannedHours).toBe(1);
    expect(result.ordersTruncated).toBe(false);
  });

  test('surfaces the order-fetch cap instead of silently under-reporting', async () => {
    mocks.listWorkCenters.mockResolvedValue({
      data: [workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' })],
      hasMore: false,
    });
    mocks.listOrders.mockResolvedValue({
      orders: [{
        id: 'order-1',
        orderNumber: 'PO-001',
        status: 'pending',
        startDate: ts('2026-01-05T00:00:00Z'),
        endDate: ts('2026-01-06T00:00:00Z'),
      }],
      truncated: true,
    });
    mocks.getStages.mockResolvedValue([]);

    const result = await capacityPlanningService.getCapacityPlan({
      startDate: '2026-01-05',
      endDate: '2026-01-06',
    });

    expect(result.ordersTruncated).toBe(true);
  });

  test('does not read anything when the period is invalid', async () => {
    await expect(capacityPlanningService.getCapacityPlan({
      startDate: '2026-01-06',
      endDate: '2026-01-05',
    })).rejects.toThrow('End date');

    expect(mocks.listWorkCenters).not.toHaveBeenCalled();
    expect(mocks.listOrders).not.toHaveBeenCalled();
  });
});