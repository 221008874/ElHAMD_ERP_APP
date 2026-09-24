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
  test('shows the قبل ← بعد header', () => {
    renderPage();
    expect(screen.getByText('قبل ← بعد')).toBeInTheDocument();
  });

  test('snapshot row shows before and after values with unit', () => {
    renderPage();
    const row = screen.getByText('ADJ-000007').closest('tr')!;
    expect(row).toBeDefined();
    const cells = within(row);
    // Before and after values with unit; delta column keeps its signed value.
    expect(cells.getByText('10 كجم')).toBeInTheDocument();
    expect(cells.getByText('25 كجم')).toBeInTheDocument();
    expect(cells.getByText('+15 كجم')).toBeInTheDocument();
  });

  test('legacy row without snapshot fields renders gracefully', () => {
    renderPage();
    const row = screen.getByText('ADJ-legacy').closest('tr')!;
    expect(row).toBeDefined();
    const cells = within(row);
    // Delta still renders; before/after cell falls back to a dash
    // (second dash in the row is the empty createdAt cell).
    expect(cells.getByText('-5 كجم')).toBeInTheDocument();
    expect(cells.getAllByText('—')).toHaveLength(2);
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
