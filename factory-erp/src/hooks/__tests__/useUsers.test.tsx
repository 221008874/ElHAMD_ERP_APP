/**
 * `useUsersMap` is the display-name resolver for actor ids stored on records.
 *
 * It must read non-deleted users INCLUDING deactivated ones: a deactivated
 * employee still authored historical records, and the active-only default (the
 * right thing for assignee pickers) silently degraded their name to a raw uid.
 * Soft-deleted accounts stay out - `includeInactive` is the isActive switch,
 * not the delete.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';

const listActive = vi.hoisted(() => vi.fn());

vi.mock('../../services/UsersService', () => ({ usersService: { listActive } }));

// `useEntityData` -> `BaseService` -> `src/lib/firebase.ts`, which constructs a
// Firestore client at import time. Stubbed so this suite can never do I/O.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

import { useUsersMap, userNameOf } from '../useUsers';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  listActive.mockResolvedValue({
    data: [
      { id: 'u-active', displayName: 'موظف نشط' },
      { id: 'u-retired', displayName: 'موظف معطّل' },
    ],
    hasMore: false,
  });
});

describe('useUsersMap', () => {
  it('reads non-deleted users including deactivated ones', async () => {
    renderHook(() => useUsersMap(), { wrapper });

    await waitFor(() => expect(listActive).toHaveBeenCalled());
    const params = listActive.mock.calls[0]?.[0] as {
      pageSize?: number;
      includeInactive?: boolean;
      includeDeleted?: boolean;
    };
    expect(params.pageSize).toBe(500);
    expect(params.includeInactive).toBe(true);
    // The soft delete is a different flag and must NOT be requested.
    expect(params.includeDeleted).toBeUndefined();
  });

  it('resolves a deactivated actor instead of falling back to the uid', async () => {
    const { result } = renderHook(() => useUsersMap(), { wrapper });

    await waitFor(() => expect(result.current.size).toBe(2));
    expect(userNameOf(result.current, 'u-retired')).toBe('موظف معطّل');
  });

  it('does not read at all when the caller lacks users:read', async () => {
    renderHook(() => useUsersMap(false), { wrapper });
    // Give the debounce a chance to fire, then assert nothing was requested.
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(listActive).not.toHaveBeenCalled();
  });
});
