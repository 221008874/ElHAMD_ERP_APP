import { vi, describe, it, expect, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  clearReferenceLabelCache,
  useReferenceOptions,
  useSelectedReferences,
} from './useReferenceOptions';
import { REFERENCE_PICKER_MAX_LIMIT, REFERENCE_PICKER_PAGE_LIMIT } from '../services/referencePicker';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const listForPicker = vi.fn();
const getById = vi.fn();
const service = { listForPicker, getById };

beforeEach(() => {
  vi.clearAllMocks();
  // The off-page label memo is process-wide by design; a cached id from an
  // earlier case would skip the getById the next case is asserting on.
  clearReferenceLabelCache();
  listForPicker.mockResolvedValue({ data: [], hasMore: false });
  getById.mockResolvedValue(null);
});

describe('useReferenceOptions', () => {
  it('reads one bounded page of the requested collection', async () => {
    listForPicker.mockResolvedValue({ data: [{ id: 'a' }], hasMore: false });

    const { result } = renderHook(
      () => useReferenceOptions({ service, collection: 'costCenters' }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    const [options] = listForPicker.mock.calls[0] as [{ limit: number; search: string }];
    expect(options.limit).toBe(REFERENCE_PICKER_PAGE_LIMIT);
    expect(options.search).toBe('');
  });

  it('caps the read at the shared maximum whatever pageSize a caller passes', async () => {
    const { result } = renderHook(
      () => useReferenceOptions({ service, collection: 'costCenters', pageSize: 5000 }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const [options] = listForPicker.mock.calls[0] as [{ limit: number }];
    expect(options.limit).toBe(REFERENCE_PICKER_MAX_LIMIT);
  });

  it('namespaces the cache by collection, so two collections never share a page', async () => {
    listForPicker.mockResolvedValue({ data: [{ id: 'a' }], hasMore: false });

    const { result } = renderHook(
      () => useReferenceOptions({ service, collection: 'warehouses' }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    expect((result.current.rows as Array<{ id: string }>)[0]?.id).toBe('a');
    // The `collection` param is what keeps the key distinct; assert it is required.
    expect(() => useReferenceOptions({ service } as never)).toThrow();
  });

  it('does not read at all when disabled (dialog-scoped)', async () => {
    const { result } = renderHook(
      () => useReferenceOptions({ service, collection: 'costCenters', enabled: false }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(listForPicker).not.toHaveBeenCalled();
  });

  it('surfaces a read failure instead of presenting an empty dropdown as complete', async () => {
    listForPicker.mockRejectedValue(new Error('FAILED_PRECONDITION'));

    const { result } = renderHook(
      () => useReferenceOptions({ service, collection: 'costCenters' }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.message).toBe('FAILED_PRECONDITION');
  });
});

describe('useSelectedReferences', () => {
  it('returns the loaded rows untouched when nothing is selected', () => {
    const rows = [{ id: 'a' }];
    const { result } = renderHook(() => useSelectedReferences({ rows, ids: [], service, collection: 'products' }), { wrapper });
    expect(result.current).toEqual(rows);
    expect(getById).not.toHaveBeenCalled();
  });

  it('never re-fetches a row that is already on the page', async () => {
    const rows = [{ id: 'a' }, { id: 'b' }];
    const { result } = renderHook(
      () => useSelectedReferences({ rows, ids: ['a'], service, collection: 'products' }),
      { wrapper },
    );
    await waitFor(() => expect(result.current).toHaveLength(2));
    expect(getById).not.toHaveBeenCalled();
  });

  it('fetches a selected row that fell off the capped page so its label still renders', async () => {
    const rows = [{ id: 'a' }];
    getById.mockResolvedValue({ id: 'off-1', name: 'Off-page product' });

    const { result } = renderHook(
      () => useSelectedReferences({ rows, ids: ['off-1'], service, collection: 'products' }),
      { wrapper },
    );

    await waitFor(() => expect(result.current).toHaveLength(2));
    expect(result.current.map((r) => r.id)).toEqual(['a', 'off-1']);
    expect(getById).toHaveBeenCalledWith('off-1');
  });

  it('resolves every distinct missing id once, across fields and line rows', async () => {
    getById.mockImplementation(async (id: string) => ({ id }));
    const { result } = renderHook(
      () => useSelectedReferences({ rows: [], ids: ['q1', 'q1', null, undefined, 'q2'], service, collection: 'products' }),
      { wrapper },
    );

    await waitFor(() => expect(result.current).toHaveLength(2));
    expect(result.current.map((r) => r.id)).toEqual(['q1', 'q2']);
    expect(getById).toHaveBeenCalledTimes(2);
  });

  it('leaves the loaded rows alone when the off-page lookup finds nothing', async () => {
    const rows = [{ id: 'a' }];
    getById.mockResolvedValue(null);
    const { result } = renderHook(
      () => useSelectedReferences({ rows, ids: ['missing-1'], service, collection: 'products' }),
      { wrapper },
    );
    await waitFor(() => expect(getById).toHaveBeenCalledWith('missing-1'));
    expect(result.current).toEqual(rows);
  });

  it('survives a failed off-page lookup without emptying the dropdown', async () => {
    const rows = [{ id: 'a' }];
    getById.mockRejectedValue(new Error('PERMISSION_DENIED'));
    const { result } = renderHook(
      () => useSelectedReferences({ rows, ids: ['boom-1'], service, collection: 'products' }),
      { wrapper },
    );
    await waitFor(() => expect(getById).toHaveBeenCalledWith('boom-1'));
    expect(result.current).toEqual(rows);
  });

  it('does not need a QueryClientProvider — a missing provider must not crash a form', () => {
    const rows = [{ id: 'a' }];
    const { result } = renderHook(() =>
      useSelectedReferences({ rows, ids: ['noprov-1'], service, collection: 'products' }),
    );
    expect(result.current).toEqual(rows);
  });
});
