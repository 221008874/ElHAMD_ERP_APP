import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SparePartsPage from '../pages/SparePartsPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

// Firebase-free: cut every service/hook chain at the module boundary.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
}));

vi.mock('firebase/firestore', () => ({}));

vi.mock('../../../lib/firebase', () => ({
  auth: {},
  db: {},
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const parts = vi.hoisted(() => [
  {
    id: 'sp1',
    code: 'SP-001',
    name: 'قطعة أولى',
    category: 'mechanical',
    stockQuantity: 5,
    minimumStock: 10,
    reorderQuantity: 20,
    unit: 'قطعة',
    unitCost: 15,
    supplierName: 'مورد س',
    storageLocation: 'رف 1',
    linkedProductId: null,
  },
  {
    id: 'sp2',
    code: 'SP-002',
    name: 'قطعة ثانية',
    category: 'electrical',
    stockQuantity: 50,
    minimumStock: 10,
    reorderQuantity: 20,
    unit: 'قطعة',
    unitCost: 7,
    supplierName: null,
    storageLocation: null,
    linkedProductId: 'p1',
  },
]);

vi.mock('../hooks/useAsset', () => {
  const mutation = () => ({ mutateAsync: async () => {}, mutate: () => {}, isPending: false });
  return {
    useSparePartList: () => ({ data: parts, isLoading: false }),
    useCreateSparePart: mutation,
    useSparePartUsageList: () => ({ data: [] }),
  };
});

vi.mock('../../../hooks/useSuppliers', () => ({
  useSupplierList: () => ({ data: { data: [] } }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/assets/spare-parts']}>
      <SparePartsPage />
    </MemoryRouter>,
  );
}

describe('SparePartsPage DataTable migration', () => {
  test('renders rows with low-stock signal and stock link', () => {
    renderPage();
    expect(screen.getByText('SP-001')).toBeInTheDocument();
    expect(screen.getByText('SP-002')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'عرض المخزون' })).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /^الكود/ });
    const th = sortButton.closest('th')!;
    expect(th).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(sortButton);
    expect(th).toHaveAttribute('aria-sort', 'ascending');
  });

  test('pagination reports the real total', () => {
    renderPage();
    expect(screen.getByText(/من 2/)).toBeInTheDocument();
  });
});
