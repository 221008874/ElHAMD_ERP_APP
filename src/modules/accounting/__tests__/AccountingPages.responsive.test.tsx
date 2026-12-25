/**
 * Layout regression tests for the accounting list pages and the line-item
 * editors.
 *
 * Two defects are pinned here:
 *
 *  - B25 (CRITICAL-class): a line row was a non-wrapping `flex gap-2` holding a
 *    product picker plus four fixed-width numeric fields and a total — ~450px of
 *    content inside a 240px dialog body at 320px, so tax, discount and delete
 *    were off screen. The picker also had no `min-w-0`, so it could not shrink
 *    below its longest option label.
 *  - E2: these tables have 9–11 columns and nothing was hidden at any
 *    breakpoint. Identity / status / actions must survive at every width; the
 *    secondary columns come back at `md` / `lg`. The shared DataTable pins the
 *    actions column, so hiding a secondary one cannot strand the row actions.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom';

const rows = vi.hoisted(() => [
  {
    id: 'x1', invoiceNumber: 'DOC-000001', supplierInvoiceNumber: 'SUP-1',
    customerId: 'p1', customerName: 'طرف أ', supplierName: 'طرف أ',
    invoiceDate: { toDate: () => new Date('2026-01-05') }, dueDate: { toDate: () => new Date('2026-02-05') },
    deliveryId: null, deliveryNumber: 'DLV-1', salesOrderId: null, salesOrderNumber: 'SO-1',
    purchaseOrderId: 'po1', purchaseOrderNumber: 'PO-001', goodsReceiptIds: ['gr1'],
    status: 'draft', postedEntryId: null, matchStatus: 'pending', currency: 'SAR',
    subtotal: 1000, taxTotal: 150, total: 1150, discountTotal: 0,
    paidAmount: 0, balance: 1150, unallocatedAmount: 400, accountId: 'a1', accountCode: '1110',
    accountName: 'النقدية', method: 'bank_transfer', direction: 'payable', amount: 1150,
    baseAmount: 1150, totalAllocated: 0, paymentNumber: 'PAY-000001', allocations: [], notes: null,
    lines: [{ id: 'l1', productId: 'p1', productCode: 'P-1', productName: 'صنف', unit: 'قطعة', quantity: 2, unitPrice: 500, totalPrice: 1000, taxAmount: 0, discountAmount: 0 }],
  },
]);

const mutation = () => ({ mutateAsync: async () => ({}), isPending: false });

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
}));
vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('../../../services/CustomerInvoiceService', () => ({
  customerInvoiceService: { assertWithinCreditLimit: async () => {} },
}));
vi.mock('../../../components/documents/DocumentChain', () => ({ DocumentChain: () => null }));
// Deterministic company currency for the invoice forms this suite renders; the
// real hook would query firestore, which is stubbed to `{}` here.
vi.mock('../../../hooks/useBaseCurrency', () => ({ useBaseCurrency: () => 'EGP' }));
vi.mock('../../../hooks/usePostingGate', () => ({
  usePostingGate: () => ({ loading: false, blocked: false, issues: [] }),
}));
vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [{ id: 'p1', code: 'P-1', name: 'صنف', unit: 'قطعة' }], hasMore: false } }),
}));
vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [], hasMore: false } }),
}));
vi.mock('../../../hooks/useReferenceOptions', () => ({
  useSelectedReferences: () => [],
}));
vi.mock('../../../services/CostCenterService', () => ({ costCenterService: { getById: vi.fn() } }));
vi.mock('../../sales/hooks/useSales', () => ({ useSalesDeliveries: () => ({ data: [] }) }));

vi.mock('../hooks/useCustomerInvoices', () => ({
  useCustomerInvoices: () => ({ data: { data: rows, hasMore: false }, isLoading: false, error: null, refetch: () => {} }),
  useCreateCustomerInvoice: mutation,
  useUpdateCustomerInvoice: mutation,
  usePostCustomerInvoice: mutation,
  useCancelCustomerInvoice: mutation,
  useCustomers: () => [],
}));

vi.mock('../hooks/useInvoices', () => ({
  useInvoices: () => ({ data: { data: rows, hasMore: false, nextCursor: null }, isLoading: false, error: null, refetch: () => {} }),
  useCreateInvoice: mutation,
  useMatchInvoice: mutation,
  usePostInvoice: mutation,
  useCancelInvoice: mutation,
  useSuppliers: () => [],
  // The form's PO read is `useInvoiceablePurchaseOrders` (bounded, filtered
  // server-side); it returns a `{data, hasMore}` page, not a bare array.
  useInvoiceablePurchaseOrders: () => ({ data: { data: [], hasMore: false, nextCursor: undefined }, isPending: false, isError: false, error: null }),
  useInvoiceablePurchaseOrderLines: () => ({ data: undefined, isPending: false, isError: false, error: null }),
  useGoodsReceipts: () => [],
}));

vi.mock('../hooks/usePayments', () => ({
  usePayments: () => ({ data: { data: rows, hasMore: false, nextCursor: null }, isLoading: false, error: null, refetch: () => {} }),
  useCreatePayment: mutation,
  useUpdatePayment: mutation,
  usePostPayment: mutation,
  useCancelPayment: mutation,
  useReversePayment: mutation,
  useApplyAdvance: mutation,
  useMarkCleared: mutation,
  useMarkBounced: mutation,
  useSuppliers: () => [],
  useCustomers: () => [],
  usePostingAccounts: () => [],
  useInvoicesForPayment: () => ({ data: { invoices: [], truncated: false } }),
  paymentMethods: [{ value: 'bank_transfer', label: 'تحويل بنكي' }],
}));

vi.mock('../hooks/useAccounts', () => ({ useAccountingSettings: () => ({ data: { currency: 'SAR' } }) }));

const { default: CustomerInvoicesPage } = await import('../pages/CustomerInvoicesPage');
const { default: SupplierInvoicesPage } = await import('../pages/SupplierInvoicesPage');
const { default: PaymentsPage } = await import('../pages/PaymentsPage');

function renderPage(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => cleanup());
afterEach(() => cleanup());

/** Column header cells of the (single) table on the page. */
function headers(): HTMLElement[] {
  return Array.from(document.querySelectorAll('table thead th')) as HTMLElement[];
}

function bodyCell(index: number): HTMLElement {
  const cells = Array.from(document.querySelectorAll('table tbody tr'))[0]!.querySelectorAll('td');
  return cells[index] as HTMLElement;
}

describe('customer invoice line editor (B25 + C10)', () => {
  async function openLineEditor(): Promise<HTMLElement> {
    renderPage(<CustomerInvoicesPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'إضافة فاتورة' }));
    });
    const dialog = screen.getByRole('dialog');
    const row = dialog.querySelector('div.flex.flex-wrap.items-end') as HTMLElement;
    expect(row).not.toBeNull();
    return row;
  }

  test('the line row wraps and the product picker can shrink', async () => {
    const row = await openLineEditor();
    expect(row.className).toContain('flex-wrap');

    const picker = row.querySelector('div.relative') as HTMLElement;
    expect(picker.className).toContain('min-w-0');
    expect(picker.className).toContain('basis-full');
    // `grow` + a real basis, not `flex-1`: the shorthand sets flex-basis to 0
    // (so the picker could be squeezed away) and tailwind-merge would drop the
    // basis utility entirely.
    expect(picker.className).toContain('sm:grow');
    expect(picker.className).toContain('sm:basis-[13rem]');
  });

  test('the numeric fields sit in a responsive grid, not one long line', async () => {
    const row = await openLineEditor();
    const grid = row.querySelector('div.grid') as HTMLElement;
    expect(grid).not.toBeNull();
    expect(grid.className).toContain('grid-cols-2');
    expect(grid.className).toContain('sm:grid-cols-4');
  });

  test('the line total is text-end, unshrinkable and nowrap — not text-right (C10)', async () => {
    const row = await openLineEditor();
    const total = Array.from(row.querySelectorAll('span')).find((s) => s.className.includes('min-w-[6rem]')) as HTMLElement;
    expect(total).toBeDefined();
    expect(total.className).toContain('text-end');
    expect(total.className).not.toContain('text-right');
    expect(total.className).not.toMatch(/\bw-24\b/);
    expect(total.className).toContain('shrink-0');
    expect(total.className).toContain('whitespace-nowrap');
    expect(total.className).toContain('tabular-nums');
  });
});

describe('supplier invoice line editor (B25 + C8)', () => {
  test('the line row wraps, the picker shrinks and the trash sits on the LOGICAL end', async () => {
    renderPage(<SupplierInvoicesPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'إضافة فاتورة' }));
    });
    const dialog = screen.getByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'إضافة بند' }));
    });

    const row = dialog.querySelector('div.flex.flex-wrap.items-end') as HTMLElement;
    expect(row).not.toBeNull();
    expect(row.className).toContain('flex-wrap');

    const picker = row.querySelector('div.relative') as HTMLElement;
    expect(picker.className).toContain('min-w-0');
    expect(picker.className).toContain('basis-full');

    // C8: `ml-auto` is a PHYSICAL margin — in RTL `ml` is the right edge, the
    // same edge the picker already occupies, so "push to the far end" was
    // inverted and the trash icon landed on top of the product picker.
    const remove = within(row).getByRole('button', { name: 'حذف البند' });
    expect(remove.className).toContain('ms-auto');
    expect(remove.className).not.toContain('ml-auto');
    expect(remove.className).not.toContain('mr-auto');

    // Fixed input widths overflowed their grid cell and drew the neighbouring
    // field's border on top of them. The inputs fill the cell now.
    const qty = within(row).getByLabelText('الكمية') as HTMLElement;
    expect(qty.className).toContain('w-full');
    expect(qty.className).not.toContain('sm:w-24');
  });
});

describe('customer invoice line editor', () => {
  test('numeric inputs fill their grid cell instead of a fixed width that overlapped', async () => {
    renderPage(<CustomerInvoicesPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'إضافة فاتورة' }));
    });
    const dialog = screen.getByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'إضافة بند' }));
    });

    // The form opens with one line and «إضافة بند» adds another: scope to the
    // first row's controls.
    const qty = within(dialog).getAllByLabelText('الكمية')[0] as HTMLElement;
    expect(qty.className).toContain('w-full');
    expect(qty.className).not.toContain('sm:w-20');
    const price = within(dialog).getAllByLabelText('السعر')[0] as HTMLElement;
    expect(price.className).toContain('w-full');
    expect(price.className).not.toContain('sm:w-24');

    // A real basis, so a tight row wraps rather than squeezing the grid below
    // the width of its own fields (`flex-1` would be basis 0).
    const grid = qty.closest('.grid') as HTMLElement;
    expect(grid.className).toContain('sm:basis-[18rem]');
  });
});

describe('payment allocation row (B25)', () => {
  test('the allocation row wraps and the invoice picker can shrink', async () => {
    renderPage(<PaymentsPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'إضافة دفعة' }));
    });
    const dialog = screen.getByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'إضافة توزيع' }));
    });

    const row = dialog.querySelector('div.flex.flex-wrap.items-end') as HTMLElement;
    expect(row).not.toBeNull();
    expect(row.className).toContain('flex-wrap');

    const picker = row.querySelector('div.relative') as HTMLElement;
    expect(picker.className).toContain('min-w-0');
    expect(picker.className).toContain('basis-full');

    const amount = within(row).getByLabelText('المبلغ المخصص') as HTMLElement;
    expect(amount.className).toContain('w-full');
    expect(amount.className).toContain('sm:w-32');
  });
});

describe('secondary columns are hidden below a breakpoint (E2)', () => {
  test('customer invoices: dates and the delivery pair are hidden, actions are not', () => {
    renderPage(<CustomerInvoicesPage />);
    const byLabel = (label: string) => headers().find((h) => h.textContent?.includes(label))!;

    expect(byLabel('التاريخ').className).toContain('hidden');
    expect(byLabel('التاريخ').className).toContain('md:table-cell');
    expect(byLabel('الاستحقاق').className).toContain('lg:table-cell');
    expect(byLabel('أمر البيع').className).toContain('lg:table-cell');

    // Never hide the actions column — the shared DataTable pins it.
    const actions = byLabel('الإجراءات');
    expect(actions.className).not.toContain('hidden');
    expect(actions.className).toContain('sticky');
  });

  test('supplier invoices: five secondary columns are hidden, actions are not', () => {
    renderPage(<SupplierInvoicesPage />);
    const byLabel = (label: string) => headers().find((h) => h.textContent?.includes(label))!;

    for (const label of ['فاتورة المورد', 'الاستحقاق', 'المطابقة', 'أمر الشراء']) {
      expect(byLabel(label).className, label).toContain('hidden');
    }
    const actions = byLabel('الإجراءات');
    expect(actions.className).not.toContain('hidden');
    expect(actions.className).toContain('sticky');
  });

  test('payments: direction and method are hidden on phones, the amount stays', () => {
    renderPage(<PaymentsPage />);
    const byLabel = (label: string) => headers().find((h) => h.textContent?.includes(label))!;

    expect(byLabel('النوع').className).toContain('hidden');
    expect(byLabel('الطريقة').className).toContain('lg:table-cell');
    expect(byLabel('المبلغ').className).not.toContain('hidden');
    expect(byLabel('الحالة').className).not.toContain('hidden');
    expect(byLabel('الإجراءات').className).not.toContain('hidden');
  });

  test('money columns are end-aligned and carry the numeric meta classes', () => {
    renderPage(<CustomerInvoicesPage />);
    const total = headers().find((h) => h.textContent === 'المبلغ')!;
    expect(total.className).toContain('text-end');
    expect(total.className).toContain('tabular-nums');
    expect(total.className).toContain('whitespace-nowrap');

    // The same classes land on the body cell (DataTable applies meta to both).
    const cell = bodyCell(headers().indexOf(total));
    expect(cell.className).toContain('text-end');
    expect(cell.className).toContain('tabular-nums');
    expect(cell.className).toContain('whitespace-nowrap');
  });

  test('the actions cell wraps instead of overflowing its pinned column', () => {
    renderPage(<CustomerInvoicesPage />);
    const actions = bodyCell(headers().findIndex((h) => h.textContent === 'الإجراءات'));
    const box = actions.firstElementChild as HTMLElement;
    expect(box.className).toContain('flex-wrap');
  });

  test('a Latin document number is an isolated LTR run with a title', () => {
    renderPage(<CustomerInvoicesPage />);
    const cell = bodyCell(0);
    const code = cell.firstElementChild as HTMLElement;
    expect(code.getAttribute('dir')).toBe('ltr');
    expect(code.className).toContain('truncate');
    expect(code.className).toMatch(/max-w-\[\d+px\]/);
    expect(code.getAttribute('title')).toBe('DOC-000001');
  });
});
