import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RequisitionsPage from '../pages/RequisitionsPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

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

vi.mock('../hooks/useProcurement', () => {
  const list = { data: { data: [], lastCursor: null, hasMore: false }, isLoading: false, error: null, refetch: () => {} };
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    useRequisitionList: () => list,
    usePurchaseOrderList: () => ({ data: { data: [] } }),
    useCreateRequisition: mutation,
    useSubmitRequisition: mutation,
    useApproveRequisition: mutation,
    useRejectRequisition: mutation,
    useCancelRequisition: mutation,
    useCreatePurchaseOrderFromRequisition: mutation,
  };
});

vi.mock('../../../hooks/useSuppliers', () => ({
  useSupplierList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [] } }),
}));

vi.mock('../components/RequisitionForm', () => ({
  RequisitionForm: () => null,
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage(initialEntries: string[]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <RequisitionsPage />
    </MemoryRouter>,
  );
}

describe('RequisitionsPage ?search= deep-link (display only)', () => {
  const SEARCH_PLACEHOLDER = 'بحث برقم الطلب أو مقدم الطلب أو القسم...';

  test('prefills the existing search box from ?search=', () => {
    renderPage(['/procurement/requisitions?search=PR-0001']);
    expect(screen.getByPlaceholderText(SEARCH_PLACEHOLDER)).toHaveValue('PR-0001');
  });

  test('empty/missing param preserves current behavior (empty search)', () => {
    renderPage(['/procurement/requisitions']);
    expect(screen.getByPlaceholderText(SEARCH_PLACEHOLDER)).toHaveValue('');
  });
});
