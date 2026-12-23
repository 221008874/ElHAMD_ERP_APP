/**
 * UsersPage lifecycle semantics: create gating, soft-delete labelling, and the
 * details drawer's status.
 *
 * Three defects pinned here:
 *
 * 1. The create button was offered to a caller with `users:write` but without
 *    `roles:write`, although /api/users/create refuses ANY role assignment
 *    without it - the dialog's role picker had no options, so the flow was a
 *    dead end rather than a permission error.
 * 2. The soft-delete row action was labelled 'تعطيل', the SAME label as the
 *    isActive toggle, and its confirm dialog described a deactivation. The
 *    account is actually soft-deleted (the row then reads 'محذوف') and only a
 *    restore brings it back.
 * 3. The details drawer read `isActive` alone, so a soft-deleted account whose
 *    isActive was still true was shown as 'نشط' - contradicting the row.
 */
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';

const hasPermission = vi.hoisted(() => vi.fn(() => true));
const currentUser = vi.hoisted(() => ({ id: 'me', email: 'me@test.com' }));
const getIdToken = vi.hoisted(() => vi.fn(async () => 'token'));
const fetchMock = vi.hoisted(() => vi.fn());

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: currentUser, hasPermission }),
}));

vi.mock('../../../lib/firebase', () => ({
  auth: { currentUser: { getIdToken } },
}));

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
  useRoles: () => ({ data: [{ id: 'role-1', name: 'محاسب', permissions: [], isActive: true }] }),
}));

import UsersPage from '../pages/UsersPage';

const LIVE_USER = {
  id: 'u-1', firebaseUid: 'uid-1', displayName: 'سارة', email: 'sara@example.com',
  roleId: 'role-1', isActive: true, deletedAt: null,
};

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={qc}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  hasPermission.mockReturnValue(true);
  getIdToken.mockResolvedValue('token');
  userPage.listActive.mockResolvedValue({ data: [LIVE_USER], hasMore: false, totalCount: 1, lastCursor: undefined });
  userPage.getById.mockResolvedValue(null);
  userPage.updateWithAudit.mockResolvedValue(undefined);
  userPage.softDeleteWithAudit.mockResolvedValue(undefined);
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ uid: 'new-uid' }) });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('UsersPage create gating', () => {
  it('hides the create action from a users:write holder without roles:write', async () => {
    hasPermission.mockImplementation((p: string) => p !== 'roles:write');
    render(<UsersPage />, { wrapper });
    await screen.findByText('سارة');

    expect(screen.queryByRole('button', { name: /إضافة مستخدم/ })).not.toBeInTheDocument();
  });

  it('still offers it when both permissions are held', async () => {
    render(<UsersPage />, { wrapper });
    expect(await screen.findByRole('button', { name: /إضافة مستخدم/ })).toBeInTheDocument();
  });

  it('refuses to submit a create without a password instead of calling the API', async () => {
    render(<UsersPage />, { wrapper });
    fireEvent.click(await screen.findByRole('button', { name: /إضافة مستخدم/ }));
    await screen.findByRole('dialog');

    fireEvent.change(screen.getByLabelText(/البريد الإلكتروني/), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText(/الاسم المعروض/), { target: { value: 'أحمد' } });
    // Choose the role through the custom listbox.
    fireEvent.click(screen.getByRole('button', { name: /اختر الدور|الدور/ }));
    fireEvent.click(screen.getByRole('option', { name: 'محاسب' }));

    fireEvent.click(screen.getByRole('button', { name: /حفظ/ }));

    await waitFor(() => {
      expect(screen.getByText('كلمة المرور مطلوبة لإنشاء الحساب')).toBeInTheDocument();
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('UsersPage self-edit', () => {
  it('locks the role picker when editing your own account', async () => {
    // /api/users/update-role refuses self-assignment for everyone, so offering
    // the change would be a form that can only end in an error.
    const self = { ...LIVE_USER, id: 'me', firebaseUid: 'uid-me', displayName: 'أنا' };
    userPage.listActive.mockResolvedValue({ data: [self], hasMore: false, lastCursor: undefined });

    render(<UsersPage />, { wrapper });
    fireEvent.click(await screen.findByRole('button', { name: 'تعديل' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /الدور/ })).toBeDisabled();
    expect(within(dialog).getByText(/لا يمكنك تغيير دور حسابك بنفسك/)).toBeInTheDocument();
  });
});

describe('UsersPage soft delete', () => {
  it('labels the soft delete distinctly from the isActive toggle', async () => {
    render(<UsersPage />, { wrapper });
    await screen.findByText('سارة');

    // Both actions exist and no longer share the same name.
    expect(screen.getByRole('button', { name: 'تعطيل' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'حذف' })).toBeInTheDocument();
  });

  it('describes the delete as restorable rather than as a deactivation', async () => {
    render(<UsersPage />, { wrapper });
    await screen.findByText('سارة');

    fireEvent.click(screen.getByRole('button', { name: 'حذف' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('حذف المستخدم');
    expect(dialog).toHaveTextContent(/قابل للاسترجاع/);
    expect(dialog).not.toHaveTextContent('تعطيل المستخدم');
  });
});

describe('UsersPage details drawer', () => {
  it('reports a soft-deleted account as محذوف even when isActive is still true', async () => {
    const deleted = { ...LIVE_USER, deletedAt: new Date('2026-01-01T00:00:00Z') };
    userPage.listActive.mockResolvedValue({ data: [deleted], hasMore: false, lastCursor: undefined });
    userPage.getById.mockResolvedValue(deleted);

    render(<UsersPage />, { wrapper });
    await screen.findByText('سارة');
    fireEvent.click(screen.getByRole('button', { name: 'عرض' }));

    const drawer = await screen.findByRole('dialog');
    // Scoped to the drawer: 'محذوف' also labels the row's status pill, so a
    // page-wide query would pass before the drawer's detail read resolves.
    await waitFor(() => {
      expect(within(drawer).getByText('محذوف')).toBeInTheDocument();
    });
    expect(within(drawer).getByText('تاريخ الحذف')).toBeInTheDocument();
  });
});
