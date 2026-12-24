/**
 * A supplier-invoice line must be saveable from data the form already holds,
 * and a rejected save must say why.
 *
 * Real-runner finding: `ux.purchasing.si.createWithInheritedGR` opened
 * "إضافة فاتورة", picked a supplier, a PO, a posted GR and a product line, and
 * pressing حفظ left the dialog open with nothing on screen. Two app defects
 * combined:
 *
 * 1. `الوحدة` is a REQUIRED line field, but picking a product did not carry the
 *    product's own unit across — even though the option already carries it
 *    (`productOption({ ..., unit })`), and the sibling customer-invoice form
 *    does exactly this. The user had to retype a value the form knew.
 * 2. `handleSave` returned early on `form.trigger() === false` without
 *    surfacing a single message, so a schema rejection was completely silent.
 */
import { render, screen, cleanup, within, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';

const createMutate = vi.hoisted(() => vi.fn(async () => ({})));

const products = vi.hoisted(() => [
  { id: 'p1', code: 'P-001', name: 'ورق فولاذي', unit: 'قطعة', isActive: true },
]);

const goodsReceipts = vi.hoisted(() => [
  { id: 'gr-1', grNumber: 'GR-000009', purchaseOrderId: 'po-1', status: 'posted', items: [{ productId: 'p1' }] },
]);

const purchaseOrders = vi.hoisted(() => [
  {
    id: 'po-1',
    poNumber: 'PO-000011',
    supplierId: 's1',
    status: 'partially_received',
    costCenterId: 'cc-1',
    total: 100,
    items: [{ productId: 'p1', productCode: 'P-001', productName: 'ورق فولاذي', unit: 'قطعة', quantity: 1, unitPrice: 5 }],
  },
]);

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1' }, hasPermission: () => true }),
}));

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: products, hasMore: false } }),
}));

// The create form seeds its currency field from the CONFIGURED company currency.
// Left unmocked it resolves to null against this suite's firestore stub, the
// schema then rejects the empty value, and the form cannot be saved at all —
// which is the correct production behaviour for an unconfigured company but not
// what these line-editor tests are about.
vi.mock('../../../hooks/useBaseCurrency', () => ({
  useBaseCurrency: () => 'EGP',
}));

const mutation = (fn?: unknown) => ({
  mutateAsync: fn ?? (async () => ({})),
  isPending: false,
  isError: false,
  error: null,
});

const invoiceRows = vi.hoisted(() => ({ data: [] as Array<Record<string, unknown>> }));

vi.mock('../hooks/useInvoices', () => ({
  useInvoices: () => ({ data: { data: invoiceRows.data, hasMore: false, nextCursor: null }, isLoading: false, refetch: vi.fn() }),
  useCreateInvoice: () => mutation(createMutate),
  useMatchInvoice: () => mutation(),
  usePostInvoice: () => mutation(),
  useCancelInvoice: () => mutation(),
  useSuppliers: () => ({ data: [{ id: 's1', code: 'S-1', name: 'مورد الاختبار', isActive: true }] }),
  // The form reads eligible POs through `useInvoiceablePurchaseOrders`, which
  // returns a `{data, hasMore}` page. This suite is about line editing, so no PO
  // is preselected and the line loader stays idle.
  useInvoiceablePurchaseOrders: () => ({ data: { data: purchaseOrders, hasMore: false, nextCursor: undefined }, isPending: false, isError: false, error: null }),
  useInvoiceablePurchaseOrderLines: () => ({ data: undefined, isPending: false, isError: false, error: null }),
  useGoodsReceipts: () => ({ data: goodsReceipts }),
}));

vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [{ id: 'cc-1', code: 'DEVUXC', name: 'مركز' }], hasMore: false } }),
}));

vi.mock('../../../hooks/useReferenceOptions', () => ({
  useSelectedReferences: () => [{ id: 'cc-1', code: 'DEVUXC', name: 'مركز' }],
}));

vi.mock('../../../services/CostCenterService', () => ({ costCenterService: { getById: vi.fn() } }));
vi.mock('../../../hooks/usePostingGate', () => ({
  usePostingGate: () => ({ issues: [], blocked: false, loading: false }),
}));
vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('../../../components/documents/DocumentChain', () => ({ DocumentChain: () => null }));

const { default: SupplierInvoicesPage } = await import('../pages/SupplierInvoicesPage');

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/accounting/supplier-invoices']}>
        <SupplierInvoicesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function openDialog() {
  renderPage();
  const opener = screen.getByRole('button', { name: 'إضافة فاتورة' });
  fireEvent.click(opener);
  return screen.getByRole('dialog');
}

function addLine(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole('button', { name: 'إضافة بند' }));
  const rows = dialog.querySelectorAll('div.flex.flex-col.gap-2.p-3.border.rounded-warm-lg');
  const row = rows[rows.length - 1];
  if (!row) throw new Error('invoice line row not rendered');
  return row as HTMLElement;
}

function labelInput(container: HTMLElement, label: string): HTMLInputElement {
  const input = within(container).getByLabelText(label);
  return input as HTMLInputElement;
}

describe('SupplierInvoicesPage line unit prefill', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(cleanup);

  test('picking a product fills the required unit from the product itself', async () => {
    const dialog = openDialog();
    const row = addLine(dialog);

    const picker = row.querySelector('div.relative.space-y-1 button[aria-haspopup="listbox"]');
    if (!picker) throw new Error('product picker trigger not rendered');
    await act(async () => {
      fireEvent.click(picker);
    });
    const option = await screen.findByRole('option', { name: /ورق فولاذي/ });
    await act(async () => {
      fireEvent.click(option);
    });

    expect(labelInput(row, 'الوحدة')).toHaveValue('قطعة');
  });

  test('a line whose unit was already typed is not overwritten by a later product pick', async () => {
    const dialog = openDialog();
    const row = addLine(dialog);

    const unit = labelInput(row, 'الوحدة');
    await act(async () => {
      fireEvent.change(unit, { target: { value: 'كرتونة' } });
    });

    const picker = row.querySelector('div.relative.space-y-1 button[aria-haspopup="listbox"]');
    if (!picker) throw new Error('product picker trigger not rendered');
    await act(async () => {
      fireEvent.click(picker);
    });
    const option = await screen.findByRole('option', { name: /ورق فولاذي/ });
    await act(async () => {
      fireEvent.click(option);
    });

    expect(labelInput(row, 'الوحدة')).toHaveValue('كرتونة');
  });
});

describe('SupplierInvoicesPage validation feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(cleanup);

  test('a rejected save states the reason instead of failing silently', async () => {
    const dialog = openDialog();
    addLine(dialog);

    const save = within(dialog).getByRole('button', { name: 'حفظ' });
    await act(async () => {
      fireEvent.click(save);
    });

    expect(createMutate).not.toHaveBeenCalled();
    const alerts = within(dialog).getAllByRole('alert').map((n) => n.textContent ?? '');
    expect(alerts.join(' || ')).toContain('المورد مطلوب');
  });

  test('a complete line saves once the product supplies the unit', async () => {
    const dialog = openDialog();

    await act(async () => {
      fireEvent.change(labelInput(dialog, 'رقم فاتورة المورد'), { target: { value: 'UXSINV-1' } });
    });

    const row = addLine(dialog);
    const picker = row.querySelector('div.relative.space-y-1 button[aria-haspopup="listbox"]');
    if (!picker) throw new Error('product picker trigger not rendered');
    await act(async () => {
      fireEvent.click(picker);
    });
    const option = await screen.findByRole('option', { name: /ورق فولاذي/ });
    await act(async () => {
      fireEvent.click(option);
    });
    await act(async () => {
      fireEvent.change(labelInput(row, 'الكمية'), { target: { value: '2' } });
      fireEvent.change(labelInput(row, 'سعر الوحدة'), { target: { value: '5' } });
    });

    // The supplier select is a searchable picker; pick the only option.
    const supplierPicker = dialog.querySelector('div.relative.space-y-1 button[aria-haspopup="listbox"]');
    if (!supplierPicker) throw new Error('supplier picker trigger not rendered');
    await act(async () => {
      fireEvent.click(supplierPicker);
    });
    const supplierOption = await screen.findByRole('option', { name: /مورد الاختبار/ });
    await act(async () => {
      fireEvent.click(supplierOption);
    });

    const save = within(dialog).getByRole('button', { name: 'حفظ' });
    await act(async () => {
      fireEvent.click(save);
    });

    expect(createMutate).toHaveBeenCalledTimes(1);
    const payload = createMutate.mock.calls[0]?.[0] as {
      data: { lines: Array<{ unit: string; quantity: number; unitPrice: number; totalPrice: number; taxAmount?: number }> };
    };
    expect(payload.data.lines[0]?.unit).toBe('قطعة');
  });

  test('sends a NET line total so the service does not count the tax twice', async () => {
    // `SupplierInvoiceLine.totalPrice` is documented as "Line total (qty × unitPrice)"
    // and `InvoiceService` computes `subtotal = Σ totalPrice` then
    // `total = subtotal + taxTotal`, while `AccountingEventHandler` debits inventory
    // by `totalPrice` and VAT-input by `taxTotal`. The page used to fold the tax
    // INTO `totalPrice`, so every tax-bearing supplier invoice carried the VAT
    // twice: inventory and AP overstated while the entry still balanced, so
    // nothing errored. The intended contract is pinned by VatPosting.test.ts
    // (totalPrice 1000 + taxAmount 150 -> Dr Inventory 1000, Dr VAT 150, Cr AP 1150).
    //
    // Driven through the EDIT path, which is the only one that populates a
    // non-zero `taxAmount` (the line form's own tax input writes `taxRate`, which
    // no calculation reads). A create-from-blank fixture cannot detect the bug,
    // because `taxAmount` is 0 there and `+ (l.taxAmount ?? 0)` is a no-op.
    invoiceRows.data = [
      {
        id: 'inv-vat', invoiceNumber: 'SI-VAT-1', supplierInvoiceNumber: 'SI-VAT-1',
        supplierId: 's1', supplierName: 'مورد الاختبار',
        status: 'draft', invoiceDate: '2026-06-15', dueDate: '2026-07-15', currency: 'SAR',
        // `openEdit` copies these straight onto the form; the schema requires
        // `goodsReceiptIds` to be an array, and an undefined value fails the
        // whole parse before the save handler ever runs.
        goodsReceiptIds: [], purchaseOrderId: '', paymentTerms: '', costCenterId: 'cc-1',
        subtotal: 1000, taxTotal: 150, total: 1150, discountAmount: 0,
        paidAmount: 0, balance: 1150, createdAt: new Date('2026-06-15'), updatedAt: new Date('2026-06-15'),
        lines: [
          {
            id: 'l1', productId: 'p1', productCode: 'PC-1', productName: 'ورق فولاذي',
            quantity: 10, unit: 'pcs', unitPrice: 100, taxRate: 15, taxAmount: 150,
          },
        ],
      },
    ];
    renderPage();

    const editBtn = await screen.findByRole('button', { name: /تعديل|تعديل الفاتورة/ });
    await act(async () => {
      fireEvent.click(editBtn);
    });
    const dialog = await screen.findByRole('dialog');

    const save = within(dialog).getByRole('button', { name: 'حفظ' });
    await act(async () => {
      fireEvent.click(save);
    });

    expect(createMutate).toHaveBeenCalledTimes(1);
    const payload = createMutate.mock.calls[0]?.[0] as {
      data: { lines: Array<{ quantity: number; unitPrice: number; totalPrice: number; taxAmount?: number }> };
    };
    const line = payload.data.lines[0]!;
    expect(line.quantity).toBe(10);
    expect(line.unitPrice).toBe(100);
    expect(line.taxAmount).toBe(150);
    // NET: 10 × 100. `InvoiceService` adds the 150 of taxTotal on top to reach 1150.
    // The bug produced 1150 here, which would have made the service's total 1300.
    expect(line.totalPrice).toBe(1000);
    expect(line.totalPrice).toBe(line.quantity * line.unitPrice);
  });
});
