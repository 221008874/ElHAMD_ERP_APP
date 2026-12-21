/**
 * Phase 3 — UsersPage role assignment options.
 *
 * A DEACTIVATED role grants nothing, so it is not a legitimate new assignment and
 * is not offered. This is UX only: the actual control is
 * `api/_lib/roles.ts` evaluateRoleAssignment, which rejects an inactive target
 * with a strict `isActive === true` before the owner short-circuit. The UI
 * filter is asserted here so the two cannot drift into disagreeing about what an
 * administrator is shown, NOT because it is a security boundary.
 *
 * The edited user's CURRENT role stays selectable even when inactive, so an
 * administrator inspecting an account that holds a deactivated role still sees
 * what it holds rather than an empty or silently rewritten value.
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

const roles = vi.hoisted(() => ({ current: [] as Array<Record<string, unknown>> }));
vi.mock('../../../hooks/useRoles', () => ({ useRoles: () => ({ data: roles.current }) }));

import UsersPage from '../pages/UsersPage';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/users']}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

const ACTIVE_ROLE = { id: 'role-active', name: 'Active Role', permissions: ['users:read'], isActive: true };
const INACTIVE_ROLE = { id: 'role-inactive', name: 'Retired Role', permissions: ['users:read'], isActive: false };

/** Open the create dialog and read the role picker's rendered options. */
async function openCreateAndReadRoleOptions(): Promise<string[]> {
  render(<UsersPage />, { wrapper });
  const addButton = await screen.findByRole('button', { name: /إضافة مستخدم/ });
  await waitFor(() => expect(addButton).toBeEnabled());
  addButton.click();

  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(dialog).toBeInTheDocument());
  // SelectField renders a native <select>; read its option labels.
  const selects = Array.from(dialog.querySelectorAll('select')) as HTMLSelectElement[];
  const roleSelect = selects.find((s) => s.id === 'roleId') ?? selects[selects.length - 1];
  return Array.from(roleSelect.options).map((o) => o.textContent ?? '');
}

beforeEach(() => {
  vi.clearAllMocks();
  hasPermission.mockReturnValue(true);
  roles.current = [ACTIVE_ROLE, INACTIVE_ROLE];
  userPage.listActive.mockResolvedValue({
    data: [{ id: 'u-1', firebaseUid: 'uid-1', displayName: 'Target', email: 't@test.com', roleId: 'role-active', isActive: true }],
    hasMore: false,
    lastCursor: undefined,
  });
  userPage.getById.mockResolvedValue(null);
});

afterEach(() => cleanup());

describe('UsersPage role options (Phase 3)', () => {
  it('offers active roles and omits inactive roles from the create picker', async () => {
    const options = await openCreateAndReadRoleOptions();
    expect(options).toContain('Active Role');
    expect(options).not.toContain('Retired Role');
  });

  it('never offers the bootstrap owner role', async () => {
    roles.current = [{ id: 'owner', name: 'Owner', permissions: [], isActive: true }, ACTIVE_ROLE, INACTIVE_ROLE];
    const options = await openCreateAndReadRoleOptions();
    expect(options).not.toContain('Owner');
  });

  it('treats a role with no isActive field as active (the existing opt-out convention for DISPLAY)', async () => {
    // UsersPage filters on the presentation convention (isActive !== false) so an
    // admin is not shown a role the seeded chart never flagged. This is display
    // only: the API applies the strict predicate and would refuse to assign a
    // flagless role, so the two disagree on purpose and the API wins.
    roles.current = [{ id: 'role-flagless', name: 'Flagless', permissions: [] }, INACTIVE_ROLE];
    const options = await openCreateAndReadRoleOptions();
    expect(options).toContain('Flagless');
    expect(options).not.toContain('Retired Role');
  });

  it('keeps an already-assigned inactive role visible and labelled when editing that user', async () => {
    // The edited user already holds the deactivated role: the picker must still
    // represent the current assignment rather than silently dropping it.
    userPage.listActive.mockResolvedValue({
      data: [{ id: 'u-1', firebaseUid: 'uid-1', displayName: 'Target', email: 't@test.com', roleId: 'role-inactive', isActive: true }],
      hasMore: false,
      lastCursor: undefined,
    });

    render(<UsersPage />, { wrapper });
    const editButtons = await screen.findAllByRole('button', { name: /تعديل/ });
    editButtons[0].click();

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog).toBeInTheDocument());
    const selects = Array.from(dialog.querySelectorAll('select')) as HTMLSelectElement[];
    const roleSelect = selects.find((s) => s.id === 'roleId') ?? selects[selects.length - 1];
    const options = Array.from(roleSelect.options);

    const current = options.find((o) => o.value === 'role-inactive');
    expect(current, 'the current inactive assignment must remain selectable').toBeDefined();
    expect(current?.selected).toBe(true);
    // Marked, so an administrator can see it is not a usable grant.
    expect(current?.textContent).toMatch(/معطّل/);
  });

  it('offers only the current role to a user without roles:write', async () => {
    hasPermission.mockImplementation((p: string) => p !== 'roles:write');
    userPage.listActive.mockResolvedValue({
      data: [{ id: 'u-1', firebaseUid: 'uid-1', displayName: 'Target', email: 't@test.com', roleId: 'role-inactive', isActive: true }],
      hasMore: false,
      lastCursor: undefined,
    });

    render(<UsersPage />, { wrapper });
    const editButtons = await screen.findAllByRole('button', { name: /تعديل/ });
    editButtons[0].click();

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog).toBeInTheDocument());
    const selects = Array.from(dialog.querySelectorAll('select')) as HTMLSelectElement[];
    const roleSelect = selects.find((s) => s.id === 'roleId') ?? selects[selects.length - 1];
    const values = Array.from(roleSelect.options).map((o) => o.value);

    // Without roles:write there is no legitimate change to make, so the picker
    // collapses to the placeholder plus the single role already held. No active
    // role may be offered as an alternative.
    expect(values).toEqual(['', 'role-inactive']);
    expect(values).not.toContain('role-active');
  });
});
