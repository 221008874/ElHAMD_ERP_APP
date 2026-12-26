/**
 * CapacityPlanning — pure load/capacity calculation.
 *
 * No Firestore, no React: every input is plain data, so the arithmetic can be
 * tested without an emulator. The service layer only fetches and wires data.
 *
 * MODEL
 * -----
 * A production order is a window (startDate..endDate). If that window overlaps
 * the planning period, the order's stage minutes count in full for the period —
 * the plan is per-period load, not a per-day Gantt. Splitting an order across
 * days would need per-operation start/end timestamps the stage document does
 * not carry, and would invent schedule precision the data does not have.
 *
 * Planned stage time is the primary load signal. Actual times are reported
 * alongside when they exist, but planned time is what compares against
 * available capacity.
 */

export interface CapacityPlanningSettings {
  /** YYYY-MM-DD, inclusive. */
  startDate: string;
  /** YYYY-MM-DD, inclusive. */
  endDate: string;
  /** Working hours per working day. Defaults to 8. */
  workingHoursPerDay?: number;
  /** 5 = Mon-Fri, 6 = Mon-Sat, 7 = every day. Defaults to 5. */
  workingDaysPerWeek?: number;
  /** Include completed orders whose window overlaps the period. Defaults to true. */
  includeCompleted?: boolean;
  /** Restrict the plan to these work centers. Empty/omitted = all. */
  workCenterIds?: string[];
}

const DEFAULT_WORKING_HOURS_PER_DAY = 8;
const DEFAULT_WORKING_DAYS_PER_WEEK = 5;

import type { WorkCenter } from '../types/firebase/work_centers';

export interface CapacityWorkCenterLoad {
  workCenterId: string;
  plannedHours: number;
  actualHours: number;
  orderCount?: number;
}

export interface CapacityOrderLoad {
  order: ProductionOrderLike;
  plannedHours: number;
  actualHours: number;
  byWorkCenter: CapacityWorkCenterLoad[];
}

/** Structural subset of ProductionOrder used by the calculator. */
export interface ProductionOrderLike {
  id: string;
  orderNumber: string;
  status: string;
  startDate?: unknown;
  endDate?: unknown;
  createdAt?: unknown;
}

export interface CapacityWorkCenterRow {
  workCenter: WorkCenter;
  plannedHours: number;
  actualHours: number;
  availableHours: number;
  utilizationPercent: number;
  overloadHours: number;
  overloaded: boolean;
  orderCount: number;
  workingDays: number;
}

export interface CapacityPlanningResult {
  startDate: string;
  endDate: string;
  workingHoursPerDay: number;
  workingDaysPerWeek: number;
  includeCompleted: boolean;
  workingDays: number;
  totalPlannedHours: number;
  totalActualHours: number;
  totalAvailableHours: number;
  overallUtilizationPercent: number;
  overloadedWorkCenterIds: string[];
  orders: CapacityOrderLoad[];
  workCenters: CapacityWorkCenterRow[];
  /** True when the order fetch hit its cap and later orders were not read. */
  ordersTruncated: boolean;
  generatedAt: string;
}

export interface CapacityStageLike {
  workCenterId: string;
  plannedSetupTimeMinutes?: number;
  plannedRunTimeMinutes?: number;
  actualSetupTimeMinutes?: number;
  actualRunTimeMinutes?: number;
}

export interface CapacityCalculationInput {
  workCenters: WorkCenter[];
  orders: ProductionOrderLike[];
  stagesByOrder: Map<string, CapacityStageLike[]>;
  settings: CapacityPlanningSettings;
  ordersTruncated?: boolean;
}

const MS_PER_DAY = 86_400_000;

export function parseDateOnly(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error('Invalid date. Expected YYYY-MM-DD.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) {
    throw new Error('Invalid calendar date.');
  }
  return date;
}

export function normalizeCapacitySettings(settings: CapacityPlanningSettings): Required<CapacityPlanningSettings> {
  if (!settings?.startDate || !settings?.endDate) {
    throw new Error('Start and end dates are required for capacity planning.');
  }
  const startDate = parseDateOnly(settings.startDate);
  const endDate = parseDateOnly(settings.endDate);
  if (endDate.getTime() < startDate.getTime()) {
    throw new Error('End date must be on or after start date.');
  }
  const workingHoursPerDay = settings.workingHoursPerDay ?? DEFAULT_WORKING_HOURS_PER_DAY;
  if (typeof workingHoursPerDay !== 'number' || !Number.isFinite(workingHoursPerDay) || workingHoursPerDay <= 0) {
    throw new Error('Working hours per day must be a positive finite number.');
  }
  const workingDaysPerWeek = settings.workingDaysPerWeek ?? DEFAULT_WORKING_DAYS_PER_WEEK;
  if (workingDaysPerWeek !== 5 && workingDaysPerWeek !== 6 && workingDaysPerWeek !== 7) {
    throw new Error('Working days per week must be 5, 6, or 7.');
  }
  const workCenterIds = settings.workCenterIds ?? [];
  return {
    startDate: settings.startDate,
    endDate: settings.endDate,
    workingHoursPerDay,
    workingDaysPerWeek,
    includeCompleted: settings.includeCompleted ?? true,
    workCenterIds: Array.isArray(workCenterIds) ? workCenterIds : [],
  };
}

export function getWorkingDaysInRange(startDate: Date, endDate: Date, workingDaysPerWeek: number): number {
  let count = 0;
  for (let t = startDate.getTime(); t <= endDate.getTime(); t += MS_PER_DAY) {
    const day = new Date(t);
    const weekday = day.getUTCDay();
    const isWorking = workingDaysPerWeek === 7
      ? true
      : workingDaysPerWeek === 6
        ? weekday >= 1 && weekday <= 6
        : weekday >= 1 && weekday <= 5;
    if (isWorking) count += 1;
  }
  return count;
}

export function toMillis(value: unknown): number {
  if (!value) return NaN;
  if (value instanceof Date) return value.getTime();
  const withToDate = value as { toDate?: () => Date };
  if (typeof withToDate.toDate === 'function') return withToDate.toDate().getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return NaN;
}

export function getOrderWindow(order: ProductionOrderLike): { from: number; to: number } | null {
  const start = toMillis(order.startDate);
  const end = toMillis(order.endDate);
  const createdAt = toMillis(order.createdAt);
  if (!Number.isFinite(start) && !Number.isFinite(end) && !Number.isFinite(createdAt)) return null;
  // An order missing one boundary still has a usable window; fall back to the
  // other end so legacy rows are not silently dropped from load planning.
  const from = Number.isFinite(start) ? start : end;
  const to = Number.isFinite(end) ? end : start;
  return { from, to: Math.max(from, to) };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function utilizationPercent(plannedHours: number, availableHours: number): number {
  if (availableHours > 0) return round1((plannedHours / availableHours) * 100);
  // No available capacity: any planned load is a full overload, but Infinity
  // cannot be rendered/exported, so report the 100% ceiling with overloaded=true.
  return plannedHours > 0 ? 100 : 0;
}

export function calculateCapacityPlan(input: CapacityCalculationInput): CapacityPlanningResult {
  const settings = normalizeCapacitySettings(input.settings);
  const start = parseDateOnly(settings.startDate);
  const end = parseDateOnly(settings.endDate);
  const periodStartMs = start.getTime();
  const periodEndMs = end.getTime();
  const workingDays = getWorkingDaysInRange(start, end, settings.workingDaysPerWeek);
  const selectedWorkCenters = settings.workCenterIds.length > 0 ? new Set(settings.workCenterIds) : null;

  const aggregates = new Map<string, { plannedMinutes: number; actualMinutes: number; orderIds: Set<string> }>();
  for (const workCenter of input.workCenters) {
    aggregates.set(workCenter.id, { plannedMinutes: 0, actualMinutes: 0, orderIds: new Set() });
  }

  const orders: CapacityOrderLoad[] = [];
  for (const order of input.orders) {
    if (order.status === 'cancelled') continue;
    if (!settings.includeCompleted && order.status === 'completed') continue;
    const window = getOrderWindow(order);
    if (!window) continue;
    if (window.to < periodStartMs || window.from > periodEndMs) continue;

    const stages = input.stagesByOrder.get(order.id) ?? [];
    const perWorkCenter = new Map<string, { plannedMinutes: number; actualMinutes: number }>();
    for (const stage of stages) {
      const plannedMinutes = (stage.plannedSetupTimeMinutes ?? 0) + (stage.plannedRunTimeMinutes ?? 0);
      const actualMinutes = (stage.actualSetupTimeMinutes ?? 0) + (stage.actualRunTimeMinutes ?? 0);
      if (plannedMinutes <= 0 && actualMinutes <= 0) continue;
      const entry = perWorkCenter.get(stage.workCenterId) ?? { plannedMinutes: 0, actualMinutes: 0 };
      entry.plannedMinutes += plannedMinutes;
      entry.actualMinutes += actualMinutes;
      perWorkCenter.set(stage.workCenterId, entry);
    }

    const filtered = selectedWorkCenters
      ? [...perWorkCenter.entries()].filter(([workCenterId]) => selectedWorkCenters.has(workCenterId))
      : [...perWorkCenter.entries()];
    const plannedMinutes = filtered.reduce((sum, [, entry]) => sum + entry.plannedMinutes, 0);
    const actualMinutes = filtered.reduce((sum, [, entry]) => sum + entry.actualMinutes, 0);
    if (plannedMinutes <= 0 && actualMinutes <= 0) continue;

    orders.push({
      order,
      plannedHours: round2(plannedMinutes / 60),
      actualHours: round2(actualMinutes / 60),
      byWorkCenter: filtered.map(([workCenterId, entry]) => ({
        workCenterId,
        plannedHours: round2(entry.plannedMinutes / 60),
        actualHours: round2(entry.actualMinutes / 60),
      })),
    });

    for (const [workCenterId, entry] of filtered) {
      const aggregate = aggregates.get(workCenterId);
      if (!aggregate) continue;
      aggregate.plannedMinutes += entry.plannedMinutes;
      aggregate.actualMinutes += entry.actualMinutes;
      aggregate.orderIds.add(order.id);
    }
  }

  const allWorkCenters: CapacityWorkCenterRow[] = input.workCenters.map((workCenter) => {
    const aggregate = aggregates.get(workCenter.id) ?? { plannedMinutes: 0, actualMinutes: 0, orderIds: new Set<string>() };
    const plannedHours = round2(aggregate.plannedMinutes / 60);
    const actualHours = round2(aggregate.actualMinutes / 60);
    const efficiency = Math.min(1, Math.max(0, (workCenter.efficiency ?? 100) / 100));
    // A non-active work center has no available capacity in the period. Its
    // planned load still surfaces so an overload/maintenance conflict is visible
    // instead of disappearing.
    const availableHours = workCenter.status === 'active'
      ? round2(workingDays * settings.workingHoursPerDay * efficiency)
      : 0;
    const overloaded = plannedHours > availableHours + 1e-9;
    return {
      workCenter,
      plannedHours,
      actualHours,
      availableHours,
      utilizationPercent: utilizationPercent(plannedHours, availableHours),
      overloadHours: overloaded ? round2(plannedHours - availableHours) : 0,
      overloaded,
      orderCount: aggregate.orderIds.size,
      workingDays,
    };
  });
  const workCenters = selectedWorkCenters
    ? allWorkCenters.filter((row) => selectedWorkCenters.has(row.workCenter.id))
    : allWorkCenters;

  const totalPlannedHours = round2(workCenters.reduce((sum, row) => sum + row.plannedHours, 0));
  const totalActualHours = round2(workCenters.reduce((sum, row) => sum + row.actualHours, 0));
  const totalAvailableHours = round2(workCenters.reduce((sum, row) => sum + row.availableHours, 0));
  const overloadedWorkCenterIds = workCenters.filter((row) => row.overloaded).map((row) => row.workCenter.id);

  return {
    startDate: settings.startDate,
    endDate: settings.endDate,
    workingHoursPerDay: settings.workingHoursPerDay,
    workingDaysPerWeek: settings.workingDaysPerWeek,
    includeCompleted: settings.includeCompleted,
    workingDays,
    totalPlannedHours,
    totalActualHours,
    totalAvailableHours,
    overallUtilizationPercent: utilizationPercent(totalPlannedHours, totalAvailableHours),
    overloadedWorkCenterIds,
    orders,
    workCenters,
    ordersTruncated: input.ordersTruncated ?? false,
    generatedAt: new Date().toISOString(),
  };
}