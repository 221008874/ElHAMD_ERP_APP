import { describe, expect, test } from 'vitest';
import type { Timestamp } from 'firebase/firestore';
import type { WorkCenter } from '../../types/firebase/work_centers';
import type { ProductionOrderLike } from '../CapacityPlanning';
import {
  calculateCapacityPlan,
  getWorkingDaysInRange,
  normalizeCapacitySettings,
  parseDateOnly,
} from '../CapacityPlanning';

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

function order(overrides: Partial<ProductionOrderLike> & Pick<ProductionOrderLike, 'id' | 'orderNumber'>): ProductionOrderLike {
  return { status: 'pending', ...overrides };
}

function ts(iso: string): { toDate: () => Date } {
  return { toDate: () => new Date(iso) };
}

function stage(
  workCenterId: string,
  plannedMinutes: number,
  actualMinutes = 0,
): {
  workCenterId: string;
  plannedSetupTimeMinutes: number;
  plannedRunTimeMinutes: number;
  actualSetupTimeMinutes: number;
  actualRunTimeMinutes: number;
} {
  return {
    workCenterId,
    plannedSetupTimeMinutes: plannedMinutes,
    plannedRunTimeMinutes: 0,
    actualSetupTimeMinutes: actualMinutes,
    actualRunTimeMinutes: 0,
  };
}

const baseSettings = {
  startDate: '2026-01-05',
  endDate: '2026-01-06',
  workingHoursPerDay: 8,
  workingDaysPerWeek: 5,
  includeCompleted: true,
  workCenterIds: [],
};

function plan(input: {
  workCenters: WorkCenter[];
  orders: ProductionOrderLike[];
  stagesByOrder: Map<string, ReturnType<typeof stage>[]>;
  settings?: Partial<typeof baseSettings>;
}) {
  return calculateCapacityPlan({
    workCenters: input.workCenters,
    orders: input.orders,
    stagesByOrder: input.stagesByOrder,
    settings: { ...baseSettings, ...input.settings },
  });
}

describe('parseDateOnly / working days', () => {
  test('parses YYYY-MM-DD as a UTC midnight', () => {
    expect(parseDateOnly('2026-01-05').toISOString()).toBe('2026-01-05T00:00:00.000Z');
  });

  test('rejects malformed and impossible dates', () => {
    expect(() => parseDateOnly('05/01/2026')).toThrow('YYYY-MM-DD');
    expect(() => parseDateOnly('2026-02-30')).toThrow('Invalid calendar date');
  });

  test('counts weekdays per the configured week', () => {
    const start = parseDateOnly('2026-01-03'); // Saturday
    const end = parseDateOnly('2026-01-05'); // Monday
    expect(getWorkingDaysInRange(start, end, 5)).toBe(1);
    expect(getWorkingDaysInRange(start, end, 6)).toBe(2);
    expect(getWorkingDaysInRange(start, end, 7)).toBe(3);
  });
});

describe('calculateCapacityPlan', () => {
  test('compares planned stage minutes with available hours per work center', () => {
    const workCenters = [
      workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active', efficiency: 100 }),
      workCenter({ id: 'wc-2', code: 'WC-2', name: 'Assembly', status: 'maintenance' }),
    ];
    const orders = [
      order({
        id: 'order-1',
        orderNumber: 'PO-001',
        startDate: ts('2026-01-05T00:00:00Z'),
        endDate: ts('2026-01-06T00:00:00Z'),
      }),
    ];
    const stagesByOrder = new Map([
      ['order-1', [
        stage('wc-1', 360), // 6h
        stage('wc-2', 60), // 1h on a maintenance center
      ]],
    ]);

    const result = plan({ workCenters, orders, stagesByOrder });

    expect(result.workingDays).toBe(2);
    expect(result.totalPlannedHours).toBe(7);
    expect(result.totalAvailableHours).toBe(16);
    expect(result.overallUtilizationPercent).toBeCloseTo(43.8, 5);

    const press = result.workCenters.find((row) => row.workCenter.id === 'wc-1')!;
    expect(press.plannedHours).toBe(6);
    expect(press.availableHours).toBe(16);
    expect(press.utilizationPercent).toBeCloseTo(37.5, 5);
    expect(press.overloaded).toBe(false);

    const assembly = result.workCenters.find((row) => row.workCenter.id === 'wc-2')!;
    expect(assembly.plannedHours).toBe(1);
    expect(assembly.availableHours).toBe(0);
    expect(assembly.utilizationPercent).toBe(100);
    expect(assembly.overloaded).toBe(true);
    expect(assembly.overloadHours).toBe(1);
    expect(result.overloadedWorkCenterIds).toEqual(['wc-2']);
  });

  test('reports actual stage time alongside planned time', () => {
    const workCenters = [workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' })];
    const orders = [
      order({
        id: 'order-1',
        orderNumber: 'PO-002',
        startDate: ts('2026-01-05T00:00:00Z'),
        endDate: ts('2026-01-05T23:59:59Z'),
      }),
    ];
    const stagesByOrder = new Map([['order-1', [stage('wc-1', 120, 180)]]]);

    const result = plan({ workCenters, orders, stagesByOrder });

    expect(result.orders[0].plannedHours).toBe(2);
    expect(result.orders[0].actualHours).toBe(3);
    expect(result.totalPlannedHours).toBe(2);
    expect(result.totalActualHours).toBe(3);
  });

  test('skips orders outside the period and cancelled orders', () => {
    const workCenters = [workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' })];
    const orders = [
      order({
        id: 'outside',
        orderNumber: 'PO-OUT',
        startDate: ts('2026-02-01T00:00:00Z'),
        endDate: ts('2026-02-02T00:00:00Z'),
      }),
      order({
        id: 'cancelled',
        orderNumber: 'PO-CAN',
        status: 'cancelled',
        startDate: ts('2026-01-05T00:00:00Z'),
        endDate: ts('2026-01-06T00:00:00Z'),
      }),
      order({
        id: 'inside',
        orderNumber: 'PO-IN',
        startDate: ts('2026-01-05T00:00:00Z'),
        endDate: ts('2026-01-05T12:00:00Z'),
      }),
    ];
    const stagesByOrder = new Map([
      ['outside', [stage('wc-1', 999)]],
      ['cancelled', [stage('wc-1', 999)]],
      ['inside', [stage('wc-1', 60)]],
    ]);

    const result = plan({ workCenters, orders, stagesByOrder });

    expect(result.orders.map((entry) => entry.order.id)).toEqual(['inside']);
    expect(result.totalPlannedHours).toBe(1);
  });

  test('honours includeCompleted', () => {
    const workCenters = [workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' })];
    const orders = [
      order({
        id: 'done',
        orderNumber: 'PO-DONE',
        status: 'completed',
        startDate: ts('2026-01-05T00:00:00Z'),
        endDate: ts('2026-01-06T00:00:00Z'),
      }),
    ];
    const stagesByOrder = new Map([['done', [stage('wc-1', 120)]]]);

    expect(plan({ workCenters, orders, stagesByOrder, settings: { includeCompleted: false } }).orders).toHaveLength(0);
    expect(plan({ workCenters, orders, stagesByOrder, settings: { includeCompleted: true } }).orders).toHaveLength(1);
  });

  test('skips orders with no usable window', () => {
    const workCenters = [workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' })];
    const orders = [order({ id: 'nodates', orderNumber: 'PO-NODATE' })];
    const stagesByOrder = new Map([['nodates', [stage('wc-1', 999)]]]);

    expect(plan({ workCenters, orders, stagesByOrder }).orders).toHaveLength(0);
  });

  test('falls back to a single date boundary', () => {
    const workCenters = [workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' })];
    const orders = [
      order({
        id: 'endonly',
        orderNumber: 'PO-END',
        endDate: ts('2026-01-05T12:00:00Z'),
      }),
      order({
        id: 'startonly',
        orderNumber: 'PO-START',
        startDate: ts('2026-01-06T12:00:00Z'),
      }),
    ];
    const stagesByOrder = new Map([
      ['endonly', [stage('wc-1', 60)]],
      ['startonly', [stage('wc-1', 60)]],
    ]);

    const result = plan({ workCenters, orders, stagesByOrder });
    expect(result.orders.map((entry) => entry.order.id)).toEqual(['endonly']);
  });

  test('filters work centers and their load when a selection is given', () => {
    const workCenters = [
      workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' }),
      workCenter({ id: 'wc-2', code: 'WC-2', name: 'Assembly', status: 'active' }),
    ];
    const orders = [
      order({
        id: 'order-1',
        orderNumber: 'PO-003',
        startDate: ts('2026-01-05T00:00:00Z'),
        endDate: ts('2026-01-06T00:00:00Z'),
      }),
    ];
    const stagesByOrder = new Map([['order-1', [stage('wc-1', 60), stage('wc-2', 600)]]]);

    const result = plan({ workCenters, orders, stagesByOrder, settings: { workCenterIds: ['wc-1'] } });

    expect(result.workCenters.map((row) => row.workCenter.id)).toEqual(['wc-1']);
    expect(result.totalPlannedHours).toBe(1);
    expect(result.orders[0].plannedHours).toBe(1);
    expect(result.orders[0].byWorkCenter.map((entry) => entry.workCenterId)).toEqual(['wc-1']);
  });

  test('flags orders beyond the fetch cap without hiding the cap', () => {
    const workCenters = [workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' })];
    const orders = [
      order({
        id: 'order-1',
        orderNumber: 'PO-004',
        startDate: ts('2026-01-05T00:00:00Z'),
        endDate: ts('2026-01-06T00:00:00Z'),
      }),
    ];
    const stagesByOrder = new Map([['order-1', [stage('wc-1', 60)]]]);

    const result = plan({ workCenters, orders, stagesByOrder, settings: { workCenterIds: [] } });
    expect(result.ordersTruncated).toBe(false);

    const truncated = calculateCapacityPlan({
      workCenters,
      orders,
      stagesByOrder,
      settings: baseSettings,
      ordersTruncated: true,
    });
    expect(truncated.ordersTruncated).toBe(true);
  });

  test('rejects invalid settings', () => {
    const workCenters = [workCenter({ id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' })];
    const orders: ProductionOrderLike[] = [];
    const stagesByOrder = new Map<string, ReturnType<typeof stage>[]>();

    expect(() => plan({ workCenters, orders, stagesByOrder, settings: { startDate: '2026-01-06', endDate: '2026-01-05' } })).toThrow('End date');
    expect(() => plan({ workCenters, orders, stagesByOrder, settings: { workingHoursPerDay: 0 } })).toThrow('Working hours');
    expect(() => plan({ workCenters, orders, stagesByOrder, settings: { workingDaysPerWeek: 4 } })).toThrow('Working days');
    expect(() => plan({ workCenters, orders, stagesByOrder, settings: { startDate: 'not-a-date' } })).toThrow('YYYY-MM-DD');
  });

  test('normalizes defaults without mutating the input', () => {
    const normalized = normalizeCapacitySettings({ startDate: '2026-01-05', endDate: '2026-01-06' });
    expect(normalized.workingHoursPerDay).toBe(8);
    expect(normalized.workingDaysPerWeek).toBe(5);
    expect(normalized.includeCompleted).toBe(true);
    expect(normalized.workCenterIds).toEqual([]);
  });
});