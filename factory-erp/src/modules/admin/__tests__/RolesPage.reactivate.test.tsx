/**
 * PHASE 7 - RolesPage role reactivation.
 *
 * Deactivation was already wired (`deactivateRole` + a "تعطيل" button + a
 * confirmation dialog), but REACTIVATION was not, even though
 * `RolesService.reactivateRole` exists and Phase 3 deliberately permitted
 * reactivating even a SYSTEM role. The UI therefore made an inactive role a
 * one-way door, inconsistent with UsersPage.
 *
 * These tests pin the added control and, just as importantly, that it did NOT
 * widen anything: a read-only administrator still gets no button, and an ACTIVE
 * role gets no reactivate button (there is nothing to reactivate).
 */
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';

const hasPermission = vi.hoisted(() => vi.fn(() => true));
const currentUser = vi.hoisted(() => ({ id: 'me', email: 'me@test.com' }));

const rolesApi = vi.hoisted(() => ({
  deactivateRole: vi.fn(async () => undefined),
  reactivateRole: vi.fn(async () => undefined),
}));
const rolesState = vi.hoisted(() => ({ current: [] as Array<Record<string, unknown>> }));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: currentUser, hasPermission }),
}));

vi.mock('../../../lib/firebase', () => ({ auth: { currentUser: { getIdToken: async () => 'token' } } }));
vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

vi.mock('../../../services/RolesService', () => ({
  rolesService: {
    getAllRoles: vi.fn(async () => rolesState.current),
    getById: vi.fn(async (id: string) => rolesState.current.find((r) => r.id === id) ?? null),
    createRole: vi.fn(), updateRole: vi.fn(),
    deactivateRole: (...a: unknown[]) => rolesApi.deactivateRole(...a),
    reactivateRole: (...a: unknown[]) => rolesApi.reactivateRole(...a),
  },
}));

vi.mock('../../../services/UsersService', () => ({
  usersService: { listActive: vi.fn(async () => ({ data: [], hasMore: false, totalCount: 0 })) },
}));

import RolesPage from '../pages/RolesPage';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={qc}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>;
}

const ACTIVE_CUSTOM = {
  id: 'custom-active', name: 'دور مخصص', description: 'd', permissions: ['products:read'],
  isSystem: false, isActive: true,
};
const INACTIVE_CUSTOM = {
  id: 'custom-off', name: 'دور معطّل', description: 'd', permissions: ['products:read'],
  isSystem: false, isActive: false,
};
const INACTIVE_SYSTEM = {
  id: 'sys-off', name: 'دور نظامي معطّل', description: 'd', permissions: ['products:read'],
  isSystem: true, isActive: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  cleanup();
  hasPermission.mockReturnValue(true);
  rolesState.current = [ACTIVE_CUSTOM, INACTIVE_CUSTOM, INACTIVE_SYSTEM];
});

afterEach(() => cleanup());

describe('RolesPage reactivation', () => {
  it('offers "تفعيل" for an inactive role and calls reactivateRole after confirmation', async () => {
    render(<RolesPage />, { wrapper });

    const reactivateButtons = await screen.findAllByRole('button', { name: 'تفعيل' });
    // Both inactive roles are offered: the custom one and the system one.
    expect(reactivateButtons).toHaveLength(2);

    fireEvent.click(reactivateButtons[0]!);
    // The dialog renders its own default confirm label, so scope the lookup to
    // the dialog instead of matching the row button.
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: /تفعيل|تأكيد/ });
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(rolesApi.reactivateRole).toHaveBeenCalledTimes(1);
    });
    expect(rolesApi.reactivateRole.mock.calls[0]?.[0]).toBe('custom-off');
  });

  it('does NOT offer "تفعيل" for an active role', async () => {
    render(<RolesPage />, { wrapper });
    await screen.findByText('دور مخصص');
    // Only the two inactive roles contribute a reactivate control.
    expect(await screen.findAllByRole('button', { name: 'تفعيل' })).toHaveLength(2);
    const activeCard = screen.getByText('دور مخصص').closest('div.h-12, div');
    expect(activeCard).toBeTruthy();
  });

  it('offers NO reactivation control without roles:write', async () => {
    hasPermission.mockReturnValue(false);
    render(<RolesPage />, { wrapper });
    await screen.findByText('دور معطّل');
    expect(screen.queryByRole('button', { name: 'تفعيل' })).not.toBeInTheDocument();
    // Deactivation is equally unavailable.
    expect(screen.queryByRole('button', { name: 'تعطيل' })).not.toBeInTheDocument();
  });

  it('still offers deactivation for an active NON-system role', async () => {
    render(<RolesPage />, { wrapper });
    await screen.findByText('دور مخصص');
    // The pre-existing behaviour is unchanged by Phase 7.
    expect(screen.getAllByRole('button', { name: 'تعطيل' }).length).toBeGreaterThan(0);
  });

  it('system-role protections are intact: the inactive SYSTEM role gets reactivate but not edit/deactivate', async () => {
    render(<RolesPage />, { wrapper });
    await screen.findByText('دور نظامي معطّل');

    // Two inactive roles -> two reactivate controls, and the system role is one of
    // them (Phase 3 permits reactivating a system role).
    expect(await screen.findAllByRole('button', { name: 'تفعيل' })).toHaveLength(2);

    // Edit and deactivate belong only to the NON-system roles (two of them),
    // which is exactly the pre-Phase-7 rule `canWrite && !role.isSystem`. If the
    // system role had gained one, these counts would be 3.
    expect(screen.getAllByRole('button', { name: 'تعديل' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'تعطيل' })).toHaveLength(2);
  });
});
