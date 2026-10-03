import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { NotificationBell } from './NotificationBell';
import { notificationService } from '../../services/NotificationService';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import { ToastProvider } from '../../components/feedback/toast/Toast';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

// `vi.hoisted` because the `vi.mock` factory below is hoisted above the module
// body, so it cannot close over a plain `let` declared afterwards.
const authState = vi.hoisted(() => ({
  user: null as { firebaseUid: string; displayName: string } | null,
}));

// Firebase-free: the service module is stubbed so the firebase chain is never
// loaded. `user` is null by default (no calls fire); the overflow/DOM tests set
// it so rows are actually returned.
vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ user: authState.user, firebaseUser: null, hasPermission: () => false }),
}));

vi.mock('../../services/NotificationService', () => ({
  NOTIFICATION_BELL_LIMIT: 8,
  notificationService: {
    getUnreadCount: vi.fn(async () => 0),
    getByUser: vi.fn(async () => []),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
  },
}));

const ROWS = [
  {
    id: 'n1',
    userId: 'u1',
    title: 'تنبيه مخزون',
    message: 'انخفض رصيد الصنف BD-100 عن الحد الأدنى المحدد في المستودع المركزي-city',
    type: 'warning' as const,
    isRead: false,
    link: '/inventory/stock-levels',
  },
  {
    id: 'n2',
    userId: 'u1',
    title: 'أمر شراء بانتظار الاعتماد',
    message: 'أمر الشراء PO-000123 بانتظار الاعتماد من مسؤول المشتريات',
    type: 'info' as const,
    isRead: true,
  },
];

beforeEach(() => {
  cleanup();
  authState.user = null;
  vi.mocked(notificationService.getUnreadCount).mockResolvedValue(0);
  vi.mocked(notificationService.getByUser).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

function renderBell() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <ToastProvider>
        <NotificationBell />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/**
 * `load()` runs BOTH `fetchUnread` and `fetchRecent`, and the bell polls every
 * 30s. Each failing read raised its own toast, so a persistently broken account
 * produced two toasts per poll, forever — the stack grew past the viewport and
 * buried the page. A permission or connectivity failure is ONE condition, so it
 * is reported once per episode and only re-reported after a load recovers.
 */
describe('NotificationBell failure reporting is once per episode', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('two failing reads on the first poll raise ONE toast, not two', async () => {
    authState.user = { firebaseUid: 'u1', displayName: 'U' };
    vi.mocked(notificationService.getUnreadCount).mockRejectedValue(
      new Error('permission-denied'),
    );
    vi.mocked(notificationService.getByUser).mockRejectedValue(new Error('permission-denied'));

    renderBell();

    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1));
    expect(screen.getByRole('alert')).toHaveTextContent('تعذّر تحميل الإشعارات');
  });

  test('repeated failing polls do not keep adding toasts', async () => {
    authState.user = { firebaseUid: 'u1', displayName: 'U' };
    vi.mocked(notificationService.getUnreadCount).mockRejectedValue(
      new Error('permission-denied'),
    );
    vi.mocked(notificationService.getByUser).mockRejectedValue(new Error('permission-denied'));

    renderBell();
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1));

    // Drive three more poll cycles. `useToast` outside a provider is a no-op, so
    // the observable count is the DOM's.
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }

    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  test('a later failure is reported again after a successful load recovers', async () => {
    // The bell polls on a 30s interval, so recovering and failing again means
    // driving that interval — a permanent mute would hide a genuine new outage,
    // which is the failure mode a naive "only toast the first time" fix creates.
    authState.user = { firebaseUid: 'u1', displayName: 'U' };
    vi.mocked(notificationService.getUnreadCount).mockRejectedValue(new Error('permission-denied'));
    vi.mocked(notificationService.getByUser).mockRejectedValue(new Error('permission-denied'));

    renderBell();
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1));
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    // Poll 2: everything succeeds → the episode is cleared.
    vi.mocked(notificationService.getUnreadCount).mockResolvedValue(0);
    vi.mocked(notificationService.getByUser).mockResolvedValue([]);
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });

    // Poll 3: broken again → a NEW toast, so the operator is not left believing
    // the earlier notification has been the only failure.
    vi.mocked(notificationService.getUnreadCount).mockRejectedValue(new Error('permission-denied'));
    vi.mocked(notificationService.getByUser).mockRejectedValue(new Error('permission-denied'));
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });

    await waitFor(() =>
      expect(screen.getAllByRole('alert').some((el) => /تعذّر تحميل الإشعارات/.test(el.textContent ?? ''))).toBe(true),
    );
  });
});

function openBell() {
  const bell = screen.getByRole('button', { name: 'الإشعارات' });
  fireEvent.click(bell);
  return bell;
}

describe('NotificationBell accessibility', () => {
  test('passes axe checks', async () => {
    const { container } = renderBell();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('bell trigger is labelled and exposes expanded state', () => {
    renderBell();
    const bell = screen.getByRole('button', { name: 'الإشعارات' });
    expect(bell).toHaveAttribute('aria-expanded', 'false');
    expect(bell).toHaveAttribute('aria-haspopup', 'dialog');
  });

  test('opening shows the labelled notifications dialog', async () => {
    const { container } = renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'الإشعارات' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});

describe('NotificationBell panel fits the viewport (A10)', () => {
  test('panel width is clamped to the viewport instead of a fixed 320px', () => {
    renderBell();
    const panel = openBell() && screen.getByRole('dialog');
    const cls = panel.className;
    // `w-80` overflowed a 320px viewport by ~24px.
    expect(cls.split(/\s+/)).not.toContain('w-80');
    expect(cls).toContain('w-[min(20rem,calc(100vw-2rem))]');
  });

  test('panel still anchors to the inline end of the trigger', () => {
    renderBell();
    openBell();
    expect(screen.getByRole('dialog').className).toContain('end-0');
  });
});

describe('NotificationBell keyboard and viewport height (F2)', () => {
  test('the trigger points at the panel it controls while open', () => {
    renderBell();
    const bell = openBell();
    const panel = screen.getByRole('dialog');
    expect(bell).toHaveAttribute('aria-expanded', 'true');
    expect(bell.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.id).not.toBe('');
  });

  test('Escape closes the panel and returns focus to the trigger', () => {
    renderBell();
    const bell = openBell();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(bell).toHaveAttribute('aria-expanded', 'false');
    expect(bell).toHaveFocus();
  });

  test('the list height is capped against the dynamic viewport, not a fixed 320px', () => {
    renderBell();
    openBell();
    const list = screen.getByRole('dialog').querySelector('.overflow-y-auto')!;
    expect(list.className).toContain('max-h-[min(20rem,60dvh)]');
    expect(list.className.split(/\s+/)).not.toContain('max-h-80');
  });

  test('no fixed dismiss overlay covers the trigger, so the toggle stays live', () => {
    renderBell();
    const bell = openBell();
    // The old `fixed inset-0` overlay sat above the trigger and made the bell's
    // own toggle dead while the panel was open.
    expect(document.querySelector('div.fixed.inset-0')).toBeNull();

    fireEvent.click(bell);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('a pointerdown outside the bell closes the panel', () => {
    renderBell();
    openBell();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('NotificationBell row markup (F2)', () => {
  test('no <p> is nested inside a notification row <button>', async () => {
    authState.user = { firebaseUid: 'u1', displayName: 'مستخدم' };
    vi.mocked(notificationService.getByUser).mockResolvedValue(ROWS);

    renderBell();
    openBell();
    await waitFor(() => expect(screen.getByText('تنبيه مخزون')).toBeInTheDocument());

    const rows = screen.getAllByRole('button').filter((b) => b.textContent?.includes('تنبيه مخزون'));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelectorAll('p')).toHaveLength(0);
  });

  test('row text is clamped and the full message stays reachable via title', async () => {
    authState.user = { firebaseUid: 'u1', displayName: 'مستخدم' };
    vi.mocked(notificationService.getByUser).mockResolvedValue(ROWS);

    renderBell();
    openBell();
    await waitFor(() => expect(screen.getByText('تنبيه مخزون')).toBeInTheDocument());

    const message = screen.getByText(ROWS[0]!.message);
    expect(message).toHaveClass('line-clamp-2');
    expect(message).toHaveAttribute('title', ROWS[0]!.message);
  });
});
