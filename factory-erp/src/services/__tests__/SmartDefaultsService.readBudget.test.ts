/**
 * M9 — create-form defaults must cost single-document reads, gated on the
 * domain read permission.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

const listParams = vi.hoisted(() => ({
  warehouses: [] as unknown[],
  suppliers: [] as unknown[],
  customers: [] as unknown[],
  products: [] as unknown[],
  requested: { warehouses: undefined, suppliers: undefined, customers: undefined, products: undefined } as Record<string, number | undefined>,
  enabled: {} as Record<string, boolean>,
}));

const permissions = vi.hoisted(() => ({ set: [] as string[] }));
permissions.set = ['warehouses:read', 'suppliers:read', 'customers:read', 'products:read'];

function entityHook(store: unknown[], key: string) {
  return (params: { pageSize?: number; enabled?: boolean } = {}) => {
    listParams.requested[key] = params.pageSize;
    listParams.enabled[key] = params.enabled !== false;
    return {
      data: params.enabled === false ? undefined : { data: store.slice(0, params.pageSize ?? 20) },
    };
  };
}

vi.mock('../../hooks/useWarehouses', () => ({ useWarehouseList: (p?: unknown) => entityHook(listParams.warehouses, 'warehouses')(p as { pageSize?: number; enabled?: boolean }) }));
vi.mock('../../hooks/useSuppliers', () => ({ useSupplierList: (p?: unknown) => entityHook(listParams.suppliers, 'suppliers')(p as { pageSize?: number; enabled?: boolean }) }));
vi.mock('../../hooks/useCustomers', () => ({ useCustomerList: (p?: unknown) => entityHook(listParams.customers, 'customers')(p as { pageSize?: number; enabled?: boolean }) }));
vi.mock('../../hooks/useProducts', () => ({ useProductList: (p?: unknown) => entityHook(listParams.products, 'products')(p as { pageSize?: number; enabled?: boolean }) }));
vi.mock('../../hooks/useAccountingSettings', () => ({
  useAccountingSettings: () => ({ data: { defaultInventoryAccountId: 'acc-inv', defaultCashAccountId: 'acc-cash' } }),
}));
vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: (p: string) => permissions.set.includes(p) }),
}));

const { useSmartDefaults } = await import('../SmartDefaultsService');

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client: qc }, children);
}

beforeEach(() => {
  permissions.set = ['warehouses:read', 'suppliers:read', 'customers:read', 'products:read'];
  listParams.requested = { warehouses: undefined, suppliers: undefined, customers: undefined, products: undefined };
  listParams.enabled = {};
  listParams.warehouses = [{ id: 'wh-1' }, { id: 'wh-2' }];
  listParams.suppliers = [{ id: 'sup-1' }, { id: 'sup-2' }];
  listParams.customers = [{ id: 'cust-1' }, { id: 'cust-2' }];
  listParams.products = [{ id: 'prod-1' }, { id: 'prod-2' }];
});

describe('M9 — useSmartDefaults read shape', () => {
  it('asks each reference list for exactly one row, not a page of 200/500', () => {
    renderHook(() => useSmartDefaults(), { wrapper });

    expect(listParams.requested.warehouses).toBe(1);
    expect(listParams.requested.suppliers).toBe(1);
    expect(listParams.requested.customers).toBe(1);
    expect(listParams.requested.products).toBe(1);
  });

  it('picks the first active row of each list', () => {
    const { result } = renderHook(() => useSmartDefaults(), { wrapper });
    expect(result.current.warehouseId).toBe('wh-1');
    expect(result.current.supplierId).toBe('sup-1');
    expect(result.current.customerId).toBe('cust-1');
    expect(result.current.productId).toBe('prod-1');
  });

  it('still fills the accounting defaults from the settings document', async () => {
    const { result } = renderHook(() => useSmartDefaults(), { wrapper });
    await waitFor(() => expect(result.current.inventoryAccountId).toBe('acc-inv'));
    expect(result.current.cashAccountId).toBe('acc-cash');
  });

  it('skips a reference list the account cannot read instead of being denied', () => {
    permissions.set = ['documents:read', 'documents:write'];
    const { result } = renderHook(() => useSmartDefaults(), { wrapper });
    expect(listParams.enabled.warehouses).toBe(false);
    expect(listParams.enabled.suppliers).toBe(false);
    expect(listParams.enabled.customers).toBe(false);
    expect(listParams.enabled.products).toBe(false);
    expect(result.current.warehouseId).toBeUndefined();
    expect(result.current.supplierId).toBeUndefined();
    expect(result.current.customerId).toBeUndefined();
    expect(result.current.productId).toBeUndefined();
    // Date defaults are pure computation and stay available.
    expect(result.current.entryDate).toBeInstanceOf(Date);
    expect(result.current.dueDate.getTime()).toBeGreaterThan(result.current.entryDate.getTime());
  });

  it('keeps partial permission: warehouse only', () => {
    permissions.set = ['warehouses:read'];
    const { result } = renderHook(() => useSmartDefaults(), { wrapper });
    expect(listParams.enabled.warehouses).toBe(true);
    expect(listParams.enabled.products).toBe(false);
    expect(result.current.warehouseId).toBe('wh-1');
    expect(result.current.productId).toBeUndefined();
  });
});
