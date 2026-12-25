/**
 * H3 — the notifications page paginates server-side instead of rendering
 * whatever a single unbounded mailbox read returned, and reports a read
 * failure instead of an empty inbox.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

const service = vi.hoisted(() => ({
  getByUser: vi.fn(),
  getByUserPage: vi.fn(),
  getUnreadCount: vi.fn(),
  markAsRead: vi.fn(),
  markAllAsRead: vi.fn(),
}));

vi.mock('../../../services/NotificationService', () => ({
  notificationService: service,
  NOTIFICATION_PAGE_SIZE: 20,
  NOTIFICATION_BELL_LIMIT: 10,
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { firebaseUid: 'alice' }, firebaseUser: { uid: 'alice' } }),
}));

const NotificationsPage = (await import('../pages/NotificationsPage')).default;

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return render(createElement(NotificationsPage), { wrapper });
}

async function clickNextPage() {
  const next = screen.getByRole('button', { name: 'الصفحة التالية' }) as HTMLButtonElement;
  await act(async () => {
    fireEvent.click(next);
  });
  return next;
}

function page(ids: string[], hasMore: boolean) {
  return {
    data: ids.map((id) => ({
      id, title: `T-${id}`, message: `M-${id}`, type: 'info', isRead: false,
      createdAt: { toDate: () => new Date('2026-06-01') },
    })),
    hasMore,
    lastCursor: hasMore ? { id: `cur-${ids[ids.length - 1]}` } : undefined,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  service.getByUserPage.mockResolvedValue(page(['n1', 'n2'], true));
  service.getUnreadCount.mockResolvedValue(2);
  service.markAsRead.mockResolvedValue(undefined);
  service.markAllAsRead.mockResolvedValue({ markedCount: 2, failedCount: 0, failures: [], unreadScanned: 2, capped: false });
});

describe('H3 — notifications page pagination', () => {
  it('requests one bounded page, not the whole mailbox', async () => {
    renderPage();
    await waitFor(() => expect(service.getByUserPage).toHaveBeenCalled());
    expect(service.getByUserPage.mock.calls[0]![0]).toBe('alice');
    expect(service.getByUserPage.mock.calls[0]![1]).toMatchObject({ limitCount: 20 });
    expect(service.getByUser).not.toHaveBeenCalled();
  });

  it('asks for the unread count with an aggregate count, not a list', async () => {
    renderPage();
    await waitFor(() => expect(service.getUnreadCount).toHaveBeenCalledWith('alice'));
  });

  it('renders only the rows of the loaded page', async () => {
    renderPage();
    expect(await screen.findByText('T-n1')).toBeTruthy();
    expect(screen.getByText('T-n2')).toBeTruthy();
    expect(screen.queryByText('T-n3')).toBeNull();
  });

  it('offers a next page and passes the cursor when there is more', async () => {
    renderPage();
    await screen.findByText('T-n1');
    const next = await clickNextPage();
    expect(next.disabled).toBe(false);
    await waitFor(() => expect(service.getByUserPage).toHaveBeenCalledTimes(2));
    expect(service.getByUserPage.mock.calls[1]![1]).toMatchObject({ cursor: { id: 'cur-n2' } });
  });

  it('disables the next page on the last page', async () => {
    service.getByUserPage.mockResolvedValue(page(['n1'], false));
    renderPage();
    await screen.findByText('T-n1');
    await waitFor(() => expect(service.getUnreadCount).toHaveBeenCalled());
    expect((screen.getByRole('button', { name: 'الصفحة التالية' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('surfaces a failed mailbox read instead of an empty inbox', async () => {
    service.getByUserPage.mockRejectedValue(new Error('PERMISSION_DENIED: notifications'));
    renderPage();
    // This assertion used to be `findByText(/PERMISSION_DENIED: notifications/)` —
    // i.e. the test PINNED the raw rejection as the visible message, which is the
    // defect. `errorMessages.codeMatches` folds the underscored Firestore code
    // onto `permission-denied`, so the refusal is translated to its own Arabic
    // (naming the remedy) rather than degrading to a generic one. The contract
    // asserted here is the one the UI depends on: a failure is still surfaced,
    // and it is Arabic-only.
    expect(await screen.findByText(/لا تملك صلاحية/)).toBeTruthy();
    expect(screen.queryByText(/PERMISSION_DENIED/)).toBeNull();
    // The page's own generic load fallback is no longer reached, because the
    // refusal is now recognised rather than unknown.
    expect(screen.queryByText(/تعذّر تحميل الإشعارات/)).toBeNull();
  });
});
