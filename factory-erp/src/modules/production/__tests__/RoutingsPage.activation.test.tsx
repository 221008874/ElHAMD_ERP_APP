/**
 * H3 — routing activation must be reachable from the routings list.
 *
 * `useActivateRouting` existed but no screen called it, so a routing created as
 * a draft could never become active and therefore never attached stages to a
 * production order. The list now renders a per-row activate action for draft
 * routings, plus a status filter, and the create form sends the standard costs.
 */
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import RoutingsPage from '../pages/RoutingsPage';

const hasPermission = vi.hoisted(() => vi.fn(() => true));
const activateMutate = vi.hoisted(() => vi.fn(async () => {}));
const createMutate = vi.hoisted(() => vi.fn(async () => {}));
const routingQuery = vi.hoisted(() => ({ status: undefined as string | undefined }));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission }),
}));

vi.mock('firebase/firestore', () => ({}));

vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));

vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const routings = vi.hoisted(() => [
  {
    id: 'r-draft',
    productId: 'p1',
    name: 'مسار مسودة',
    version: '1.0',
    status: 'draft',
    steps: [{ stepNumber: 1, name: 'قطع', workCenterId: 'wc1', setupTimeMinutes: 10, runTimeMinutes: 20 }],
    totalSetupTime: 10,
    totalRunTime: 20,
    totalLeadTime: 30,
    estimatedCostPerUnit: 0,
  },
  {
    id: 'r-active',
    productId: 'p1',
    name: 'مسار نشط',
    version: '1.0',
    status: 'active',
    steps: [],
    totalSetupTime: 0,
    totalRunTime: 0,
    totalLeadTime: 0,
    estimatedCostPerUnit: 12.5,
    standardMaterialCostPerUnit: 10,
    standardLaborCostPerUnit: 2.5,
  },
]);

vi.mock('../hooks/useProduction', () => {
  const mutation = (fn?: unknown) => ({ mutateAsync: fn ?? (async () => {}), isPending: false });
  return {
    useRoutingList: (params: { status?: string } = {}) => {
      routingQuery.status = params.status;
      return {
        data: {
          data: params.status ? routings.filter((r) => r.status === params.status) : routings,
          hasMore: false,
        },
        isLoading: false,
        refetch: vi.fn(),
      };
    },
    useCreateRouting: () => mutation(createMutate),
    useActivateRouting: () => mutation(activateMutate),
    useAvailableWorkCenters: () => ({
      data: [{ id: 'wc1', code: 'WC1', name: 'ماكينة', capacity: 10, capacityUnit: 'units/hour', costPerHour: 50, overheadRate: 5 }],
    }),
  };
});

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [{ id: 'p1', code: 'P-1', name: 'منتج' }] } }),
}));

vi.mock('../../../hooks/useReferenceData', () => ({
  useReferenceData: () => ({ warehousesMap: new Map() }),
}));

vi.mock('../../../hooks/useCurrencySymbol', () => ({
  useFormatCurrency: () => (value: number) => `${value} ر.س`,
}));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/production/routings']}>
      <RoutingsPage />
    </MemoryRouter>,
  );
}

function rowFor(name: string): HTMLElement {
  return screen.getByText(name).closest('tr')!;
}

function dialogTitled(title: string): HTMLElement {
  const dialog = screen.getAllByRole('dialog').find((d) => d.textContent?.includes(title));
  if (!dialog) throw new Error(`Dialog not open: ${title}`);
  return dialog;
}

function saveButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByText('حفظ');
}

function chooseOption(trigger: HTMLElement, optionText: string) {
  fireEvent.click(trigger);
  // The option list is portalled out of the SelectField (so a scrolling dialog
  // body cannot clip it), so it is queried from `screen` rather than from the
  // trigger's container. Inside a dialog the panel is portalled to the dialog
  // element, which keeps it visible to assistive technology under `aria-modal`.
  fireEvent.click(within(screen.getByRole('listbox')).getByText(optionText));
}

beforeEach(() => {
  hasPermission.mockReturnValue(true);
  activateMutate.mockClear();
  createMutate.mockClear();
  routingQuery.status = undefined;
  cleanup();
});

afterEach(() => cleanup());

describe('RoutingsPage activation reachability', () => {
  test('renders an activate action for a draft routing only', () => {
    renderPage();
    expect(within(rowFor('مسار مسودة')).getByRole('button', { name: 'تفعيل' })).toBeInTheDocument();
    expect(within(rowFor('مسار نشط')).queryByRole('button', { name: 'تفعيل' })).toBeNull();
  });

  test('activating asks for confirmation before calling the routing service', () => {
    renderPage();
    fireEvent.click(within(rowFor('مسار مسودة')).getByRole('button', { name: 'تفعيل' }));
    expect(activateMutate).not.toHaveBeenCalled();
    const confirm = dialogTitled('تفعيل مسار الإنتاج');
    expect(confirm).toHaveTextContent('مسار مسودة');
    fireEvent.click(within(confirm).getByRole('button', { name: 'تفعيل' }));
    expect(activateMutate).toHaveBeenCalledWith('r-draft');
  });

  test('canceling the activation confirmation does not activate', () => {
    renderPage();
    fireEvent.click(within(rowFor('مسار مسودة')).getByRole('button', { name: 'تفعيل' }));
    const confirm = dialogTitled('تفعيل مسار الإنتاج');
    fireEvent.click(within(confirm).getByRole('button', { name: 'إلغاء' }));
    expect(activateMutate).not.toHaveBeenCalled();
  });

  test('disables the activate action with an explicit reason without production:write', () => {
    hasPermission.mockImplementation((p: string) => p !== 'production:write');
    renderPage();
    const btn = within(rowFor('مسار مسودة')).getByRole('button', { name: 'تفعيل' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', expect.stringContaining('production:write'));
  });

  test('the status filter narrows the list to the selected status', () => {
    renderPage();
    const filter = screen.getByLabelText('تصفية حسب الحالة');
    expect(screen.getByText('مسار نشط')).toBeInTheDocument();
    fireEvent.change(filter, { target: { value: 'active' } });
    expect(routingQuery.status).toBe('active');
    expect(screen.getByText('مسار نشط')).toBeInTheDocument();
    expect(screen.queryByText('مسار مسودة')).toBeNull();
  });

  test('shows the standard per-unit costs of a routing', () => {
    renderPage();
    const row = rowFor('مسار نشط');
    expect(within(row).getByText(/مواد 10/)).toBeInTheDocument();
    expect(within(row).getByText(/أجور 2\.5/)).toBeInTheDocument();
  });

  test('the create form sends the standard costs to the service', async () => {
    renderPage();
    fireEvent.click(screen.getByText('مسار جديد'));
    const basic = dialogTitled('مسار جديد - معلومات أساسية');
    chooseOption(screen.getByLabelText('المنتج'), 'منتج');
    fireEvent.change(screen.getByLabelText('اسم المسار'), { target: { value: 'مسار اختبار' } });
    fireEvent.change(within(basic).getByLabelText('تكلفة المواد القياسية للوحدة'), { target: { value: '10' } });
    fireEvent.change(within(basic).getByLabelText('تكلفة الأجور القياسية للوحدة'), { target: { value: '2.5' } });
    fireEvent.change(within(basic).getByLabelText('تكلفة النفقات العامة القياسية للوحدة'), { target: { value: '1.25' } });
    await act(async () => {
      fireEvent.click(saveButton(basic));
    });

    const steps = dialogTitled('تحديد خطوات المسار');
    fireEvent.change(screen.getByLabelText('اسم الخطوة'), { target: { value: 'قطع' } });
    chooseOption(screen.getByLabelText('مركز العمل'), 'ماكينة');

    await act(async () => {
      fireEvent.click(saveButton(steps));
    });

    expect(createMutate).toHaveBeenCalledWith(expect.objectContaining({
      productId: 'p1',
      name: 'مسار اختبار',
      standardMaterialCostPerUnit: 10,
      standardLaborCostPerUnit: 2.5,
      standardOverheadCostPerUnit: 1.25,
      estimatedCostPerUnit: undefined,
    }));
  });

  test('closing the basic dialog and opening the steps dialog leaves exactly one modal mounted', async () => {
    renderPage();
    fireEvent.click(screen.getByText('مسار جديد'));
    const basic = dialogTitled('مسار جديد - معلومات أساسية');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);

    chooseOption(screen.getByLabelText('المنتج'), 'منتج');
    fireEvent.change(screen.getByLabelText('اسم المسار'), { target: { value: 'مسار اختبار' } });
    await act(async () => {
      fireEvent.click(saveButton(basic));
    });

    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(dialogTitled('تحديد خطوات المسار')).toBeInTheDocument();
    expect(screen.queryByText('مسار جديد - معلومات أساسية')).toBeNull();
    expect(screen.getAllByRole('dialog', { hidden: false })).toHaveLength(1);
  });

  test('an invalid basic form keeps the basic dialog open and never opens the steps dialog', async () => {
    renderPage();
    fireEvent.click(screen.getByText('مسار جديد'));
    const basic = dialogTitled('مسار جديد - معلومات أساسية');

    await act(async () => {
      fireEvent.click(saveButton(basic));
    });

    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(basic.isConnected).toBe(true);
    expect(within(basic).getByText('المنتج والاسم والإصدار مطلوبة')).toBeInTheDocument();
    expect(screen.queryByText('تحديد خطوات المسار')).toBeNull();
  });

  test('cancelling the steps dialog does not resurrect the basic dialog', async () => {
    renderPage();
    fireEvent.click(screen.getByText('مسار جديد'));
    const basic = dialogTitled('مسار جديد - معلومات أساسية');
    chooseOption(screen.getByLabelText('المنتج'), 'منتج');
    fireEvent.change(screen.getByLabelText('اسم المسار'), { target: { value: 'مسار اختبار' } });
    await act(async () => {
      fireEvent.click(saveButton(basic));
    });

    const steps = dialogTitled('تحديد خطوات المسار');
    await act(async () => {
      fireEvent.click(within(steps).getByText('إلغاء'));
    });

    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
    expect(screen.queryByText('مسار جديد - معلومات أساسية')).toBeNull();
  });
});

/**
 * B24 — `grid grid-cols-2 gap-4` with NO responsive variant.
 *
 * Inside a `FormDialog` at a 320px viewport the body is 240px, so a fixed
 * two-column grid gives each column 112px. The paired inputs then sit at
 * DIFFERENT vertical offsets because their Arabic labels wrap to two lines at
 * that width — the row reads as four unrelated fields. `grid-cols-1
 * sm:grid-cols-2` stacks them below 640px. jsdom does no layout, so this
 * asserts the class contract rather than a rendered width.
 */
describe('RoutingsPage B24 form grids collapse below sm', () => {
  test('every responsive form grid declares grid-cols-1 sm:grid-cols-2', () => {
    renderPage();
    fireEvent.click(screen.getByText('مسار جديد'));
    const basic = dialogTitled('مسار جديد - معلومات أساسية');

    const grids = Array.from(basic.querySelectorAll('.grid')) as HTMLElement[];
    expect(grids.length).toBeGreaterThan(0);
    const responsive = grids.filter((g) => g.className.includes('sm:grid-cols-2'));
    expect(responsive.length).toBeGreaterThan(0);
    responsive.forEach((grid) => {
      expect(grid.className).toContain('grid-cols-1');
    });
  });

  test('no fixed two-column grid survives in the routing form dialog', () => {
    renderPage();
    fireEvent.click(screen.getByText('مسار جديد'));
    const basic = dialogTitled('مسار جديد - معلومات أساسية');
    // `grid-cols-2` as a STANDALONE (unprefixed) token is the defect: at 320px
    // it gives 112px columns inside the dialog body.
    const offenders = Array.from(basic.querySelectorAll('.grid')) as HTMLElement[];
    offenders.forEach((grid) => {
      expect(grid.className.split(/\s+/)).not.toContain('grid-cols-2');
    });
  });
});
