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
      stockAvailable: true,
      bins: [{ binId: 'A-01', quantity: 12 }],
      binsAvailable: true,
      fefoLots: [],
      lotsAvailable: true,
      selectedLots: [{ lotId: 'lot-a', lotNumber: 'L-A', quantity: 2 }],
      serials: [],
      serialsAvailable: true,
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
  workflow.detail.lines[0]!.onHand = 12;
  workflow.detail.lines[0]!.stockAvailable = true;
  workflow.detail.lines[0]!.bins = [{ binId: 'A-01', quantity: 12 }];
  workflow.detail.lines[0]!.binsAvailable = true;
  workflow.detail.lines[0]!.lotsAvailable = true;
  workflow.detail.lines[0]!.serials = [];
  workflow.detail.lines[0]!.serialsAvailable = true;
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

  /*
    H1: a FAILED stock read used to be coerced to `onHand: 0`, so a transient
    Firestore error printed "0" and told the operator the product has no stock.
    The service now returns `onHand: null` + `stockAvailable: false` and the page
    distinguishes "could not verify" from "verified zero".
  */
  describe('availability is three states, not two', () => {
    // The page formats with `toLocaleString('ar-EG')`, which renders
    // Arabic-Indic digits. Asserting the ASCII literal would pass vacuously.
    const ar = (n: number) => n.toLocaleString('ar-EG', { maximumFractionDigits: 3 });

    test('an UNVERIFIED read never reads as "unavailable", and never as a number', () => {
      workflow.detail.lines[0]!.onHand = null;
      workflow.detail.lines[0]!.stockAvailable = false;
      render(page());

      // The wording must be about VERIFICATION. "غير متاح" (unavailable) asserts
      // the warehouse has none of this product, which is the opposite of what a
      // failed read means, and it would send the operator to stop picking.
      expect(screen.getByText('غير متحقَّق منه')).toBeInTheDocument();
      expect(screen.queryByText('غير متاح')).not.toBeInTheDocument();
      expect(screen.getByTitle('تعذّر التحقق من رصيد المخزون — أعد المحاولة')).toBeInTheDocument();
      // Neither the seeded figure nor a zero may appear in the availability cell.
      expect(screen.queryByText(ar(12))).not.toBeInTheDocument();
      expect(screen.queryByText(ar(0))).not.toBeInTheDocument();
    });

    test('a VERIFIED zero is shown as a real number, with no warning', () => {
      // The case that must NOT be blocked or flagged: the read succeeded and the
      // warehouse genuinely has none. Conflating this with "could not check"
      // would make a genuine stock-out look like an outage.
      workflow.detail.lines[0]!.onHand = 0;
      workflow.detail.lines[0]!.stockAvailable = true;
      render(page());

      expect(screen.getByText(ar(0))).toBeInTheDocument();
      expect(screen.queryByText('غير متحقَّق منه')).not.toBeInTheDocument();
      expect(screen.queryByText(/تعذّر التحقق من رصيد المخزون/)).not.toBeInTheDocument();
    });

    test('a VERIFIED non-zero figure is shown plainly', () => {
      workflow.detail.lines[0]!.onHand = 40;
      workflow.detail.lines[0]!.stockAvailable = true;
      render(page());

      expect(screen.getByText(ar(40))).toBeInTheDocument();
      expect(screen.queryByText('غير متحقَّق منه')).not.toBeInTheDocument();
    });

    test('a verified zero still allows recording, so the server owns the rejection', async () => {
      workflow.detail.lines[0]!.onHand = 0;
      workflow.detail.lines[0]!.stockAvailable = true;
      render(page());

      fireEvent.click(screen.getByRole('button', { name: 'تسجيل الالتقاط' }));
      fireEvent.click(screen.getByRole('button', { name: 'حفظ الالتقاط' }));

      // Fail-closed applies to UNKNOWN only. A verified zero is a trustworthy
      // answer and must reach the service, which re-validates in its own
      // transaction — that is the integrity boundary, not this page.
      await waitFor(() => expect(workflow.pickLine).toHaveBeenCalled());
    });
  });

  test('states which enrichment read failed instead of hiding the pickers', () => {
    workflow.detail.lines[0]!.lotsAvailable = false;
    workflow.detail.lines[0]!.serialsAvailable = false;
    workflow.detail.lines[0]!.binsAvailable = false;
    render(page());

    expect(screen.getByText('تعذّر التحقق من دفعات المنتج، تعذّر التحقق من مواقع التخزين، تعذّر التحقق من الأرقام التسلسلية'))
      .toBeInTheDocument();
  });

  test('blocks recording a pick while the availability reads are unverified', async () => {
    workflow.detail.lines[0]!.stockAvailable = false;
    workflow.detail.lines[0]!.lotsAvailable = false;
    render(page());

    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الالتقاط' }));

    // The dialog states the failure instead of presenting an empty picker.
    // `getAllByText` because the same reasons also appear on the table row.
    expect(screen.getAllByText(/تعذّر التحقق من رصيد المخزون — أعد المحاولة/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/تعذّر التحقق من دفعات المنتج/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'حفظ الالتقاط' }));

    await waitFor(() => expect(workflow.pickLine).not.toHaveBeenCalled());
    // The message must tell the operator to RETRY, not that stock ran out.
    expect(screen.queryByText(/لا يوجد رصيد|نفدت الكمية/)).not.toBeInTheDocument();
  });
});
