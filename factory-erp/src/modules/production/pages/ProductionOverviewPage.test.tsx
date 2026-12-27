import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, vi, expect } from 'vitest';
import '@testing-library/jest-dom';
import ProductionOverviewPage from './ProductionOverviewPage';

// Avoid firebase init at import time.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({
    user: null,
    hasPermission: (p: string) => p === 'production:write',
    hasAnyPermission: () => true,
    hasAllPermissions: () => true,
    logout: vi.fn(),
  }),
}));

vi.mock('../hooks/useProduction', () => ({
  useOrdersByStatus: (status: string) => {
    if (status === 'pending') {
      return {
        data: [{ id: 'o1', orderNumber: 'PO-1001', productId: 'p1', quantity: 10, producedQuantity: 0, status: 'pending' }],
        isLoading: false,
        error: null,
      };
    }
    if (status === 'approved') {
      return { data: [], isLoading: false, error: null };
    }
    if (status === 'processing') {
      return {
        data: [{ id: 'o2', orderNumber: 'PO-1002', productId: 'p1', quantity: 20, producedQuantity: 5, status: 'processing' }],
        isLoading: false,
        error: null,
      };
    }
    if (status === 'partially_completed') {
      return { data: [], isLoading: false, error: null };
    }
    return { data: [], isLoading: false, error: null };
  },
  useOpenLots: () => ({
    data: [{ id: 'l1', lotNumber: 'LOT-001', name: 'Bulk lot', status: 'in_progress', orderCount: 2, weightKg: 300, allocatedWeightKg: 200 }],
    isLoading: false,
    error: null,
  }),
}));

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({
    data: { data: [{ id: 'p1', name: 'Bulk Chocolate' }] },
    isLoading: false,
    error: null,
  }),
}));

beforeEach(() => cleanup());
afterEach(() => cleanup());

describe('ProductionOverviewPage', () => {
  test('renders actionable orders with deep links', () => {
    render(
      <MemoryRouter initialEntries={['/production/overview']}>
        <ProductionOverviewPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('PO-1001')).toBeInTheDocument();
    expect(screen.getByText('PO-1002')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /PO-1001/ });
    expect(link).toHaveAttribute('href', '/production/orders/o1');
  });

  test('renders open lots with a link to the lots page', () => {
    render(
      <MemoryRouter initialEntries={['/production/overview']}>
        <ProductionOverviewPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/LOT-001/)).toBeInTheDocument();
    const lotLink = screen.getByRole('link', { name: /LOT-001/ });
    expect(lotLink).toHaveAttribute('href', '/production/lots');
  });

  test('shows the new-order CTA when the user has production:write', () => {
    render(
      <MemoryRouter initialEntries={['/production/overview']}>
        <ProductionOverviewPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /أمر إنتاج جديد/ })).toHaveAttribute('href', '/production/orders?create=1');
  });

  test('shows empty-state copy for sections with no actionable items', () => {
    render(
      <MemoryRouter initialEntries={['/production/overview']}>
        <ProductionOverviewPage />
      </MemoryRouter>,
    );
    // approved and partially_completed are empty in the mock.
    expect(screen.getByText('لا توجد أوامر جاهزة للبدء.')).toBeInTheDocument();
    expect(screen.getByText('لا توجد أوامر مكتملة جزئياً.')).toBeInTheDocument();
  });
});
