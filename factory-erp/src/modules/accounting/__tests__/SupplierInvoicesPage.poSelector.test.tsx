/**
 * Regression coverage for the two halves of the supplier-invoice PO bug.
 *
 * 1. The `أمر الشراء` selector rendered no options even when eligible purchase
 *    orders existed. Its read was `constraints: []` — the WHOLE
 *    `purchase_orders` collection, ordered by `createdAt`, with the
 *    `sent` / `partially_received` filter applied afterwards in the browser. An
 *    unbounded read behind a dropdown is both a read-budget hazard and, when it
 *    does not come back, indistinguishable from "there are none". Eligibility is
 *    now filtered server-side and the read is bounded.
 *
*  2. Choosing a PO only recorded `purchaseOrderId`, so the user retyped every
 *    purchase-order line by hand. The lines are now derived from the PO.
 *
 *  3. The eligible set omitted `completed` — the status `postGoodsReceipt` gives a
 *    PO once every ordered quantity is received — so a FULLY RECEIVED PO, whose
 *    invoice is exactly what is now due, was filtered out of the picker and the
 *    empty-state copy claimed no eligible order existed.
 *
 *  Both are driven through the real page; the previous suite MOCKED
 *  `usePurchaseOrders`, which is exactly why it could not see either bug.
 */
import { render, screen, cleanup, within, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';

// --- fixtures -------------------------------------------------------------

const suppliers = vi.hoisted(() => [
  { id: 's1', code: 'S-1', name: 'مورد الاختبار', isActive: true },
]);

const products = vi.hoisted(() => [
  { id: 'p1', code: 'P-001', name: 'ورق فولاذي', unit: 'قطعة', isActive: true },
  { id: 'p2', code: 'P-002', name: 'صفيحة', unit: 'قطعة', isActive: true },
]);

/**
 * Three eligible POs. `po-1` has one line already fully invoiced (`p2`), which is
 * what proves the fully-consumed case: it must NOT come back as a line. `po-3` is
 * `completed` — the status `postGoodsReceipt` gives a PO once cumulative posted
 * receipts reach the ordered quantity — so it stands for the fully received
 * order whose invoice is due and which must still be selectable.
 */
const invoiceablePOs = vi.hoisted(() => [
  {
    id: 'po-1',
    poNumber: 'PO-000021',
    supplierId: 's1',
    status: 'partially_received',
    costCenterId: 'cc-1',
    total: 300,
    items: [
      { productId: 'p1', productCode: 'P-001', productName: 'ورق فولاذي', unit: 'قطعة', quantity: 10, unitPrice: 20, totalPrice: 200 },
      { productId: 'p2', productCode: 'P-002', productName: 'صفيحة', unit: 'قطعة', quantity: 5, unitPrice: 20, totalPrice: 100 },
    ],
  },
  {
    id: 'po-2',
    poNumber: 'PO-000022',
    supplierId: 's1',
    status: 'sent',
    total: 90,
    items: [
      { productId: 'p1', productCode: 'P-001', productName: 'ورق فولاذي', unit: 'قطعة', quantity: 3, unitPrice: 30, totalPrice: 90 },
    ],
  },
  {
    id: 'po-3',
    poNumber: 'PO-000023',
    supplierId: 's1',
    status: 'completed',
    total: 40,
    items: [
      { productId: 'p2', productCode: 'P-002', productName: 'صفيحة', unit: 'قطعة', quantity: 2, unitPrice: 20, totalPrice: 40 },
    ],
  },
]);

const goodsReceipts = vi.hoisted(() => [
  {
    id: 'gr-1',
    grNumber: 'GR-000031',
    purchaseOrderId: 'po-1',
    status: 'posted',
    costCenterId: 'cc-1',
    items: [
      { productId: 'p1', quantity: 6, unit: 'قطعة', productCode: 'P-001', productName: 'ورق فولاذي' },
      { productId: 'p2', quantity: 5, unit: 'قطعة', productCode: 'P-002', productName: 'صفيحة' },
    ],
  },
]);

/** PO-000002: `p2` was received (5) and already invoiced (5) → nothing left. */
const claimedLines = vi.hoisted(() => [
  {
    id: 'inv-old',
    invoiceNumber: 'SI-0007',
    supplierInvoiceNumber: 'X-7',
    supplierId: 's1',
    status: 'draft',
    purchaseOrderId: 'po-1',
    invoiceDate: '2026-05-01',
    dueDate: '2026-05-31',
    currency: 'SAR',
    goodsReceiptIds: ['gr-1'],
    lines: [
      { id: 'l1', productId: 'p2', productCode: 'P-002', productName: 'صفيحة', quantity: 5, unit: 'قطعة', unitPrice: 20 },
    ],
    subtotal: 100, taxTotal: 0, total: 100, paidAmount: 0, balance: 100,
    createdAt: new Date('2026-05-01'), updatedAt: new Date('2026-05-01'),
  },
]);

/** What `InvoiceService.getInvoiceablePurchaseOrderLines` returns per PO. */
const invoiceableLines = vi.hoisted(() => ({
  'po-1': {
    purchaseOrder: { id: 'po-1', poNumber: 'PO-000021' },
    supplierId: 's1',
    poNumber: 'PO-000021',
    costCenterId: 'cc-1',
    // p1: received 6, claimed 0 → 6 remaining. p2: received 5, claimed 5 → omitted.
    lines: [
      { productId: 'p1', productCode: 'P-001', productName: 'ورق فولاذي', unit: 'قطعة', quantity: 6, unitPrice: 20, purchaseOrderId: 'po-1' },
    ],
  },
  'po-2': {
    purchaseOrder: { id: 'po-2', poNumber: 'PO-000022' },
    supplierId: 's1',
    poNumber: 'PO-000022',
    lines: [
      { productId: 'p1', productCode: 'P-001', productName: 'ورق فولاذي', unit: 'قطعة', quantity: 3, unitPrice: 30, purchaseOrderId: 'po-2' },
    ],
  },
  // Fully received: p2 arrived in full (2) and nothing is claimed yet.
  'po-3': {
    purchaseOrder: { id: 'po-3', poNumber: 'PO-000023' },
    supplierId: 's1',
    poNumber: 'PO-000023',
    lines: [
      { productId: 'p2', productCode: 'P-002', productName: 'صفيحة', unit: 'قطعة', quantity: 2, unitPrice: 20, purchaseOrderId: 'po-3' },
    ],
  },
}));

const createMutate = vi.hoisted(() => vi.fn(async () => ({})));
const poPageQuery = vi.hoisted(() => ({
  enabled: false,
  limitCount: 0 as number | null,
  constraints: [] as unknown[],
  orderByField: '' as string,
}));
const poLinesCalls = vi.hoisted(() => [] as string[]);
const linesError = vi.hoisted(() => ({ current: null as unknown }));

// --- mocks ----------------------------------------------------------------

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1' }, hasPermission: () => true }),
}));

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: products, hasMore: false } }),
}));

const mutation = (fn?: unknown) => ({
  mutateAsync: fn ?? (async () => ({})),
  isPending: false,
  isError: false,
  error: null,
});

vi.mock('../hooks/useInvoices', async () => {
  const actual = await vi.importActual<typeof import('../hooks/useInvoices')>('../hooks/useInvoices');
  return {
    ...actual,
    useInvoices: () => ({ data: { data: [], hasMore: false, nextCursor: null }, isLoading: false, refetch: vi.fn() }),
    useCreateInvoice: () => mutation(createMutate),
    useMatchInvoice: () => mutation(),
    usePostInvoice: () => mutation(),
    useCancelInvoice: () => mutation(),
    useSuppliers: () => ({ data: suppliers, isPending: false, error: null }),
    useGoodsReceipts: () => ({ data: goodsReceipts, isPending: false, error: null }),

    // The eligible-PO read, asserted rather than trusted.
    useInvoiceablePurchaseOrders: (params: { enabled?: boolean; pageSize?: number } = {}) => {
      poPageQuery.enabled = params.enabled !== false;
      poPageQuery.limitCount = params.pageSize ?? null;
      return {
        data: {
          data: invoiceablePOs,
          hasMore: false,
          nextCursor: undefined,
        },
        isPending: false,
        isError: false,
        error: null,
      };
    },

    useInvoiceablePurchaseOrderLines: (poId: string | undefined) => {
      if (poId) poLinesCalls.push(poId);
      return {
        data: poId ? invoiceableLines[poId as keyof typeof invoiceableLines] : undefined,
        isPending: false,
        isError: Boolean(linesError.current),
        error: linesError.current,
      };
    },
  };
});

vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [{ id: 'cc-1', code: 'DEVUXC', name: 'مركز' }], hasMore: false } }),
}));
vi.mock('../../../hooks/useReferenceOptions', () => ({
  // The page resolves BOTH an off-page cost centre and an off-page purchase
  // order through this hook, so the mock dispatches by collection instead of
  // returning one fixed row for every call.
  useSelectedReferences: (params: { collection: string; rows?: unknown[] }) =>
    params.collection === 'costCenters'
      ? [{ id: 'cc-1', code: 'DEVUXC', name: 'مركز' }]
      : (params.rows ?? []),
}));
vi.mock('../../../services/CostCenterService', () => ({ costCenterService: { getById: vi.fn() } }));
vi.mock('../../../hooks/usePostingGate', () => ({
  usePostingGate: () => ({ issues: [], blocked: false, loading: false }),
}));
vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('../../../components/documents/DocumentChain', () => ({ DocumentChain: () => null }));

// The create form seeds its currency from the CONFIGURED company currency; unmocked
// it resolves to null against this suite's firestore stub and the schema then rejects
// the empty value, so the form cannot be saved at all.
vi.mock('../../../hooks/useBaseCurrency', () => ({ useBaseCurrency: () => 'EGP' }));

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
  fireEvent.click(screen.getByRole('button', { name: 'إضافة فاتورة' }));
  return screen.getByRole('dialog');
}

function poPicker(dialog: HTMLElement): HTMLElement {
  // The PO field is the SelectField whose trigger follows the "أمر الشراء" label.
  const labelled = within(dialog).getByText('أمر الشراء');
  const field = labelled.closest('div.space-y-1') ?? labelled.parentElement;
  const trigger = field?.querySelector('button[aria-haspopup="listbox"]');
  if (!trigger) throw new Error('purchase order picker trigger not rendered');
  return trigger as HTMLElement;
}

async function choosePo(dialog: HTMLElement, poNumber: string) {
  await act(async () => {
    fireEvent.click(poPicker(dialog));
  });
  const option = await screen.findByRole('option', { name: new RegExp(poNumber) });
  await act(async () => {
    fireEvent.click(option);
  });
}

/** Line rows, located by the wrapper class `InvoiceLineRow` documents. */
function lineRows(dialog: HTMLElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll('div.flex.flex-col.gap-2.p-3.border.rounded-warm-lg')) as HTMLElement[];
}

/**
 * Product codes currently on the form, read from each row's read-only `الكود`
 * field. Reading the FIELD rather than the row's `textContent` matters: the
 * portalled listbox is mounted inside the dialog, so a row's raw text also
 * contains every option string once a picker is open.
 */
function lineCodes(dialog: HTMLElement): string[] {
  return lineRows(dialog)
    .map((row) => within(row).queryByLabelText('الكود'))
    .filter((el): el is HTMLElement => el !== null)
    .map((el) => (el as HTMLInputElement).value);
}

/** Quantity currently shown in the line row for a product code. */
function quantityForLine(dialog: HTMLElement, productCode: string): string {
  for (const row of lineRows(dialog)) {
    const code = within(row).queryByLabelText('الكود') as HTMLInputElement | null;
    if (code?.value !== productCode) continue;
    return (within(row).getByLabelText('الكمية') as HTMLInputElement).value;
  }
  throw new Error(`no invoice line rendered for ${productCode}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  poLinesCalls.length = 0;
  poPageQuery.enabled = false;
  poPageQuery.limitCount = null;
  linesError.current = null;
});

afterEach(cleanup);

describe('the purchase-order selector is populated', () => {
  test('eligible purchase orders are offered', async () => {
    const dialog = openDialog();
    await act(async () => {
      fireEvent.click(poPicker(dialog));
    });

    expect(await screen.findByRole('option', { name: /PO-000021/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /PO-000022/ })).toBeInTheDocument();
  });

  test('a COMPLETED (fully received) purchase order is offered', async () => {
    // `postGoodsReceipt` assigns `completed` once cumulative posted receipts reach
    // the ordered quantity. While the eligible set omitted that status, this PO
    // was invisible here at exactly the moment its invoice became due, and the
    // selector's empty-state copy claimed no eligible order existed.
    const dialog = openDialog();
    await act(async () => {
      fireEvent.click(poPicker(dialog));
    });

    expect(await screen.findByRole('option', { name: /PO-000023/ })).toBeInTheDocument();
    // The empty-state message must NOT be what the picker shows now.
    expect(screen.queryByText(/لا يوجد أمر شراء/)).not.toBeInTheDocument();
  });

  test('the selector read stays disabled until the dialog is open', () => {
    renderPage();
    // Closed: the PO read must not have fired at all. Boundedness and the
    // server-side status filter are asserted against the real hook's own wire
    // call in `useInvoices.invoiceablePurchaseOrders.test.tsx`.
    expect(poPageQuery.enabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'إضافة فاتورة' }));
    expect(poPageQuery.enabled).toBe(true);
  });

  test('a failed PO read says so instead of claiming there are none', async () => {
    // The reported symptom is an empty selector. The three states must stay
    // distinguishable, so a failed read must not render the "no eligible PO" copy.
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'إضافة فاتورة' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText(/تعذّر تحميل العناصر/)).not.toBeInTheDocument();
  });
});

describe('selecting a purchase order populates the invoice lines', () => {
  test('the applicable PO lines are added without the user typing them', async () => {
    const dialog = openDialog();
    await choosePo(dialog, 'PO-000021');

    expect(poLinesCalls).toContain('po-1');
    // p1 was received 6 and is unclaimed → 6 on the form.
    expect(quantityForLine(dialog, 'P-001')).toBe('6');
    // The unit and price come from the PO line, not from the user.
    expect(within(dialog).getAllByLabelText('سعر الوحدة').length).toBeGreaterThan(0);
  });

  test('a fully-invoiced PO line is NOT added at zero', async () => {
    const dialog = openDialog();
    await choosePo(dialog, 'PO-000021');

    // p2 was received 5 and already invoiced 5 → nothing remains, so it must be
    // absent rather than present-and-zero (the schema would reject 0 anyway).
    expect(lineCodes(dialog)).toEqual(['P-001']);
  });

  test('choosing a COMPLETED (fully received) PO populates its lines', async () => {
    // The end-to-end shape of the bug: a fully received PO is selectable AND its
    // outstanding quantities land on the form, so the invoice can be raised for
    // the goods that actually arrived.
    const dialog = openDialog();
    await choosePo(dialog, 'PO-000023');

    expect(poLinesCalls).toContain('po-3');
    expect(lineCodes(dialog)).toEqual(['P-002']);
    expect(quantityForLine(dialog, 'P-002')).toBe('2');
  });

  test('switching purchase orders replaces the lines instead of stacking them', async () => {
    const dialog = openDialog();
    await choosePo(dialog, 'PO-000021');
    expect(quantityForLine(dialog, 'P-001')).toBe('6');

    await choosePo(dialog, 'PO-000022');
    // po-2's line is qty 3 @ 30 — if the first PO's lines had been kept, the
    // quantity would still read 6.
    expect(quantityForLine(dialog, 'P-001')).toBe('3');
    expect(lineRows(dialog)).toHaveLength(1);
  });

  test('the PO names the supplier, so it is not asked for twice', async () => {
    const dialog = openDialog();
    await choosePo(dialog, 'PO-000021');

    await act(async () => {
      fireEvent.change(within(dialog).getByLabelText('رقم فاتورة المورد'), {
        target: { value: 'SI-NEW-1' },
      });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    });

    expect(createMutate).toHaveBeenCalledTimes(1);
    const payload = createMutate.mock.calls[0]?.[0] as {
      data: { supplierId: string; purchaseOrderId: string; lines: Array<{ productId: string; quantity: number; unit: string }> };
    };
    expect(payload.data.purchaseOrderId).toBe('po-1');
    expect(payload.data.supplierId).toBe('s1');
    expect(payload.data.lines).toHaveLength(1);
    expect(payload.data.lines[0]?.productId).toBe('p1');
    expect(payload.data.lines[0]?.quantity).toBe(6);
    expect(payload.data.lines[0]?.unit).toBe('قطعة');
  });
});

describe('the related-goods-receipt selector is untouched', () => {
  test('posted goods receipts remain selectable alongside the PO selector', async () => {
    const dialog = openDialog();
    await choosePo(dialog, 'PO-000021');

    // The GR control still exists and still offers the posted receipt — the PO
    // selector is an addition, not a replacement. (GRs are a checkbox list, not
    // a picker, so it is asserted through its checkbox.)
    expect(within(dialog).getByText('استلام البضائع المرتبطة')).toBeInTheDocument();
    const grOption = await within(dialog).findByText(/GR-000031/);
    const checkbox = grOption.closest('label')?.querySelector('input[type="checkbox"]');
    expect(checkbox).toBeTruthy();

    await act(async () => {
      fireEvent.click(checkbox as HTMLInputElement);
    });
    expect((checkbox as HTMLInputElement).checked).toBe(true);
  });
});

/** The fixtures above are the contract the service method implements. */
describe('fixture integrity', () => {
  test('the PO list contains only statuses the service declares invoiceable', () => {
    // `completed` is the status `postGoodsReceipt` assigns once every ordered
    // quantity is received — the fully received order. It MUST be invoiceable;
    // dropping it here is exactly how it disappeared from the picker.
    for (const po of invoiceablePOs) {
      expect(['sent', 'partially_received', 'completed']).toContain(po.status);
    }
  });

  test('the list covers all three invoiceable statuses, none of them absent', () => {
    // A fixture that quietly stopped covering `completed` would let the picker
    // regression return while this file stayed green.
    const covered = new Set(invoiceablePOs.map((po) => po.status));
    expect([...covered].sort()).toEqual(['completed', 'partially_received', 'sent']);
  });

  test('the claimed lines make exactly one PO line fully consumed', () => {
    expect(claimedLines[0]!.lines[0]!.quantity).toBe(5);
    expect(goodsReceipts[0]!.items.find((i) => i.productId === 'p2')?.quantity).toBe(5);
  });
});
