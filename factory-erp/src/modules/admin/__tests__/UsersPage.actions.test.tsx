/**
 * UsersPage row-action hit area + bidi-safe email cell.
 *
 * The actions cell used to render FOUR bare text nodes — no padding, no height,
 * no hit area (~20px x 30px) and no `focus-visible` ring, which made them the
 * only interactive elements in the row with INVISIBLE keyboard focus.
 *
 * They were NOT converted to the shared `ActionsMenu`: the delete action and the
 * status toggle carry the same label ('تعطيل'), and `ActionsMenu` keys its items
 * by `label`, so the duplicate label would collide as a React key and one item
 * could be dropped. The copy is out of scope here, so the buttons stay and get
 * real geometry instead — the documented alternative.
 */
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';

const hasPermission = vi.hoisted(() => vi.fn(() => true));
const currentUser = vi.hoisted(() => ({ id: 'me', email: 'me@test.com' }));
const toastSpy = vi.hoisted(() => vi.fn());

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: currentUser, hasPermission }),
}));

vi.mock('../../../lib/firebase', () => ({ auth: { currentUser: null } }));

vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: toastSpy }) }));

const userPage = vi.hoisted(() => ({ listActive: vi.fn(), getById: vi.fn(), updateWithAudit: vi.fn(), softDeleteWithAudit: vi.fn() }));
// isDeletedUser is imported alongside the service (PHASE 5), so the mock must
// carry it or the component throws on import.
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
      <MemoryRouter initialEntries={['/admin/users']}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  hasPermission.mockReturnValue(true);
  userPage.listActive.mockResolvedValue({
    data: [
      {
        id: 'u-1',
        firebaseUid: 'uid-1',
        displayName: 'مستخدم تجريبي',
        email: 'a.very.long.user.address@example-company.com',
        phone: '+966500000003',
        roleId: 'role-1',
        isActive: true,
      },
      { id: 'me', displayName: 'أنا', email: 'me@test.com', roleId: 'role-1', isActive: true },
    ],
    hasMore: false,
    lastCursor: undefined,
  });
  userPage.getById.mockResolvedValue(null);
  userPage.updateWithAudit.mockResolvedValue(undefined);
  userPage.softDeleteWithAudit.mockResolvedValue(undefined);
  toastSpy.mockClear();
});

afterEach(() => cleanup());

describe('UsersPage actions cell', () => {
  it('gives every row action a real hit area and a visible keyboard focus ring', async () => {
    render(<UsersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مستخدم تجريبي')).toBeInTheDocument());

    const actions = screen.getAllByRole('button', { name: 'عرض' })[0]!;
    // Before: class "text-sm text-muted-foreground hover:text-foreground" — no
    // padding, no height, and NO focus-visible ring, so the only interactive
    // elements in the row had invisible keyboard focus.
    expect(actions.className).toContain('min-h-[44px]');
    expect(actions.className).toContain('px-2');
    expect(actions.className).toContain('focus-visible:ring-2');
    expect(actions.className).toContain('whitespace-nowrap');

    // Every control in the cell carries the same treatment.
    for (const label of ['تعديل', 'تعطيل']) {
      const buttons = screen.getAllByRole('button', { name: label });
      expect(buttons.length).toBeGreaterThan(0);
      for (const button of buttons) {
        expect(button.className).toContain('min-h-[44px]');
        expect(button.className).toContain('focus-visible:ring-2');
      }
    }
  });

  it('wraps the action row instead of overflowing the column', async () => {
    const { container } = render(<UsersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مستخدم تجريبي')).toBeInTheDocument());

    const row = screen.getAllByRole('button', { name: 'عرض' })[0]!.parentElement!;
    expect(row.className).toContain('flex-wrap');
    expect(container.querySelector('table')).not.toBeNull();
  });

  it('keeps every action reachable for a user without delete rights', async () => {
    hasPermission.mockImplementation((p: string) => p !== 'users:delete');
    render(<UsersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مستخدم تجريبي')).toBeInTheDocument());

    expect(screen.getAllByRole('button', { name: 'عرض' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'تعديل' }).length).toBeGreaterThan(0);
    // Only the toggle remains labelled 'تعطيل' — one per row, not two.
    const rows = screen.getAllByRole('row').length - 1;
    expect(screen.getAllByRole('button', { name: 'تعطيل' })).toHaveLength(rows);
  });
});

describe('UsersPage surfaces the last-owner refusal', () => {
  it('reports the offboarding-floor refusal instead of failing silently', async () => {
    // UsersService refuses to remove the last active owner. The page must pass
    // that reason to the operator: the toggle used to swallow the rejection
    // into a closed dialog with no message, which reads as "it worked".
    userPage.updateWithAudit.mockRejectedValue(
      new Error(
        'This change would remove the last active owner account, which cannot be recovered from the '
        + 'application. Promote or activate a second owner first.',
      ),
    );

    render(<UsersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مستخدم تجريبي')).toBeInTheDocument());

    // Row action opens a confirm dialog; the dialog's confirm carries the same
    // label, so it is the LAST 'تعطيل' button once the dialog is open.
    await act(async () => {
      screen.getAllByRole('button', { name: 'تعطيل' })[0]!.click();
    });
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'تعطيل' }).length).toBeGreaterThan(1);
    });
    await act(async () => {
      screen.getAllByRole('button', { name: 'تعطيل' }).at(-1)!.click();
    });

    await waitFor(() => {
      expect(userPage.updateWithAudit).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalled();
    });
      const arg = toastSpy.mock.calls.at(-1)?.[0] as { type?: string; description?: string };
      expect(arg.type).toBe('error');
      // The last-owner refusal is shown in Arabic. This previously asserted
      // /last active owner/i, i.e. it pinned the raw English service message.
      expect(arg.description).toMatch(/مالك/);
      expect(arg.description).not.toMatch(/last active owner/i);
    });
});

describe('UsersPage email column', () => {
  it('hides the email below lg and renders it as an LTR truncated block with a title', async () => {
    render(<UsersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مستخدم تجريبي')).toBeInTheDocument());

    const header = screen.getAllByRole('columnheader').find(
      (el) => el.textContent?.trim().startsWith('البريد الإلكتروني'),
    )!;
    expect(header).toBeDefined();
    // E2: identity + status + actions stay reachable; the email steps in late.
    expect(header.className).toContain('hidden lg:table-cell');

    const email = screen.getByTitle('a.very.long.user.address@example-company.com');
    expect(email).toHaveAttribute('dir', 'ltr');
    expect(email.className).toContain('block');
    expect(email.className).toContain('truncate');
    expect(email.className).toContain('max-w-');
  });
});
