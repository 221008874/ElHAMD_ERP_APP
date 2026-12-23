/**
 * UsersPage pagination: the server already paginates.
 *
 * `useUserList` asks the server for one page (PAGE_SIZE = 20) and reports
 * `hasMore`; the footer buttons move between those server pages by cursor. The
 * table must therefore render the fetched page as-is, never trim it further:
 * TanStack's pagination row model slices to `pageSize` (default 10), so a full
 * 20-row server page would silently lose half its rows. `manualPagination:
 * true` is what keeps that from happening, and these tests pin it so a future
 * change (a default pageSize, a dropped option) cannot reintroduce the trim.
 */
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';

const hasPermission = vi.hoisted(() => vi.fn(() => true));
const currentUser = vi.hoisted(() => ({ id: 'me', email: 'me@test.com' }));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: currentUser, hasPermission }),
}));

vi.mock('../../../lib/firebase', () => ({ auth: { currentUser: null } }));

vi.mock('../../../services/AuthorizationService', () => ({
  AuthorizationService: { invalidateCache: vi.fn(), clearCache: vi.fn(), init: vi.fn() },
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const userPage = vi.hoisted(() => ({
  listActive: vi.fn(), getById: vi.fn(), updateWithAudit: vi.fn(), softDeleteWithAudit: vi.fn(),
}));
vi.mock('../../../services/UsersService', () => ({
  usersService: userPage,
  isDeletedUser: (u: { deletedAt?: unknown }) => u?.deletedAt != null,
}));

vi.mock('../../../hooks/useRoles', () => ({
  useRoles: () => ({ data: [{ id: 'role-1', name: 'مدير', permissions: [] }] }),
}));

import UsersPage from '../pages/UsersPage';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/users']}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

/** A full server page: more rows than TanStack's default page size of 10. */
const SERVER_PAGE = Array.from({ length: 15 }, (_, i) => ({
  id: `u-${i}`,
  firebaseUid: `uid-${i}`,
  displayName: `موظف رقم ${i}`,
  email: `user${i}@example.com`,
  roleId: 'role-1',
  isActive: true,
  deletedAt: null,
}));

beforeEach(() => {
  vi.clearAllMocks();
  hasPermission.mockReturnValue(true);
  userPage.listActive.mockResolvedValue({ data: SERVER_PAGE, hasMore: true, lastCursor: 'cursor-1' });
  userPage.getById.mockResolvedValue(null);
});

afterEach(() => cleanup());

describe('UsersPage pagination', () => {
  it('renders every row of the server page instead of re-paginating it to 10', async () => {
    render(<UsersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('موظف رقم 0')).toBeInTheDocument());

    const bodyRows = screen.getAllByRole('row').filter((row) => row.closest('tbody'));
    expect(bodyRows).toHaveLength(SERVER_PAGE.length);

    // The footer counts what is actually rendered, so the last row of the page
    // must be present rather than silently dropped.
    expect(screen.getByText('موظف رقم 14')).toBeInTheDocument();
  });

  it('asks the service for exactly one server page with the page size', async () => {
    render(<UsersPage />, { wrapper });
    await waitFor(() => expect(userPage.listActive).toHaveBeenCalled());

    const params = userPage.listActive.mock.calls[0]?.[0] as { pageSize?: number };
    expect(params.pageSize).toBe(20);
  });
});
