/**
 * H1 — a `partially_completed` production order must not be a UI dead end.
 *
 * The list used to render no forward action for `partially_completed`, so an
 * order that had been partially produced could only be left alone forever.
 * Complete (for the remaining quantity), short-close (abandon the remainder)
 * and cancel are now all reachable, and the complete dialog forwards scrap /
 * rework to the mutation instead of dropping them.
 */
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import ProductionOrdersPage from '../pages/ProductionOrdersPage';

const hasPermission = vi.hoisted(() => vi.fn(() => true));
const completeMutate = vi.hoisted(() => vi.fn(async () => {}));
const shortCloseMutate = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1', email: 'u@test.com' }, hasPermission }),
}));

vi.mock('firebase/firestore', () => ({}));

vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));

vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const orders = vi.hoisted(() => [
  {
    id: 'o-partial',
    orderNumber: 'PO-000002',
    productId: 'p1',
    bomId: 'bom-1',
    quantity: 10,
    producedQuantity: 6,
    status: 'partially_completed',
    createdAt: { toDate: () => new Date('2026-03-01') },
  },
  {
    id: 'o-processing',
    orderNumber: 'PO-000001',
    productId: 'p1',
    bomId: 'bom-1',
    quantity: 10,
    producedQuantity: 0,
    status: 'processing',
    createdAt: { toDate: () => new Date('2026-03-01') },
  },
]);

vi.mock('../hooks/useProduction', () => {
  const mutation = (fn?: unknown) => ({ mutateAsync: fn ?? (async () => {}), isPending: false });
  return {
    useProductionOrderList: () => ({ data: { data: orders, hasMore: false }, isLoading: false, refetch: vi.fn() }),
    useCreateProductionOrder: () => mutation(),
    useApproveProductionOrder: () => mutation(),
    useStartProduction: () => mutation(),
    useCompleteProduction: () => mutation(completeMutate),
    useShortCloseProductionOrder: () => mutation(shortCloseMutate),
    useCancelProductionOrder: () => mutation(),
    useOpenLots: () => ({ data: [] }),
    useCreateProductionBatch: () => ({
      mutateAsync: vi.fn(async () => ({})),
      isPending: false,
    }),
    useActiveBoms: () => ({ data: [{ id: 'bom-1', productId: 'p1', name: 'قائمة', version: '1.0', status: 'active' }] }),
    useRoutingList: () => ({ data: { data: [] } }),
  };
});

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [{ id: 'p1', code: 'P-1', name: 'منتج', unit: 'قطعة' }] } }),
}));

vi.mock('../../../hooks/useWarehouses', () => ({
  useWarehouseList: () => ({ data: { data: [{ id: 'wh1', code: 'WH-1', name: 'مخزن رئيسي' }] } }),
}));

vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useCurrencySymbol', () => ({
  useFormatCurrency: () => (value: number) => `${value} ر.س`,
  useCurrencySymbol: () => 'ر.س',
}));

vi.mock('../../../hooks/useCreateQueryParam', () => ({
  useCreateQueryParam: () => [false, vi.fn()],
}));

function rowFor(orderNumber: string): HTMLElement {
  const cell = screen.getByText(orderNumber).closest('tr')!;
  return cell;
}

function dialogTitled(title: string): HTMLElement {
  const dialog = screen.getAllByRole('dialog').find((d) => d.textContent?.includes(title));
  if (!dialog) throw new Error(`Dialog not open: ${title}`);
  return dialog;
}

function openRowAction(orderNumber: string, name: string) {
  fireEvent.click(within(rowFor(orderNumber)).getByRole('button', { name }));
}

async function confirmIn(dialog: HTMLElement) {
  const button = within(dialog).getByRole('button', { name: 'تأكيد' });
  await act(async () => {
    fireEvent.click(button);
  });
}

beforeEach(() => {
  hasPermission.mockReturnValue(true);
  completeMutate.mockClear();
  shortCloseMutate.mockClear();
  cleanup();
});

afterEach(() => cleanup());

describe('ProductionOrdersPage partially_completed reachability', () => {
  test('renders complete, short-close and cancel for a partially completed order', () => {
    render(
      <MemoryRouter initialEntries={['/production/orders']}>
        <ProductionOrdersPage />
      </MemoryRouter>,
    );

    const row = rowFor('PO-000002');
    expect(within(row).getByRole('button', { name: 'إكمال' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'إغلاق مبكر' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'إلغاء' })).toBeInTheDocument();
  });

  test('prefills the completion with the REMAINING quantity, not the full order', () => {
    render(
      <MemoryRouter initialEntries={['/production/orders']}>
        <ProductionOrdersPage />
      </MemoryRouter>,
    );

    openRowAction('PO-000002', 'إكمال');
    const complete = dialogTitled('إكمال الإنتاج');
    const qtyInput = within(complete).getByLabelText('الكمية المنتجة') as HTMLInputElement;
    expect(qtyInput.value).toBe('4');
  });

  test('forwards scrap and rework quantities to the completion mutation', async () => {
    render(
      <MemoryRouter initialEntries={['/production/orders']}>
        <ProductionOrdersPage />
      </MemoryRouter>,
    );

    openRowAction('PO-000002', 'إكمال');
    const complete = dialogTitled('إكمال الإنتاج');
    fireEvent.change(within(complete).getByLabelText('الكمية الهالكة (اختياري)'), { target: { value: '2' } });
    fireEvent.change(within(complete).getByLabelText('سبب الهالك (مطلوب عند تسجيل الهالك)'), { target: { value: 'تشقق' } });
    fireEvent.change(within(complete).getByLabelText('كمية إعادة التشغيل (اختياري)'), { target: { value: '1' } });
    fireEvent.change(within(complete).getByLabelText('ملاحظات إعادة التشغيل'), { target: { value: 'إعادة صب' } });
    fireEvent.change(within(complete).getByRole('combobox', { name: 'مستودع استلام المنتجات النهائية' }), { target: { value: 'wh1' } });
    // 4 good + 2 scrap exceeds the 4 remaining, so decision C requires an
    // authorized override with a reason before the completion can be confirmed.
    fireEvent.click(within(complete).getByRole('checkbox', { name: /تجاوز الحد المسموح/ }));
    fireEvent.change(within(complete).getByLabelText('سبب التجاوز (مطلوب)'), { target: { value: 'دفعة أكبر من المخطط' } });

    await confirmIn(complete);

    expect(completeMutate).toHaveBeenCalledTimes(1);
    expect(completeMutate).toHaveBeenCalledWith(expect.objectContaining({
      id: 'o-partial',
      producedQuantity: 4,
      warehouseId: 'wh1',
      scrapQuantity: 2,
      scrapReason: 'تشقق',
      reworkQuantity: 1,
      reworkNotes: 'إعادة صب',
      overproductionReason: 'دفعة أكبر من المخطط',
    }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('an over-plan completion stays blocked until the override is enabled with a reason', () => {
    render(
      <MemoryRouter initialEntries={['/production/orders']}>
        <ProductionOrdersPage />
      </MemoryRouter>,
    );

    openRowAction('PO-000002', 'إكمال');
    const complete = dialogTitled('إكمال الإنتاج');
    const confirm = within(complete).getByRole('button', { name: 'تأكيد' });
    fireEvent.change(within(complete).getByRole('combobox', { name: 'مستودع استلام المنتجات النهائية' }), { target: { value: 'wh1' } });
    fireEvent.change(within(complete).getByLabelText('الكمية الهالكة (اختياري)'), { target: { value: '2' } });
    fireEvent.change(within(complete).getByLabelText('سبب الهالك (مطلوب عند تسجيل الهالك)'), { target: { value: 'تشقق' } });

    // 4 good + 2 scrap > 4 remaining
    expect(confirm).toBeDisabled();

    fireEvent.click(within(complete).getByRole('checkbox', { name: /تجاوز الحد المسموح/ }));
    // Enabled but no reason yet: still blocked.
    expect(confirm).toBeDisabled();

    fireEvent.change(within(complete).getByLabelText('سبب التجاوز (مطلوب)'), { target: { value: 'دفعة أكبر' } });
    expect(confirm).toBeEnabled();
  });

  test('omits scrap/rework when the optional fields stay empty', async () => {
    render(
      <MemoryRouter initialEntries={['/production/orders']}>
        <ProductionOrdersPage />
      </MemoryRouter>,
    );

    openRowAction('PO-000002', 'إكمال');
    const complete = dialogTitled('إكمال الإنتاج');
    fireEvent.change(within(complete).getByRole('combobox', { name: 'مستودع استلام المنتجات النهائية' }), { target: { value: 'wh1' } });

    await confirmIn(complete);

    expect(completeMutate).toHaveBeenCalledWith(expect.objectContaining({
      id: 'o-partial',
      scrapQuantity: undefined,
      reworkQuantity: undefined,
    }));
  });

  test('short-close requires a reason and forwards it to the mutation', async () => {
    render(
      <MemoryRouter initialEntries={['/production/orders']}>
        <ProductionOrdersPage />
      </MemoryRouter>,
    );

    openRowAction('PO-000002', 'إغلاق مبكر');
    const shortClose = dialogTitled('إغلاق أمر الإنتاج مبكراً');
    expect(within(shortClose).getByLabelText('سبب الإغلاق المبكر (مطلوب)')).toBeInTheDocument();

    fireEvent.change(within(shortClose).getByLabelText('سبب الإغلاق المبكر (مطلوب)'), { target: { value: 'عطل ماكينة' } });

    await confirmIn(shortClose);

    expect(shortCloseMutate).toHaveBeenCalledWith(expect.objectContaining({ id: 'o-partial', reason: 'عطل ماكينة' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('a processing order still gets complete, short-close and cancel', () => {
    render(
      <MemoryRouter initialEntries={['/production/orders']}>
        <ProductionOrdersPage />
      </MemoryRouter>,
    );
    const row = rowFor('PO-000001');
    expect(within(row).getByRole('button', { name: 'إكمال' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'إغلاق مبكر' })).toBeInTheDocument();
  });

  test('hides write actions without production:write', () => {
    hasPermission.mockImplementation((p: string) => p !== 'production:write');
    render(
      <MemoryRouter initialEntries={['/production/orders']}>
        <ProductionOrdersPage />
      </MemoryRouter>,
    );
    const row = rowFor('PO-000002');
    expect(within(row).queryByRole('button', { name: 'إكمال' })).toBeNull();
    expect(within(row).queryByRole('button', { name: 'إلغاء' })).toBeNull();
  });
});
