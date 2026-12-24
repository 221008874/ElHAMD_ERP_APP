/**
 * F8 — the role create/edit dialog is now the SHARED `FormDialog`, and the
 * page's primary action lives in the layout's `actions` slot.
 *
 * The dialog used to be hand-rolled, which cost it four things at once:
 * no focus trap, no initial focus, `role="dialog"` with no accessible name (no
 * `aria-labelledby`), and no backdrop-click dismissal. Its Escape handler was
 * an `onKeyDown` on the INNER div, so it only fired when focus happened to be
 * inside the panel — and because the footer buttons lived INSIDE the
 * `overflow-y-auto` panel, the ~50 permission checkboxes scrolled "حفظ" clean
 * out of reach.
 *
 * `FormDialog` supplies all of the above plus a `shrink-0` footer that stays
 * reachable however long the permission list is.
 */
import { render, screen, waitFor, cleanup, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';

const hasPermission = vi.hoisted(() => vi.fn(() => true));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1', email: 'u@test.com' }, hasPermission }),
}));

vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));

vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

vi.mock('../../../services/RolesService', () => ({
  rolesService: {
    getAllRoles: vi.fn(async () => [
      { id: 'role-admin', name: 'مدير النظام', description: 'صلاحية كاملة', permissions: [], isSystem: true, isActive: true },
    ]),
    createRole: vi.fn(async () => ({ id: 'role-new' })),
    updateRole: vi.fn(async () => ({ id: 'role-admin' })),
    deactivateRole: vi.fn(async () => undefined),
  },
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] }, isError: false }),
}));

import RolesPage from '../pages/RolesPage';
import { ALL_PERMISSIONS } from '../../../types/firebase/roles';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/roles']}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  hasPermission.mockReturnValue(true);
});

afterEach(() => cleanup());

describe('RolesPage create/edit dialog', () => {
  it('the create button is passed to the layout actions slot, not orphaned as a first child', async () => {
    render(<RolesPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مدير النظام')).toBeInTheDocument());

    const create = screen.getByRole('button', { name: 'إضافة دور' });
    const heading = screen.getByRole('heading', { level: 1, name: 'الأدوار' });

    // The smallest ancestor containing BOTH the page title and the button is
    // the `PageHeader` — which only happens if the button was handed to the
    // layout's `actions` slot.
    let headerBlock: HTMLElement | null = heading;
    while (headerBlock && !headerBlock.contains(create)) headerBlock = headerBlock.parentElement;
    expect(headerBlock).not.toBeNull();

    // Before: the button was the FIRST CHILD of <EntityPageLayout>, so it
    // rendered in the content column below the header, next to the role cards.
    expect(headerBlock!.contains(screen.getByText('مدير النظام'))).toBe(false);
  });

  it('opens as a modal dialog with an accessible name', async () => {
    render(<RolesPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مدير النظام')).toBeInTheDocument());

    // No dialog before the button is pressed.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'إضافة دور' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    // F8: `role="dialog"` with NO accessible name announced only "dialog".
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    const title = document.getElementById(labelledBy!);
    expect(title?.textContent).toBe('إنشاء دور');
    expect(title).toHaveAttribute('title');
  });

  it('renders every permission checkbox', async () => {
    render(<RolesPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مدير النظام')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'إضافة دور' }));

    const dialog = await screen.findByRole('dialog');
    // A capped permission list is what used to push the save button away.
    expect(ALL_PERMISSIONS.length).toBeGreaterThan(30);
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(ALL_PERMISSIONS.length);
  });

  it('lays the permission checkboxes out in a grid, not a ragged flex-wrap', async () => {
    render(<RolesPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مدير النظام')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'إضافة دور' }));

    const dialog = await screen.findByRole('dialog');
    const grid = within(dialog).getAllByRole('checkbox')[0]!.closest('div.grid');
    // `flex flex-wrap gap-2` produced one chip per line with most of the row
    // empty at 320px.
    expect(grid).not.toBeNull();
    expect(grid!.className).toContain('grid-cols-1');
    expect(grid!.className).toContain('sm:grid-cols-2');
    expect(grid!.className).not.toContain('flex-wrap');
  });

  it('keeps the save button OUTSIDE the scrolling body so it is always reachable', async () => {
    render(<RolesPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مدير النظام')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'إضافة دور' }));

    const dialog = await screen.findByRole('dialog');
    const scroller = dialog.querySelector('.overflow-y-auto');
    expect(scroller).not.toBeNull();

    // The bug: the footer lived INSIDE this scroller, so with ~50 checkboxes
    // "حفظ" scrolled below the fold with no way to reach it.
    const save = within(dialog).getByRole('button', { name: 'حفظ' });
    expect(scroller).not.toContainElement(save);
    expect(save.closest('.overflow-y-auto')).toBeNull();

    // The footer itself is `shrink-0` and wraps.
    const footer = save.parentElement!;
    expect(footer.className).toContain('shrink-0');
    expect(footer.className).toContain('flex-wrap');
  });

  it('closes on Escape, which the old inner-div onKeyDown handler could not always do', async () => {
    render(<RolesPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('مدير النظام')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'إضافة دور' }));
    await screen.findByRole('dialog');

    // The listener lives on `document`, not on the inner panel — so it fires
    // regardless of where focus happens to be.
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
