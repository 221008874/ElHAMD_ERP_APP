import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppLayout } from './AppLayout';
import { __resetModalStack, createModalId, popModal, pushModal } from '../../lib/modalStack';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

// Avoid firebase init at import time. The layout reads the store through
// selectors (`useAuthStore((s) => s.user)`), so the mock has to honour the
// selector instead of always returning the whole state object.
vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector?: (state: unknown) => unknown) => {
    const state = { user: null, role: null, roleMissing: false, hasPermission: () => false };
    return selector ? selector(state) : state;
  },
}));

// Rendered as a marker rather than null so the suite can assert HOW MANY bells
// the layout mounts — that count is the point of the B11 fix, and a `null`
// mock would make the assertion vacuous.
vi.mock('../components/NotificationBell', () => ({
  NotificationBell: () => <div data-testid="notification-bell" />,
}));

// StatusBanners is stubbed for the same reason NotificationBell is: this suite
// asserts the LAYOUT's landmarks and a11y, and the banner has its own suite
// (src/app/components/__tests__/StatusBanners.test.tsx) covering its content.
// Left mounted it would need the auth store mock above to carry the real
// MISSING_ROLE_ERROR and hasNoUsableRole exports.
vi.mock('../components/StatusBanners', () => ({
  StatusBanners: () => null,
}));

beforeEach(() => {
  cleanup();
  __resetModalStack();
  window.localStorage.clear();
  // jsdom has no matchMedia. The layout's `useIsDesktop` degrades to "mobile"
  // when it is absent, which is the state these regressions are about.
  // @ts-expect-error - deliberately stubbing a missing jsdom API
  delete window.matchMedia;
});

afterEach(() => {
  cleanup();
  __resetModalStack();
});

function renderLayout() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/']}>
        <AppLayout />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Drive the layout's `matchMedia('(min-width: 768px)')` subscription. */
function stubViewport(isDesktop: boolean) {
  const listeners = new Set<(e: MediaQueryListEvent) => void>();
  // @ts-expect-error - deliberately stubbing a missing jsdom API
  window.matchMedia = (query: string) => ({
    matches: query.includes('768px') ? isDesktop : false,
    media: query,
    onchange: null,
    addEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => listeners.add(cb),
    removeEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => listeners.delete(cb),
    dispatchEvent: () => false,
  });
  return {
    /** Simulate a resize crossing the breakpoint. */
    resize(next: boolean) {
      // `act` because the matchMedia listener drives a React state update, and
      // RTL's act environment only flushes updates made inside `act`.
      act(() => {
        for (const cb of listeners) cb({ matches: next } as MediaQueryListEvent);
      });
    },
  };
}

describe('AppLayout accessibility', () => {
  test('passes axe checks', async () => {
    renderLayout();
    const results = await axe(document.body);
    expect(results).toHaveNoViolations();
  });

  test('skip link targets the main content region', () => {
    renderLayout();
    const skip = screen.getByRole('link', { name: 'تخطي إلى المحتوى الرئيسي' });
    expect(skip).toHaveAttribute('href', '#main-content');
    const target = document.getElementById('main-content');
    expect(target).not.toBeNull();
    expect(target).toHaveAttribute('tabindex', '-1');
  });

  test('main landmark is present', () => {
    renderLayout();
    expect(screen.getByRole('main')).toBeInTheDocument();
  });
});

describe('AppLayout narrow-viewport content width (B9)', () => {
  test('main content is p-4 at base and sm:p-6 from 640px, never a fixed p-6', () => {
    renderLayout();
    const main = document.getElementById('main-content')!;
    const cls = main.className;
    expect(cls).toContain('p-4');
    expect(cls).toContain('sm:p-6');
    // A bare `p-6` token (no `sm:` prefix) is the bug: it left 272px of
    // content width at a 320px viewport.
    expect(cls.split(/\s+/)).not.toContain('p-6');
  });
});

describe('AppLayout dynamic viewport height (B10)', () => {
  test('shell declares 100dvh with a 100vh fallback rather than a fixed 100vh', () => {
    renderLayout();
    const shell = document.querySelector('.flex.h-screen')!;
    expect(shell).not.toBeNull();
    expect(shell.className).toContain('h-screen');
    expect(shell.className).toContain('supports-[height:100dvh]:h-[100dvh]');
  });
});

describe('AppLayout single header (B11)', () => {
  test('exactly one <header> element is rendered', () => {
    const { container } = renderLayout();
    expect(container.querySelectorAll('header')).toHaveLength(1);
  });

  test('exactly one NotificationBell is mounted, so the 30s poll runs once', () => {
    renderLayout();
    expect(screen.getAllByTestId('notification-bell')).toHaveLength(1);
  });
});

describe('AppLayout off-canvas drawer inertness (B12)', () => {
  test('sidebar is inert on mobile while the drawer is closed', () => {
    renderLayout();
    const sidebar = document.getElementById('app-sidebar')!;
    expect(sidebar).toHaveAttribute('inert');
    expect(sidebar).toHaveAttribute('aria-hidden', 'true');
  });

  test('<main> is inert while the mobile drawer is open, and released on close', () => {
    renderLayout();
    const main = screen.getByRole('main');
    const sidebar = document.getElementById('app-sidebar')!;
    expect(main).not.toHaveAttribute('inert');

    fireEvent.click(screen.getByRole('button', { name: 'فتح القائمة' }));

    expect(main).toHaveAttribute('inert');
    expect(sidebar).not.toHaveAttribute('inert');
    expect(sidebar).not.toHaveAttribute('aria-hidden');

    // Escape is the documented close affordance for the open drawer.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(main).not.toHaveAttribute('inert');
    expect(sidebar).toHaveAttribute('inert');
  });

  test('crossing the md breakpoint in either direction re-evaluates inert (no render-time innerWidth)', () => {
    const viewport = stubViewport(false);
    renderLayout();
    const main = screen.getByRole('main');
    const sidebar = document.getElementById('app-sidebar')!;

    // On desktop the sidebar is permanently visible: never inert, never hidden.
    viewport.resize(true);
    expect(sidebar).not.toHaveAttribute('inert');
    expect(sidebar).not.toHaveAttribute('aria-hidden');
    expect(main).not.toHaveAttribute('inert');

    // And back to mobile it is inert again.
    viewport.resize(false);
    expect(sidebar).toHaveAttribute('inert');
    expect(sidebar).toHaveAttribute('aria-hidden', 'true');
  });

  test('an open drawer closes itself when the viewport grows to desktop', () => {
    const viewport = stubViewport(false);
    renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'فتح القائمة' }));
    expect(screen.getByRole('main')).toHaveAttribute('inert');

    viewport.resize(true);
    expect(screen.getByRole('main')).not.toHaveAttribute('inert');
  });

  test('focus moves into the open drawer and returns to the trigger on close', () => {
    renderLayout();
    const hamburger = screen.getByRole('button', { name: 'فتح القائمة' });
    const sidebar = document.getElementById('app-sidebar')!;

    fireEvent.click(hamburger);
    // `<main>` is now inert, so a focused element inside it would be blurred by
    // the browser and the user's focus position lost to <body>.
    expect(sidebar).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(hamburger).toHaveFocus();
  });

  test('the drawer container is programmatically focusable but not a tab stop', () => {
    renderLayout();
    const sidebar = document.getElementById('app-sidebar')!;
    expect(sidebar).toHaveAttribute('tabindex', '-1');
  });
});

describe('AppLayout command palette shortcut', () => {
  test('Ctrl+K opens the palette and Escape closes it', async () => {
    renderLayout();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: 'لوحة الأوامر' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'لوحة الأوامر' })).not.toBeInTheDocument(),
    );
  });

  test('Ctrl+K is ignored while another dialog owns the keyboard', () => {
    renderLayout();
    const id = createModalId();
    pushModal(id);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'لوحة الأوامر' })).not.toBeInTheDocument();
    popModal(id);
  });
});
