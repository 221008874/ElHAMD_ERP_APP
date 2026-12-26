import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom';
import CapacityPlanningPage from '../pages/CapacityPlanningPage';

const state = vi.hoisted(() => ({
  calls: [] as unknown[],
  plan: null as unknown,
  isLoading: false,
  error: null as Error | null,
  refetch: vi.fn(),
}));

vi.mock('../hooks/useProduction', () => ({
  useCapacityPlan: (settings: unknown) => {
    state.calls.push(settings);
    return { data: state.plan, isLoading: state.isLoading, error: state.error, refetch: state.refetch };
  },
  useWorkCenterList: () => ({
    data: {
      data: [
        { id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active' },
        { id: 'wc-2', code: 'WC-2', name: 'Assembly', status: 'active' },
      ],
      hasMore: false,
    },
  }),
}));

beforeEach(() => {
  state.calls.length = 0;
  state.plan = null;
  state.isLoading = false;
  state.error = null;
  state.refetch.mockClear();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/production/capacity']}>
      <CapacityPlanningPage />
    </MemoryRouter>,
  );
}

function planFixture() {
  return {
    startDate: '2026-01-05',
    endDate: '2026-01-06',
    workingHoursPerDay: 8,
    workingDaysPerWeek: 5,
    includeCompleted: true,
    workingDays: 2,
    totalPlannedHours: 7,
    totalActualHours: 0,
    totalAvailableHours: 16,
    overallUtilizationPercent: 43.8,
    overloadedWorkCenterIds: ['wc-2'],
    ordersTruncated: false,
    orders: [
      {
        order: { id: 'order-1', orderNumber: 'PO-001', status: 'approved', startDate: {}, endDate: {} },
        plannedHours: 7,
        actualHours: 0,
        byWorkCenter: [
          { workCenterId: 'wc-1', plannedHours: 6, actualHours: 0 },
          { workCenterId: 'wc-2', plannedHours: 1, actualHours: 0 },
        ],
      },
    ],
    workCenters: [
      {
        workCenter: { id: 'wc-1', code: 'WC-1', name: 'Press', status: 'active', efficiency: 100 },
        plannedHours: 6,
        actualHours: 0,
        availableHours: 16,
        utilizationPercent: 37.5,
        overloadHours: 0,
        overloaded: false,
        orderCount: 1,
        workingDays: 2,
      },
      {
        workCenter: { id: 'wc-2', code: 'WC-2', name: 'Assembly', status: 'maintenance', efficiency: 100 },
        plannedHours: 1,
        actualHours: 0,
        availableHours: 0,
        utilizationPercent: 100,
        overloadHours: 1,
        overloaded: true,
        orderCount: 1,
        workingDays: 2,
      },
    ],
    generatedAt: '2026-12-26T00:00:00.000Z',
  };
}

describe('CapacityPlanningPage', () => {
  test('renders the plan summary and overload warning', () => {
    state.plan = planFixture();
    renderPage();

    expect(screen.getByText('تخطيط القدرة والحمل')).toBeInTheDocument();
    expect(screen.getAllByText('Press').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Assembly').length).toBeGreaterThan(0);
    expect(screen.getByText(/مركز\(أو مراكز\) يتجاوزان سعته/)).toBeInTheDocument();
    expect(screen.getByText('PO-001')).toBeInTheDocument();
    expect(screen.getAllByText('فائض').length).toBeGreaterThan(0);
  });

  test('does not show the overload banner when nothing is overloaded', () => {
    state.plan = {
      ...planFixture(),
      overloadedWorkCenterIds: [],
      workCenters: planFixture().workCenters.map((row) => ({ ...row, overloaded: false, overloadHours: 0, utilizationPercent: 0 })),
    };
    renderPage();

    expect(screen.queryByText(/مركز\(أو مراكز\) يتجاوزان سعته/)).not.toBeInTheDocument();
    expect(screen.getAllByText('متوفر').length).toBe(2);
  });

  test('warns when the order fetch hit its cap', () => {
    state.plan = { ...planFixture(), ordersTruncated: true };
    renderPage();

    expect(screen.getByText(/تم قراءة الحد الأعلى لأوامر الإنتاج/)).toBeInTheDocument();
  });

  test('shows a retry action when the plan fails to load', () => {
    state.error = new Error('boom');
    renderPage();

    expect(screen.getByText('تعذّر تحميل تخطيط القدرة.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  test('submits the edited date range through the hook', () => {
    state.plan = planFixture();
    renderPage();

    const start = screen.getByLabelText('من تاريخ') as HTMLInputElement;
    fireEvent.change(start, { target: { value: '2026-02-01' } });
    fireEvent.change(screen.getByLabelText('إلى تاريخ'), { target: { value: '2026-02-02' } });
    fireEvent.click(screen.getByRole('button', { name: 'احسب التخطيط' }));

    const last = state.calls[state.calls.length - 1] as { startDate: string; endDate: string };
    expect(last.startDate).toBe('2026-02-01');
    expect(last.endDate).toBe('2026-02-02');
  });

  test('toggles a work-center filter into the submitted settings', () => {
    state.plan = planFixture();
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: /WC-1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'احسب التخطيط' }));

    const last = state.calls[state.calls.length - 1] as { workCenterIds: string[] };
    expect(last.workCenterIds).toEqual(['wc-1']);
  });
});