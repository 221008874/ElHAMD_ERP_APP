import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import WorkOrdersPage from '../pages/WorkOrdersPage';
import { fmtCurrency, fmtNum } from '../../../lib/arLocale';
import { describe, test, beforeEach, afterEach, vi, expect } from 'vitest';
import '@testing-library/jest-dom';

// Firebase-free: cut every service/hook chain at the module boundary.
const granted = vi.hoisted(() => new Set(['assets:read', 'assets:write', 'maintenance:read', 'maintenance:write']));
const currentUser = vi.hoisted(() => ({ id: 'u-me', displayName: 'فني الحالي' }));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: (p: string) => granted.has(p), user: currentUser }),
}));

vi.mock('firebase/firestore', () => ({}));

vi.mock('../../../lib/firebase', () => ({
  auth: {},
  db: {},
}));

const toastSpy = vi.hoisted(() => vi.fn());
vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: toastSpy }),
}));

const workOrders = vi.hoisted(() => [
  {
    id: 'w1',
    workOrderNumber: 'WO-001',
    title: 'صيانة دورية',
    maintenanceType: 'preventive',
    priority: 'high',
    assetId: 'a1',
    assetName: 'معدة أولى',
    assetTag: 'AST-001',
    scheduledDate: { seconds: 1750000000 },
    assignedTo: 'u-me',
    assignedToName: 'فني أول',
    partsUsed: [{ sparePartId: 'sp1', sparePartName: 'قطعة', sparePartCode: 'SP-1', quantity: 2 }],
    tasks: [{ id: 'task-1', description: 'فحص الزيت', stepNumber: 1, isCompleted: false }],
    status: 'scheduled',
  },
  {
    id: 'w2',
    workOrderNumber: 'WO-002',
    title: 'إصلاح عطل',
    maintenanceType: 'corrective',
    priority: 'urgent',
    assetId: 'a1',
    assetName: 'معدة أولى',
    assetTag: null,
    scheduledDate: { seconds: 1751000000 },
    assignedTo: 'u-other',
    assignedToName: null,
    partsUsed: [],
    tasks: [
      { id: 'task-1', description: 'فحص الزيت', stepNumber: 1, isCompleted: false },
      { id: 'task-2', description: 'تشحيم المحامل', stepNumber: 2, isCompleted: true, completedAt: { seconds: 1751000000 } },
    ],
    status: 'in_progress',
  },
  {
    id: 'w3',
    workOrderNumber: 'WO-003',
    title: 'أمر قديم بلا تاريخ',
    maintenanceType: 'corrective',
    priority: 'low',
    assetId: 'a1',
    assetName: 'معدة أولى',
    assetTag: 'AST-001',
    scheduledDate: undefined,
    partsUsed: [],
    tasks: [],
    status: 'completed',
  },
]);

const spareParts = vi.hoisted(() => [
  { id: 'sp1', code: 'SP-1', name: 'قطعة', stockQuantity: 5, unitCost: 10 },
]);

const recordTask = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const completeWorkOrder = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const createWorkOrder = vi.hoisted(() => vi.fn().mockResolvedValue({ id: 'new' }));
const updateWorkOrder = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const listState = vi.hoisted(() => ({
  error: null as Error | null,
  rows: null as typeof workOrders | null,
}));

vi.mock('../hooks/useMaintenance', () => {
  const mutation = () => ({ mutateAsync: async () => {}, mutate: () => {}, isPending: false });
  return {
    useWorkOrderList: () => ({
      data: listState.rows ?? workOrders,
      isLoading: false,
      error: listState.error,
      refetch: async () => {},
    }),
    useCreateWorkOrder: () => ({ mutateAsync: createWorkOrder, mutate: () => {}, isPending: false }),
    useUpdateWorkOrder: () => ({ mutateAsync: updateWorkOrder, mutate: () => {}, isPending: false }),
    useStartWorkOrder: mutation,
    useCompleteWorkOrder: () => ({ mutateAsync: completeWorkOrder, mutate: () => {}, isPending: false }),
    useCancelWorkOrder: mutation,
    useRecordWorkOrderTask: () => ({ mutateAsync: recordTask, mutate: () => {}, isPending: false }),
    useMaintenancePlanList: () => ({ data: [], isLoading: false }),
    useMaintenancePlan: () => ({ data: null, isLoading: false }),
  };
});

vi.mock('../hooks/useAsset', () => ({
  useSparePartList: () => ({ data: spareParts }),
  useAssetList: () => ({
    data: [{ id: 'a1', assetTag: 'AST-001', name: 'معدة أولى', status: 'active', criticality: 3, operatingHours: 0 }],
  }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [{ id: 'u-me', displayName: 'فني الحالي' }, { id: 'u-other', displayName: 'فني آخر' }] } }),
}));

beforeEach(() => {
  cleanup();
  granted.clear();
  ['assets:read', 'assets:write', 'maintenance:read', 'maintenance:write'].forEach((p) => granted.add(p));
  recordTask.mockClear();
  completeWorkOrder.mockClear();
  createWorkOrder.mockClear();
  updateWorkOrder.mockClear();
  listState.error = null;
  listState.rows = null;
  toastSpy.mockClear();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/assets/work-orders']}>
      <WorkOrdersPage />
    </MemoryRouter>,
  );
}

function openCompleteDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'إكمال' }));
}

function pickSparePart() {
  const label = screen.getByText('القطعة');
  const container = label.closest('div')!;
  fireEvent.click(container.querySelector('button')!);
  fireEvent.click(screen.getByRole('option', { name: /قطعة/ }));
  fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));
}

describe('WorkOrdersPage DataTable migration', () => {
  test('renders rows with part chips and actions', () => {
    renderPage();
    expect(screen.getByText('WO-001')).toBeInTheDocument();
    expect(screen.getByText('WO-002')).toBeInTheDocument();
    expect(screen.getByTitle('قطعة (SP-1) — 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'بدء' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إكمال' })).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رقم أمر العمل/ });
    const th = sortButton.closest('th')!;
    expect(th).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(sortButton);
    expect(th).toHaveAttribute('aria-sort', 'ascending');
  });

  test('pagination reports the real total', () => {
    renderPage();
    expect(screen.getByText(/من 3/)).toBeInTheDocument();
  });

  test('shows checklist progress per work order', () => {
    renderPage();
    expect(screen.getByTitle('0 من 1 مكتملة')).toBeInTheDocument();
    expect(screen.getByTitle('1 من 2 مكتملة')).toBeInTheDocument();
  });
});

describe('WorkOrdersPage completion dialog state', () => {
  test('clears cost and parts when the dialog is dismissed without completing', async () => {
    renderPage();

    openCompleteDialog();
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('التكلفة الفعلية'), { target: { value: '250' } });
    pickSparePart();
    // C15: the line total renders through the shared ar-EG formatter, so the
    // expected string is derived from the SAME formatter rather than from the
    // browser-default digits this test used to hard-code.
    const lineTotal = `${fmtNum(1, { maximumFractionDigits: 0 })} × ${fmtCurrency(10)} = ${fmtCurrency(10)}`;
    expect(screen.getByText(lineTotal)).toBeInTheDocument();

    fireEvent.click(dialog.getByRole('button', { name: 'إلغاء' }));

    await waitFor(() => expect(screen.queryByText(lineTotal)).not.toBeInTheDocument());

    openCompleteDialog();
    const reopened = within(screen.getByRole('dialog'));
    expect((reopened.getByLabelText('التكلفة الفعلية') as HTMLInputElement).value).toBe('');
    expect(reopened.queryByText(lineTotal)).not.toBeInTheDocument();
  });

  test('clears the draft when the dialog is closed with the X button', async () => {
    renderPage();

    openCompleteDialog();
    fireEvent.change(screen.getByLabelText('ملاحظات الإكمال'), { target: { value: 'تمت' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'إغلاق' }));
    // The shared FormDialog refuses to discard edits silently: the X asks
    // first, and only the explicit discard closes the dialog.
    fireEvent.click(screen.getByRole('button', { name: 'تجاهل والإغلاق' }));

    await waitFor(() => expect(screen.queryByLabelText('ملاحظات الإكمال')).not.toBeInTheDocument());

    openCompleteDialog();
    expect((screen.getByLabelText('ملاحظات الإكمال') as HTMLInputElement).value).toBe('');
  });

  test('clears the draft after a successful completion', async () => {
    renderPage();

    openCompleteDialog();
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('التكلفة الفعلية'), { target: { value: '250' } });
    fireEvent.click(dialog.getByRole('button', { name: 'إكمال' }));

    await waitFor(() => expect(completeWorkOrder).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    openCompleteDialog();
    expect((screen.getByLabelText('التكلفة الفعلية') as HTMLInputElement).value).toBe('');
  });
});

describe('WorkOrdersPage checklist', () => {
  test('records a checked task against the work order', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'المهام' }));
    const checkbox = screen.getByLabelText('تسجيل إنجاز: فحص الزيت') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    fireEvent.click(checkbox);

    await waitFor(() => expect(recordTask).toHaveBeenCalledWith({
      id: 'w2',
      taskId: 'task-1',
      isCompleted: true,
    }));
  });

  test('reflects the already-completed task as checked', () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'المهام' }));
    expect((screen.getByLabelText('تسجيل إنجاز: تشحيم المحامل') as HTMLInputElement).checked).toBe(true);
  });

  test('surfaces a checklist failure in the dialog', async () => {
    recordTask.mockRejectedValueOnce(new Error('لا يمكن تحديث المهمة'));
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'المهام' }));
    fireEvent.click(screen.getByLabelText('تسجيل إنجاز: فحص الزيت'));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('لا يمكن تحديث المهمة'));
  });

  test('offers the checklist only on in-progress work orders', () => {
    renderPage();
    expect(screen.getAllByRole('button', { name: 'المهام' })).toHaveLength(1);
  });
});

describe('WorkOrdersPage completion permission', () => {
  test('hides the completion action without maintenance:write', () => {
    granted.delete('maintenance:write');
    renderPage();

    expect(screen.queryByRole('button', { name: 'إكمال' })).not.toBeInTheDocument();
    expect(screen.getByTitle('يتطلب صلاحية maintenance:write لإتمام أمر العمل')).toBeInTheDocument();
  });

  test('still allows starting and the checklist without maintenance:write', () => {
    granted.delete('maintenance:write');
    renderPage();

    expect(screen.getByRole('button', { name: 'بدء' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'المهام' })).toBeInTheDocument();
  });
});

describe('WorkOrdersPage legacy and loading states', () => {
  test('renders a work order with no scheduled date instead of blanking the table (L5)', () => {
    renderPage();

    expect(screen.getByText('WO-003')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  test('renders a query error distinctly from the empty state (M13)', () => {
    listState.error = new Error('permission-denied');
    renderPage();

    // Shared `DataTable` error branch: the raw Firestore code used to be the
    // visible message. It is now localised, and the code is gone from the DOM.
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('لا تملك صلاحية تنفيذ هذه العملية');
    expect(alert).not.toHaveTextContent('permission-denied');
    expect(screen.queryByText('لم يتم العثور على أوامر عمل.')).not.toBeInTheDocument();
  });

  test('states the truncation when the fetch hits its cap (M12)', () => {
    listState.rows = Array.from({ length: 500 }, (_, i) => ({
      ...workOrders[0],
      id: `cap-${i}`,
      workOrderNumber: `WO-CAP-${i}`,
    }));
    renderPage();

    expect(screen.getByText(/يعرض الجدول أول/)).toHaveTextContent(fmtNum(500));
  });

  test('does not claim truncation on a short list (M12)', () => {
    renderPage();

    expect(screen.queryByText(/يعرض الجدول أول/)).not.toBeInTheDocument();
  });
});

describe('WorkOrdersPage assignee capture (M14)', () => {
  test('sends the assignee user id together with the display name when creating', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'فتح أمر صيانة' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('العنوان'), { target: { value: 'صيانة' } });
    fireEvent.click(dialog.getByText('الأصل').closest('div')!.querySelector('button')!);
    fireEvent.click(dialog.getByRole('option', { name: /معدة أولى/ }));
    fireEvent.change(dialog.getByLabelText('المدة التقديرية (دقيقة)'), { target: { value: '45' } });
    fireEvent.click(dialog.getByText('المسؤول').closest('div')!.querySelector('button')!);
    fireEvent.click(dialog.getByRole('option', { name: 'فني آخر' }));
    fireEvent.click(dialog.getByRole('button', { name: 'إنشاء' }));

    await waitFor(() => expect(createWorkOrder).toHaveBeenCalled());
    expect(createWorkOrder).toHaveBeenCalledWith(expect.objectContaining({
      assignedTo: 'u-other',
      assignedToName: 'فني آخر',
      estimatedDurationMinutes: 45,
    }));
  });

  test('filters to the signed-in assignee on request (M14)', () => {
    renderPage();

    expect(screen.getByText('WO-001')).toBeInTheDocument();
    expect(screen.getByText('WO-002')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'أوامري فقط' }));

    expect(screen.getByText('WO-001')).toBeInTheDocument();
    expect(screen.queryByText('WO-002')).not.toBeInTheDocument();
  });
});

describe('WorkOrdersPage create validation (L4)', () => {
  function openCreateDialog() {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'فتح أمر صيانة' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('العنوان'), { target: { value: 'صيانة' } });
    fireEvent.click(dialog.getByText('الأصل').closest('div')!.querySelector('button')!);
    fireEvent.click(dialog.getByRole('option', { name: /معدة أولى/ }));
    return dialog;
  }

  test('refuses a blank scheduled date with a readable error', async () => {
    const dialog = openCreateDialog();
    fireEvent.change(dialog.getByLabelText('التاريخ المجدول'), { target: { value: '' } });
    fireEvent.click(dialog.getByRole('button', { name: 'إنشاء' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('التاريخ المجدول مطلوب'));
    expect(createWorkOrder).not.toHaveBeenCalled();
  });

  test('refuses a negative estimated duration', async () => {
    const dialog = openCreateDialog();
    fireEvent.change(dialog.getByLabelText('المدة التقديرية (دقيقة)'), { target: { value: '-5' } });
    fireEvent.click(dialog.getByRole('button', { name: 'إنشاء' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('لا يمكن أن تكون سالبة'));
    expect(createWorkOrder).not.toHaveBeenCalled();
  });

  test('creates a valid work order', async () => {
    const dialog = openCreateDialog();
    fireEvent.click(dialog.getByRole('button', { name: 'إنشاء' }));

    await waitFor(() => expect(createWorkOrder).toHaveBeenCalledWith(expect.objectContaining({
      title: 'صيانة',
      assetId: 'a1',
      assetTag: 'AST-001',
    })));
  });
});

describe('WorkOrdersPage scheduled work order editing (M6)', () => {
  test('offers the edit action only on a scheduled work order', () => {
    renderPage();

    expect(screen.getAllByRole('button', { name: 'تعديل' })).toHaveLength(1);
  });

  test('hides the edit action without assets:write', () => {
    granted.delete('assets:write');
    renderPage();

    expect(screen.queryByRole('button', { name: 'تعديل' })).not.toBeInTheDocument();
  });

  test('reschedules and reassigns through the edit dialog', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'تعديل' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('التاريخ المجدول'), { target: { value: '2026-09-01' } });
    fireEvent.change(dialog.getByLabelText('المدة التقديرية (دقيقة)'), { target: { value: '120' } });
    fireEvent.click(dialog.getByText('المسؤول').closest('div')!.querySelector('button')!);
    fireEvent.click(dialog.getByRole('option', { name: 'فني آخر' }));
    fireEvent.click(dialog.getByRole('button', { name: 'حفظ التعديلات' }));

    await waitFor(() => expect(updateWorkOrder).toHaveBeenCalled());
    expect(updateWorkOrder).toHaveBeenCalledWith({
      id: 'w1',
      data: expect.objectContaining({
        scheduledDate: new Date('2026-09-01'),
        estimatedDurationMinutes: 120,
        assignedTo: 'u-other',
        assignedToName: 'فني آخر',
      }),
    });
  });

  test('refuses a blank edit title without calling the service', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'تعديل' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('العنوان'), { target: { value: '' } });
    fireEvent.click(dialog.getByRole('button', { name: 'حفظ التعديلات' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('العنوان مطلوب'));
    expect(updateWorkOrder).not.toHaveBeenCalled();
  });

  test('surfaces a service rejection inside the edit dialog', async () => {
    updateWorkOrder.mockRejectedValueOnce(new Error('Only scheduled work orders can be edited'));
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'تعديل' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'حفظ التعديلات' }));

    // The service-layer message is English (it is asserted verbatim elsewhere);
    // what the clerk sees is the Arabic rendering, which names both the block
    // and the state that would unblock it.
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('لا يمكن تعديل أمر العمل إلا في حالة «مجدولة».'),
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('Only scheduled work orders');
  });
});
