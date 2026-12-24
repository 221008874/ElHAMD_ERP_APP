import { vi, describe, it, expect, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const state = vi.hoisted(() => ({ listForPicker: vi.fn() }));

vi.mock('../services/CostCenterService', () => ({
  costCenterService: {
    listForPicker: (...args: unknown[]) => state.listForPicker(...args),
  },
}));

const { useCostCenterList, COST_CENTER_PAGE_SIZE } = await import('./useCostCenters');
const { REFERENCE_PICKER_MAX_LIMIT } = await import('../services/referencePicker');

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function costCenter(index: number, extra: Record<string, unknown> = {}) {
  return { id: `cc-${index}`, code: `C${index}`, name: `Center ${index}`, isActive: true, ...extra };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useCostCenterList', () => {
  it('reads one bounded page through the service picker read, not the whole collection', async () => {
    state.listForPicker.mockResolvedValue({ data: [costCenter(1), costCenter(2)], hasMore: false });

    const { result } = renderHook(() => useCostCenterList(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [options] = state.listForPicker.mock.calls[0] as [{ limit: number; search: string }];
    expect(options.limit).toBe(COST_CENTER_PAGE_SIZE);
    expect(options.search).toBe('');
    expect(result.current.data?.data).toHaveLength(2);
  });

  it('never asks for more than the cap, whatever pageSize the caller passes', async () => {
    state.listForPicker.mockResolvedValue({ data: [], hasMore: false });

    const { result } = renderHook(() => useCostCenterList({ pageSize: 5000 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [options] = state.listForPicker.mock.calls[0] as [{ limit: number }];
    expect(options.limit).toBe(COST_CENTER_PAGE_SIZE);
    expect(COST_CENTER_PAGE_SIZE).toBe(REFERENCE_PICKER_MAX_LIMIT);
  });

  it('passes the picker search term through so an off-page cost centre is reachable', async () => {
    state.listForPicker.mockResolvedValue({ data: [costCenter(1)], hasMore: false });

    const { result } = renderHook(() => useCostCenterList({ search: 'UXCC' }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const [options] = state.listForPicker.mock.calls[0] as [{ search: string; limit: number }];
    expect(options.search).toBe('UXCC');
  });

  it('debounces the term, so typing does not fire a read per keystroke', async () => {
    state.listForPicker.mockResolvedValue({ data: [], hasMore: false });

    const { rerender } = renderHook(({ search }: { search: string }) => useCostCenterList({ search }), {
      wrapper,
      initialProps: { search: '' },
    });
    await waitFor(() => expect(state.listForPicker).toHaveBeenCalledTimes(1));

    rerender({ search: 'U' });
    rerender({ search: 'UX' });
    rerender({ search: 'UXC' });
    expect(state.listForPicker).toHaveBeenCalledTimes(1);

    await waitFor(
      () => {
        const terms = state.listForPicker.mock.calls.map((c) => (c[0] as { search: string }).search);
        expect(terms.at(-1)).toBe('UXC');
      },
      { timeout: 3000 },
    );
    // One read for the whole burst, not three.
    expect(state.listForPicker).toHaveBeenCalledTimes(2);
  });

  it('reports that the list was truncated instead of pretending it is complete', async () => {
    state.listForPicker.mockResolvedValue({ data: [costCenter(1)], hasMore: true });

    const { result } = renderHook(() => useCostCenterList(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.hasMore).toBe(true);
  });

  it('surfaces a read failure instead of rendering an empty dropdown silently', async () => {
    state.listForPicker.mockRejectedValue(new Error('PERMISSION_DENIED'));

    const { result } = renderHook(() => useCostCenterList(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toBe('PERMISSION_DENIED');
  });
});
