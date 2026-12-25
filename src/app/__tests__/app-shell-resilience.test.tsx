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

    const panel = screen.getByRole('heading', { name: 'تعذّر عرض هذه الشاشة' })
      .closest('div.flex.min-h-screen')!;
    const cls = classesOf(panel);
    expect(cls).toContain('p-4');
    expect(cls).toContain('sm:p-8');
    expect(cls).not.toContain('p-8');
  });

  test('never renders the raw English error string', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    // This replaces the old "isolate the Latin string with dir=ltr +
    // unicode-bidi:isolate" assertion. Isolating the text was the right fix for
    // the bidi problem it was solving (audit C17), but keeping the text at all
    // was the actual defect: the users of this app read Arabic, so a raw
    // `TypeError: Cannot read properties of undefined` is not information, and
    // it can carry an internal identifier. The boundary now shows Arabic and
    // keeps the English in the console for support.
    expect(screen.queryByText(/cannot read properties of undefined/i)).not.toBeInTheDocument();
    expect(document.body.textContent).toMatch(/[\u0600-\u06FF]/);
    expect(document.body.textContent).toContain('تعذّر عرض هذه الشاشة');
  });

  test('tells the user the error was recorded, and what to say to support', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    // A crash with no Arabic translation can only honestly promise "we logged
    // it"; the user needs to know that, and needs a way to identify which
    // screen produced it.
    expect(screen.getByText(/سجّل الخروج ثم أعد الدخول|راجع مدير النظام|لم يتم حفظ/)).toBeTruthy();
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
    const panel = screen.getByRole('heading', { name: 'تعذّر عرض هذه الشاشة' })
      .closest('div.flex.min-h-\\[60vh\\]')!;
    const cls = classesOf(panel);
    expect(cls).toContain('p-4');
    expect(cls).toContain('sm:p-8');
    expect(cls).not.toContain('p-8');
  });

  test('a failed lazy chunk explains itself instead of leaking the loader error', () => {
    // The chunk-load message makes RouteError attempt a one-shot reload; the
    // guard is pre-set so the test asserts the markup, not jsdom navigation.
    sessionStorage.setItem('route-error-reloaded', '1');
    render(
      <MemoryRouter>
        <RouteError error={new Error('Failed to fetch dynamically imported module: /src/x.js')} />
      </MemoryRouter>,
    );

    // This is the one route error with a known cause AND a known fix, so it
    // gets specific copy ("we reloaded for you, try again") rather than the
    // generic fallback. The loader's English is what previously made it into
    // the screen (audit C17 isolated it for bidi; the defect was showing it).
    expect(screen.queryByText(/Failed to fetch dynamically imported module/i)).not.toBeInTheDocument();
    expect(screen.getByText(/تعذّر تحميل الشاشة المطلوبة/)).toBeInTheDocument();
  });

  test('a route error is recorded for support', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <MemoryRouter>
        <RouteError error={new Error('boom')} />
      </MemoryRouter>,
    );
    // RouteError used to display the error and log nothing, so a route crash
    // could never reach support at all.
    expect(spy).toHaveBeenCalledWith('[RouteError] Uncaught route render error:', expect.any(Error));
  });

  test('an already-Arabic rejection value is passed through unchanged', () => {
    render(
      <MemoryRouter>
        <RouteError error={'نص خام'} />
      </MemoryRouter>,
    );
    expect(screen.getByText('نص خام')).toBeInTheDocument();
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
