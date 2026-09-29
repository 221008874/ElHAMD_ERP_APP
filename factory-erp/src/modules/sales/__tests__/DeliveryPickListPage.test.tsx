import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom';
import DeliveryPickListPage from '../pages/DeliveryPickListPage';

const workflow = vi.hoisted(() => ({
  pick: {
    id: 'pick-1',
    pickNumber: 'PCK-001',
    deliveryId: 'delivery-1',
    warehouseId: 'warehouse-1',
    status: 'draft' as 'draft' | 'picking' | 'packed' | 'completed' | 'cancelled',
    createdBy: 'user-1',
    lines: [{
      productId: 'product-1',
      productCode: 'P-001',
      productName: 'صنف تجريبي',
      unit: 'قطعة',
      requiredQty: 5,
      pickedQty: 2,
    }],
  },
  detail: {
    pick: null as unknown,
    lines: [{
      line: {
        productId: 'product-1',
        productCode: 'P-001',
        productName: 'صنف تجريبي',
        unit: 'قطعة',
        requiredQty: 5,
        pickedQty: 2,
      },
      onHand: 12,
      bins: [{ binId: 'A-01', quantity: 12 }],
      fefoLots: [],
      selectedLots: [{ lotId: 'lot-a', lotNumber: 'L-A', quantity: 2 }],
      serials: [],
    }],
  },
  pickLine: vi.fn(async () => {}),
  pack: vi.fn(async () => {}),
  complete: vi.fn(async () => {}),
}));

const delivery = {
  id: 'delivery-1',
  deliveryNumber: 'DLV-001',
  salesOrderId: 'order-1',
  customerId: 'customer-1',
  status: 'pending' as const,
  items: [],
  deliveredBy: 'user-1',
  warehouseId: 'warehouse-1',
};

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
}));

vi.mock('../../../hooks/useReferenceData', () => ({
  useReferenceData: () => ({
    customerName: () => 'عميل تجريبي',
    warehouseName: () => 'المستودع الرئيسي',
  }),
}));

vi.mock('../../../hooks/usePostingGate', () => ({
  usePostingGate: () => ({ loading: false, blocked: false, issues: [] }),
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('../hooks/useSales', () => {
  const mutation = (mutateAsync: () => Promise<void>) => ({ mutateAsync, isPending: false });
  return {
    useSalesDeliveryById: () => ({ data: delivery, isLoading: false, error: null }),
    useSalesPickListsByDelivery: () => ({ data: [workflow.pick], isLoading: false, error: null }),
    usePickListDetail: () => ({ data: workflow.detail, isLoading: false, error: null }),
    usePickLine: () => mutation(workflow.pickLine),
    usePackPickList: () => mutation(workflow.pack),
    useCompleteDelivery: () => mutation(workflow.complete),
  };
});

function page() {
  return (
    <MemoryRouter initialEntries={['/sales/deliveries/delivery-1/pick-list']}>
      <Routes>
        <Route path="/sales/deliveries/:deliveryId/pick-list" element={<DeliveryPickListPage />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  workflow.pick.status = 'draft';
  workflow.pick.lines[0]!.pickedQty = 2;
  workflow.detail.lines[0]!.line.pickedQty = 2;
  workflow.detail.lines[0]!.selectedLots = [];
  vi.clearAllMocks();
});

afterEach(() => cleanup());

describe('DeliveryPickListPage', () => {
  test('renders the linked pick workflow and records a line through SalesService hook', async () => {
    render(page());

    expect(screen.getByText('DLV-001')).toBeInTheDocument();
    expect(screen.getByText('PCK-001')).toBeInTheDocument();
    expect(screen.getByText('صنف تجريبي')).toBeInTheDocument();
    expect(screen.getByText('مسودة')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إتمام التوصيل' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الالتقاط' }));
    fireEvent.change(screen.getByLabelText('الكمية المختارة (قطعة)'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الالتقاط' }));

    await waitFor(() => expect(workflow.pickLine).toHaveBeenCalledWith(expect.objectContaining({
      pickId: 'pick-1',
      productId: 'product-1',
      quantity: 3,
      options: expect.objectContaining({ binId: 'A-01' }),
    })));
  });

  test('shows every selected lot without changing the page layout', () => {
    workflow.detail.lines[0]!.selectedLots = [
      { lotId: 'lot-a', lotNumber: 'L-A', quantity: 2 },
      { lotId: 'lot-b', lotNumber: 'L-B', quantity: 3 },
    ];
    render(page());

    expect(screen.getByText(/L-A/)).toBeInTheDocument();
    expect(screen.getByText(/L-B/)).toBeInTheDocument();
  });

  test('enables delivery completion after the pick list is packed', () => {
    const view = render(page());
    expect(screen.getByRole('button', { name: 'إتمام التوصيل' })).toBeDisabled();

    workflow.pick.status = 'packed';
    view.rerender(page());

    expect(screen.getByText('معبأة')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إتمام التوصيل' })).toBeEnabled();
  });

  /*
    B41 — the `min-w-[900px]` pick-list table must sit inside an
    `overflow-x-auto` wrapper. Without it the TABLE overflowed its container and
    the whole PAGE scrolled sideways: at a 320px viewport the user lost the page
    header, the sidebar toggle and the pagination to a horizontal scrollbar.
    jsdom does no layout, so this asserts the structure that produces the
    behaviour rather than measuring anything.
  */
  test('keeps the wide pick table inside its own horizontal scroller, not the page', () => {
    const { container } = render(page());

    const table = container.querySelector('table.min-w-\\[900px\\]');
    expect(table).not.toBeNull();

    const scroller = table!.closest('div');
    expect(scroller).not.toBeNull();
    expect(scroller!.className).toContain('overflow-x-auto');
    // The scroller must be the DIRECT wrapper: an intermediate element without
    // its own overflow would let the table escape and scroll the page.
    expect(scroller!.querySelector('table')).toBe(table);
  });
});
