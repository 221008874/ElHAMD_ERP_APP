import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MaintenancePlansPage from '../pages/MaintenancePlansPage';
import { fmtNum } from '../../../lib/arLocale';
import { describe, test, beforeEach, afterEach, vi, expect } from 'vitest';
import '@testing-library/jest-dom';

const granted = vi.hoisted(() => new Set(['assets:read', 'assets:write']));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: (p: string) => granted.has(p) }),
}));

vi.mock('firebase/firestore', () => ({}));

vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));

const toastSpy = vi.hoisted(() => vi.fn());
vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: toastSpy }),
}));

const plans = vi.hoisted(() => [
  {
    id: 'plan-1',
    planNumber: 'MP-0001',
    name: 'صيانة شهرية للمكينة',
    assetId: 'a1',
    assetTag: 'AST-001',
    assetName: 'معدة أولى',
    maintenanceType: 'preventive',
    frequency: 'monthly',
    estimatedDurationMinutes: 60,
    tasks: [{ id: 'task-1', description: 'فحص الزيت', stepNumber: 1 }],
    isActive: true,
    workOrdersGenerated: 3,
    nextScheduledDate: { seconds: 1780000000, toDate: () => new Date('2026-06-01T00:00:00Z') },
    createdBy: 'user-1',
  },
  {
    id: 'plan-2',
    planNumber: 'MP-0002',
    name: 'صيانة حسب العدّاد',
    assetId: 'a2',
    assetTag: 'AST-002',
    assetName: 'معدة ثانية',
    maintenanceType: 'preventive',
    frequency: 'hours_based',
    hoursInterval: 500,
    lastGeneratedHours: 1200,
    estimatedDurationMinutes: 90,
    tasks: [],
    isActive: false,
    workOrdersGenerated: 0,
    createdBy: 'user-1',
  },
]);

const createPlan = vi.hoisted(() => vi.fn().mockResolvedValue({ id: 'new' }));
const updatePlan = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const togglePlan = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const generateWo = vi.hoisted(() => vi.fn().mockResolvedValue({ workOrderNumber: 'WO-0009', title: 'Preventive' }));
const generateDue = vi.hoisted(() => vi.fn().mockResolvedValue({
  created: [{ workOrderNumber: 'WO-0010' }],
  evaluatedPlans: 2,
  skippedPlans: ['MP-0002'],
  failures: [],
}));

vi.mock('../hooks/useMaintenance', () => ({
  useMaintenancePlanList: () => ({ data: plans, isLoading: false }),
  useCreateMaintenancePlan: () => ({ mutateAsync: createPlan, mutate: () => {}, isPending: false }),
  useUpdateMaintenancePlan: () => ({ mutateAsync: updatePlan, mutate: () => {}, isPending: false }),
  useToggleMaintenancePlan: () => ({ mutateAsync: togglePlan, mutate: () => {}, isPending: false }),
  useGenerateWorkOrder: () => ({ mutateAsync: generateWo, mutate: () => {}, isPending: false }),
  useGenerateDueWorkOrders: () => ({ mutateAsync: generateDue, mutate: () => {}, isPending: false }),
}));

vi.mock('../hooks/useAsset', () => ({
  useAssetList: () => ({
    data: [
      { id: 'a1', assetTag: 'AST-001', name: 'معدة أولى', status: 'active', location: 'ورشة 1' },
      { id: 'a2', assetTag: 'AST-002', name: 'معدة ثانية', status: 'active' },
    ],
  }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [{ id: 'u1', displayName: 'فني أول' }] } }),
}));

beforeEach(() => {
  cleanup();
  granted.clear();
  ['assets:read', 'assets:write'].forEach((p) => granted.add(p));
  createPlan.mockClear();
  updatePlan.mockClear();
  togglePlan.mockClear();
  generateWo.mockClear();
  generateDue.mockClear();
  toastSpy.mockClear();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/assets/maintenance-plans']}>
      <MaintenancePlansPage />
    </MemoryRouter>,
  );
}

function pickOption(dialog: ReturnType<typeof within>, labelText: string, optionName: RegExp) {
  const container = dialog.getByText(labelText).closest('div')!;
  fireEvent.click(container.querySelector('button')!);
  fireEvent.click(dialog.getByRole('option', { name: optionName }));
}

describe('MaintenancePlansPage list', () => {
  test('renders every plan with its schedule', () => {
    renderPage();
    expect(screen.getByText('MP-0001')).toBeInTheDocument();
    expect(screen.getByText('صيانة شهرية للمكينة')).toBeInTheDocument();
    expect(screen.getByText('MP-0002')).toBeInTheDocument();
    // The figure is wrapped in `<bdi dir="ltr">` (canonical decision 6), so the
    // surrounding Arabic text and the number are separate text nodes —
    // `toHaveTextContent` matches across the boundary.
    expect(screen.getByText(/^كل/)).toHaveTextContent(`كل ${fmtNum(500)} ساعة`);
    // The plan NAME also contains "حسب العدّاد", so anchor on the
    // meter-reading suffix this column alone renders.
    expect(screen.getByText(/ساعة\)$/)).toHaveTextContent(`حسب العدّاد (${fmtNum(1200)} ساعة)`);
  });

  test('filters by plan number through the search box', () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('بحث في خطط الصيانة'), { target: { value: 'MP-0002' } });
    expect(screen.queryByText('MP-0001')).not.toBeInTheDocument();
    expect(screen.getByText('MP-0002')).toBeInTheDocument();
  });

  test('hides write actions without assets:write', () => {
    granted.delete('assets:write');
    renderPage();
    expect(screen.queryByRole('button', { name: 'خطة جديدة' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تعديل' })).not.toBeInTheDocument();
  });
});

describe('MaintenancePlansPage create and edit', () => {
  test('creates a plan with its checklist', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'خطة جديدة' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('اسم الخطة'), { target: { value: 'صيانة ربع سنوية' } });
    pickOption(dialog, 'الأصل', /معدة أولى/);
    fireEvent.change(dialog.getByLabelText('المدة التقديرية (دقيقة)'), { target: { value: '45' } });
    fireEvent.change(dialog.getByLabelText('قائمة المهام (سطر لكل مهمة)'), { target: { value: 'فحص الزيت\nتشحيم' } });
    fireEvent.click(dialog.getByRole('button', { name: 'إنشاء' }));

    await waitFor(() => expect(createPlan).toHaveBeenCalled());
    expect(createPlan).toHaveBeenCalledWith(expect.objectContaining({
      name: 'صيانة ربع سنوية',
      assetId: 'a1',
      assetTag: 'AST-001',
      assetName: 'معدة أولى',
      maintenanceType: 'preventive',
      frequency: 'monthly',
      estimatedDurationMinutes: 45,
      tasks: [
        { description: 'فحص الزيت', stepNumber: 1 },
        { description: 'تشحيم', stepNumber: 2 },
      ],
    }));
  });

  test('refuses an hours_based plan without an interval', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'خطة جديدة' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('اسم الخطة'), { target: { value: 'خطة' } });
    pickOption(dialog, 'الأصل', /معدة أولى/);
    pickOption(dialog, 'التكرار', /حسب ساعات التشغيل/);
    fireEvent.click(dialog.getByRole('button', { name: 'إنشاء' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('عدد ساعات التشغيل مطلوب'));
    expect(createPlan).not.toHaveBeenCalled();
  });

  test('sends the hours interval for an hours_based plan', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'خطة جديدة' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('اسم الخطة'), { target: { value: 'خطة العدّاد' } });
    pickOption(dialog, 'الأصل', /معدة ثانية/);
    pickOption(dialog, 'التكرار', /حسب ساعات التشغيل/);
    fireEvent.change(dialog.getByLabelText('كل كم ساعة تشغيل'), { target: { value: '750' } });
    fireEvent.click(dialog.getByRole('button', { name: 'إنشاء' }));

    await waitFor(() => expect(createPlan).toHaveBeenCalledWith(expect.objectContaining({
      frequency: 'hours_based',
      hoursInterval: 750,
    })));
  });

  test('edits an existing plan without touching its asset', async () => {
    renderPage();

    fireEvent.click(screen.getAllByRole('button', { name: 'تعديل' })[0]!);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('الأصل')).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('اسم الخطة'), { target: { value: 'اسم معدّل' } });
    fireEvent.click(dialog.getByRole('button', { name: 'حفظ التعديلات' }));

    await waitFor(() => expect(updatePlan).toHaveBeenCalled());
    expect(updatePlan).toHaveBeenCalledWith(expect.objectContaining({
      id: 'plan-1',
      data: expect.objectContaining({ name: 'اسم معدّل' }),
    }));
    expect(updatePlan.mock.calls[0]![0].data).not.toHaveProperty('assetId');
  });
});

describe('MaintenancePlansPage activation and generation', () => {
  test('deactivates an active plan after confirmation', async () => {
    renderPage();

    fireEvent.click(screen.getAllByRole('button', { name: 'إيقاف' })[0]!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'تأكيد' }));

    await waitFor(() => expect(togglePlan).toHaveBeenCalledWith({ id: 'plan-1', isActive: false }));
  });

  test('activates an inactive plan after confirmation', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'تفعيل' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'تأكيد' }));

    await waitFor(() => expect(togglePlan).toHaveBeenCalledWith({ id: 'plan-2', isActive: true }));
  });

  test('generates a work order for one plan', async () => {
    renderPage();

    fireEvent.click(screen.getAllByRole('button', { name: 'إنشاء أمر عمل' })[0]!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'إنشاء الأمر' }));

    await waitFor(() => expect(generateWo).toHaveBeenCalledWith('plan-1'));
    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' })));
  });

  test('runs the due check and reports the totals', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'فحص الاستحقاق وإنشاء الأوامر' }));

    await waitFor(() => expect(generateDue).toHaveBeenCalled());
    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({
      type: 'success',
      description: expect.stringContaining('أوامر عمل جديدة: 1'),
    })));
  });

  test('surfaces per-plan generation failures', async () => {
    generateDue.mockResolvedValueOnce({
      created: [],
      evaluatedPlans: 2,
      skippedPlans: [],
      failures: [{ planId: 'plan-1', planNumber: 'MP-0001', message: 'The query requires an index' }],
    });
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'فحص الاستحقاق وإنشاء الأوامر' }));

    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      // Each per-plan message is translated individually, so the plan number
      // that identifies WHICH plan failed survives. Joining first would have
      // produced `"MP-0001: The query requires an index"`, which matches no
      // translation rule and fell through to the generic fallback — losing the
      // attribution entirely.
      description: expect.stringContaining('MP-0001'),
    })));
    // …and the reason is Arabic, never the raw service string.
    const description = toastSpy.mock.calls
      .map((c) => (c[0] as { description?: string })?.description ?? '')
      .join(' ');
    expect(description).not.toContain('The query requires an index');
    expect(description).toMatch(/[\u0600-\u06FF]/);
  });
});
