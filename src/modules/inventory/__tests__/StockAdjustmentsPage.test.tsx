import { render, screen, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StockAdjustmentsPage from '../pages/StockAdjustmentsPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import type { StockMovement } from '../../../types/firebase/stock_movements';

// Firebase-free: cut every service/hook chain at the module boundary.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: null, hasPermission: () => true }),
}));

vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({
  auth: {},
  db: {},
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('../../../hooks/useGeneralSettings', () => ({
  useDefaultWarehouseId: () => undefined,
  useExpiryAlertDays: () => 30,
  DEFAULT_EXPIRY_ALERT_DAYS: 30,
}));

const snapshotMovement = {
  id: 'mv-new',
  productId: 'p-1',
  warehouseId: 'w-1',
  movementType: 'adjustment',
  quantity: 15,
  oldQuantity: 10,
  newQuantity: 25,
  referenceType: 'stock_adjustment',
  referenceId: 'ADJ-000007',
  notes: 'Count correction',
  createdBy: 'user-1',
} as StockMovement;

// Legacy doc written before oldQuantity/newQuantity existed.
const legacyMovement = {
  id: 'mv-legacy',
  productId: 'p-1',
  warehouseId: 'w-1',
  movementType: 'adjustment',
  quantity: -5,
  referenceType: 'stock_adjustment',
  referenceId: 'ADJ-legacy',
  notes: 'Old adjustment',
  createdBy: 'user-1',
} as StockMovement;

const listStub = {
  data: { data: [snapshotMovement, legacyMovement], lastCursor: null, hasMore: false },
  isLoading: false,
  error: null,
  refetch: vi.fn(),
};

vi.mock('../hooks/useInventory', () => ({
  useMovementList: () => listStub,
  useCreateAdjustment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useStockLevel: () => ({ data: null, isLoading: false }),
}));

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [{ id: 'p-1', code: 'P-001', name: 'منتج ١', unit: 'كجم' }] } }),
}));

vi.mock('../../../hooks/useWarehouses', () => ({
  useWarehouseList: () => ({ data: { data: [{ id: 'w-1', code: 'W-001', name: 'مستودع ١' }] } }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage(initialEntries?: string[]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <StockAdjustmentsPage />
    </MemoryRouter>,
  );
}

describe('StockAdjustmentsPage before/after column', () => {
  test('shows the قبل / بعد header around a mirrored chevron', () => {
    renderPage();
    // C12: the bare `←` was replaced by an SVG chevron with `rtl:scale-x-[-1]`,
    // so the two labels are now separate nodes in an explicit flex row.
    expect(screen.getByText('قبل')).toBeInTheDocument();
    expect(screen.getByText('بعد')).toBeInTheDocument();
    const header = screen.getByText('قبل').closest('th')!;
    expect(header.querySelector('svg')).toBeTruthy();
    expect(header.querySelector('svg')?.getAttribute('class')).toContain('rtl:scale-x-[-1]');
  });

  test('snapshot row shows before and after values with unit', () => {
    renderPage();
    const row = screen.getByText('ADJ-000007').closest('tr')!;
    expect(row).toBeDefined();
    const cells = within(row);
    // Before and after values with unit; delta column keeps its signed value.
    //
    // C3/C12: the signed delta is now `<bdi dir="ltr">+15</bdi> كجم`, i.e. the
    // sign and the digits are one isolate and the unit is a sibling text node.
    // Testing Library's default `getByText` only concatenates DIRECT text-node
    // children, so it can no longer see the composed string; match on the
    // element's full `textContent` instead.
    expect(cells.getByText('10 كجم')).toBeInTheDocument();
    expect(cells.getByText('25 كجم')).toBeInTheDocument();
    expect(cells.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '+15 كجم')).toBeInTheDocument();
  });

  test('legacy row without snapshot fields renders gracefully', () => {
    renderPage();
    const row = screen.getByText('ADJ-legacy').closest('tr')!;
    expect(row).toBeDefined();
    const cells = within(row);
    // Delta still renders; before/after cell falls back to a dash
    // (second dash in the row is the empty createdAt cell).
    expect(cells.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '-5 كجم')).toBeInTheDocument();
    expect(cells.getAllByText('—')).toHaveLength(2);
  });
});

describe('StockAdjustmentsPage signed values are bidi-isolated (C3)', () => {
  // C3 (CRITICAL): a sign character written BEFORE a Latin digit run inside an
  // RTL paragraph is bidi-neutral and gets placed on the WRONG side — a stock
  // write-off of 5 rendered `5-` and read as a stock increase. The sign must
  // live INSIDE the same `dir="ltr"` isolate as the digits.
  test('the negative delta puts the minus inside the same dir="ltr" isolate as the digits', () => {
    renderPage();
    const row = screen.getByText('ADJ-legacy').closest('tr')!;
    const delta = within(row).getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '-5 كجم');

    // The numeric run is its own element, and it carries the sign itself.
    const isolate = delta.querySelector('bdi[dir="ltr"]')!;
    expect(isolate).not.toBeNull();
    expect(isolate.textContent).toBe('-5');
    // Nothing renders a bare sign outside that isolate.
    expect(delta.textContent).toBe('-5 كجم');
  });

  test('the positive delta keeps its plus inside the isolate too', () => {
    renderPage();
    const row = screen.getByText('ADJ-000007').closest('tr')!;
    const delta = within(row).getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '+15 كجم');
    const isolate = delta.querySelector('bdi[dir="ltr"]')!;
    expect(isolate.textContent).toBe('+15');
  });
});

describe('StockAdjustmentsPage responsive column policy (E2)', () => {
  test('secondary columns carry a hidden …:table-cell class on both th and td', () => {
    renderPage();
    // `meta.className` is applied by DataTable to BOTH the header and the body
    // cell, so the column disappears rather than being squeezed.
    for (const header of Array.from(document.querySelectorAll('th'))) {
      const label = header.textContent ?? '';
      if (['المستودع', 'نوع المرجع', 'بواصلة'].includes(label.trim()) || label.trim() === 'بواسطة') {
        expect(header.className).toMatch(/hidden (md|lg):table-cell/);
      }
    }
    // The identity and action columns are never hidden.
    expect(screen.getByText('النوع').closest('th')!.className).not.toMatch(/hidden/);
    expect(screen.getByText('ملاحظات').closest('th')!.className).not.toMatch(/hidden/);
  });

  test('the free-text notes column is capped and titled (E7/D5)', () => {
    renderPage();
    const notesHeader = screen.getByText('ملاحظات').closest('th')!;
    expect(notesHeader.className).toContain('max-w-[220px]');
    const notes = within(screen.getByText('ADJ-000007').closest('tr')!).getByText('Count correction');
    expect(notes.className).toContain('truncate');
    expect(notes).toHaveAttribute('title', 'Count correction');
  });
});

describe('StockAdjustmentsPage ?search= deep-link (verify: already isolates)', () => {
  test('prefills the existing search box from ?search= (server prefix on the ADJ number isolates)', () => {
    // Adjustment referenceIds ARE the ADJ numbers (createAdjustment writes
    // referenceId = documentNumberService.next('ADJ')), and listMovements
    // prefix-searches referenceId — so a full ADJ number isolates server-side.
    renderPage(['/inventory/adjustments?search=ADJ-000007']);
    expect(screen.getByPlaceholderText('بحث في التعديلات...')).toHaveValue('ADJ-000007');
    expect(screen.getByText('ADJ-000007')).toBeInTheDocument();
  });
});
