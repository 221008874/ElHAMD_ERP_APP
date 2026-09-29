import { render, screen, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom';

import { ErrorBoundary } from '../components/ErrorBoundary';
import { RouteError } from '../components/RouteError';
import NotFoundPage from '../pages/NotFoundPage';
import { PageTransition } from '../../components/motion/PageTransition';
import { LoadingState } from '../../components/feedback/LoadingState';
import { PageSpinner } from '../../components/layout/PageSpinner';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function classesOf(el: Element | null | undefined): string[] {
  return (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

function Boom(): never {
  throw new Error('TypeError: cannot read properties of undefined (reading "id")');
}

describe('ErrorBoundary (D18, D18b)', () => {
  test('renders its panel with narrow-friendly padding', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    const panel = screen.getByRole('heading', { name: 'حدث خطأ ما' })
      .closest('div.flex.min-h-screen')!;
    const cls = classesOf(panel);
    expect(cls).toContain('p-4');
    expect(cls).toContain('sm:p-8');
    expect(cls).not.toContain('p-8');
  });

  test('isolates the raw Latin error string from the RTL block', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    const message = screen.getByText(/cannot read properties of undefined/);
    const wrapper = message.parentElement!;
    expect(wrapper.getAttribute('dir')).toBe('ltr');
    expect(wrapper.style.unicodeBidi).toBe('isolate');
  });

  test('offers a way back to the dashboard, so a crash is not a dead end', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    // The boundary can sit above the whole shell; without this the user is left
    // with no navigation at all.
    const link = screen.getByRole('link', { name: 'العودة للوحة التحكم' });
    expect(link).toHaveAttribute('href', '/');
  });

  test('the two recovery actions sit on a wrapping row', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    const retry = screen.getByRole('button', { name: 'حاول مرة أخرى' });
    const row = retry.parentElement!;
    expect(classesOf(row)).toEqual(expect.arrayContaining(['flex-wrap', 'justify-center', 'gap-3']));
  });

  test('children render normally when nothing throws', () => {
    render(
      <ErrorBoundary>
        <p>المحتوى</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('المحتوى')).toBeInTheDocument();
  });
});

describe('RouteError (D18, C17)', () => {
  test('renders with narrow-friendly padding', () => {
    render(
      <MemoryRouter>
        <RouteError error={new Error('boom')} />
      </MemoryRouter>,
    );
    const panel = screen.getByRole('heading', { name: 'حدث خطأ ما' })
      .closest('div.flex.min-h-\\[60vh\\]')!;
    const cls = classesOf(panel);
    expect(cls).toContain('p-4');
    expect(cls).toContain('sm:p-8');
    expect(cls).not.toContain('p-8');
  });

  test('isolates the raw error string so bidi cannot reorder it', () => {
    // The chunk-load message makes RouteError attempt a one-shot reload; the
    // guard is pre-set so the test asserts the markup, not jsdom navigation.
    sessionStorage.setItem('route-error-reloaded', '1');
    render(
      <MemoryRouter>
        <RouteError error={new Error('Failed to fetch dynamically imported module: /src/x.js')} />
      </MemoryRouter>,
    );
    const message = screen.getByText(/Failed to fetch dynamically imported module/);
    const wrapper = message.parentElement!;
    expect(wrapper.getAttribute('dir')).toBe('ltr');
    expect(wrapper.style.unicodeBidi).toBe('isolate');
  });

  test('falls back to Arabic copy for a non-Error value', () => {
    render(
      <MemoryRouter>
        <RouteError error={'نص خام'} />
      </MemoryRouter>,
    );
    expect(screen.getByText('حدث خطأ غير متوقع')).toBeInTheDocument();
  });
});

describe('NotFoundPage (D17)', () => {
  test('the two actions sit on a wrapping, centred row', () => {
    render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>,
    );
    const back = screen.getByRole('button', { name: 'رجوع' });
    const row = back.parentElement!;
    const cls = classesOf(row);
    expect(cls).toEqual(expect.arrayContaining(['flex-wrap', 'justify-center', 'gap-3']));
  });

  test('neither action label can break mid-word', () => {
    render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>,
    );
    for (const el of [
      screen.getByRole('button', { name: 'رجوع' }),
      screen.getByRole('link', { name: 'الذهاب إلى لوحة التحكم' }),
    ]) {
      expect(classesOf(el)).toContain('whitespace-nowrap');
    }
  });

  test('the page itself has horizontal padding at 320px', () => {
    const { container } = render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>,
    );
    expect(classesOf(container.firstElementChild)).toContain('px-4');
  });
});

describe('PageTransition', () => {
  test('animates opacity only, so the wrapper never becomes a stacking context', () => {
    const { container } = render(<PageTransition>المحتوى</PageTransition>);
    const wrapper = container.firstElementChild!;
    const cls = classesOf(wrapper);
    // A residual `transform` from a `y: 8 → 0` animation made the page wrapper
    // a stacking context that portalled popovers competed with.
    expect(cls.filter((c) => c.startsWith('translate'))).toHaveLength(0);
    expect(cls.filter((c) => c.includes('transform'))).toHaveLength(0);
    expect(screen.getByText('المحتوى')).toBeInTheDocument();
  });
});

describe('LoadingState and PageSpinner', () => {
  test('both expose a live status region', () => {
    render(<LoadingState />);
    expect(screen.getByText('جاري التحميل...')).toBeInTheDocument();
    cleanup();
    render(<PageSpinner />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
  });
});

describe('ProtectedRoute spinner reuse (G-CONSISTENCY)', () => {
  test('the protected route renders the shared PageSpinner, not a private copy', async () => {
    vi.resetModules();
    const authState = { isInitialized: true, isLoading: true, user: null };
    vi.doMock('../../stores/authStore', () => ({
      useAuthStore: () => authState,
    }));
    const { ProtectedRoute } = await import('../components/ProtectedRoute');
    const { AuthLayout } = await import('../layouts/AuthLayout');

    const protectedTree = render(
      <MemoryRouter>
        <ProtectedRoute>
          <p>محتوى</p>
        </ProtectedRoute>
      </MemoryRouter>,
    );
    expect(protectedTree.container.querySelector('[role="status"]')).not.toBeNull();
    cleanup();

    const authTree = render(
      <MemoryRouter>
        <AuthLayout>
          <p>محتوى</p>
        </AuthLayout>
      </MemoryRouter>,
    );
    expect(authTree.container.querySelector('[role="status"]')).not.toBeNull();
    act(() => {});
  });
});
