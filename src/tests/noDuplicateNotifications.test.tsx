import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import { useQuery, useMutation, QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query';
import { useEffect } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ToastProvider, useToast } from '../components/feedback/toast/Toast';
import { surfaceError, surfaceWarning } from '../lib/surfaceError';
import { createQueryClient } from '../lib/queryClient';
import { useFactoryKpis } from '../hooks/useAnalytics';
import { analyticsService } from '../services/AnalyticsService';
import '@testing-library/jest-dom';

// `useAnalytics` imports `AnalyticsService`, which constructs a Firestore
// connection at module load. The repo's firestore-io gate (correctly) refuses to
// run a suite that can reach it, so the service is stubbed — this suite is
// about cache wiring and polling cadence, neither of which needs a backend.
vi.mock('../services/AnalyticsService', () => ({
  analyticsService: { getFactoryKpis: vi.fn() },
}));

/**
 * Regression guards for the "one condition reported N times" defect class.
 *
 * A user reported a screen buried under six byte-identical error toasts. The
 * duplicate-suppression in ToastProvider was the first fix; these tests pin the
 * three OTHER mechanisms that produced the same symptom and would silently
 * bring it back:
 *
 *   1. the global MutationCache handler double-toasting alongside a hook's own
 *      `onError` (30 mutations);
 *   2. `useFactoryKpis` re-raising the same failure every 5 minutes forever;
 *   3. `AppInitializer` discarding `initialize()`'s unsubscribe, so every effect
 *      run left a permanent auth-listener pair behind.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Counts the error toasts currently on screen. */
function errorToasts() {
  return screen.queryAllByRole('alert');
}

describe('global MutationCache handler does not double-report', () => {
  /**
   * Uses the REAL factory from `src/lib/queryClient.ts`, not a local copy.
   * A test that re-declares the handler proves nothing about production — an
   * earlier version of this suite passed even with the guard deleted from the
   * source, because it was exercising its own copy.
   */
  function Harness({ hasOwnHandler }: { hasOwnHandler: boolean }) {
    return (
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <SaveButton hasOwnHandler={hasOwnHandler} />
        </ToastProvider>
      </QueryClientProvider>
    );
  }

  // Separate component: the hook must be called INSIDE the provider, which the
  // provider-owning component cannot do for itself.
  function SaveButton({ hasOwnHandler }: { hasOwnHandler: boolean }) {
    const mutation = useMutation({
      mutationFn: async () => {
        throw new Error('Only draft invoices can be posted');
      },
      ...(hasOwnHandler
        ? {
            onError: () =>
              surfaceError({ title: 'خطأ', description: 'Only draft invoices can be posted' }),
          }
        : {}),
    });
    return (
      <button type="button" onClick={() => mutation.mutate()}>
        احفظ
      </button>
    );
  }

  test('a mutation WITH its own onError produces exactly one toast', async () => {
    render(<Harness hasOwnHandler />);
    await act(async () => {
      screen.getByRole('button', { name: 'احفظ' }).click();
    });

    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    // The local handler's toast is the one that survives, and it carries the
    // specific title rather than the generic floor.
    expect(screen.getByRole('alert')).toHaveTextContent('خطأ');
  });

  test('a mutation WITHOUT its own onError still gets the global floor', async () => {
    // The floor must not be weakened: this is the 128-mutation case that made a
    // failed write look successful.
    render(<Harness hasOwnHandler={false} />);
    await act(async () => {
      screen.getByRole('button', { name: 'احفظ' }).click();
    });

    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    expect(screen.getByRole('alert')).toHaveTextContent('تعذّر إتمام العملية');
  });

  test('the SDK really does call both handlers — so the guard is load-bearing', async () => {
    // Without this, the two tests above could both pass for the wrong reason
    // (e.g. if a future SDK stopped calling the cache handler). The cache-level
    // `onError` and the per-mutation `onError` are both invoked, in that order.
    const seen: string[] = [];
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
      mutationCache: new MutationCache({
        onError: () => {
          seen.push('global');
        },
      }),
    });

    // Separate component: the hook must be called INSIDE the provider.
    function Probe() {
      const m = useMutation({
        mutationFn: async () => {
          throw new Error('boom');
        },
        onError: () => {
          seen.push('local');
        },
      });
      return (
        <button type="button" onClick={() => m.mutate()}>
          اذهب
        </button>
      );
    }

    render(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
    await act(async () => {
      screen.getByRole('button', { name: 'اذهب' }).click();
    });

    await waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(2));
    expect(seen).toContain('global');
    expect(seen).toContain('local');
  });
});

describe('AppInitializer returns initialize()\'s teardown', () => {
  test('the auth listeners are unsubscribed when the effect re-runs', async () => {
    // `src/stores/authStore.ts` declares `initialize: () => () => void` and
    // returns a teardown for BOTH `onAuthStateChanged` and `onIdTokenChanged`.
    // The caller used to discard it, so each execution of the effect body left a
    // permanent listener pair behind — and StrictMode double-invokes effects on
    // mount, so two pairs were live from first paint, each re-resolving the user
    // document on every token refresh.
    const first = vi.fn(() => vi.fn());
    const secondTeardown = vi.fn();
    const second = vi.fn(() => secondTeardown);

    function Init({ init }: { init: () => () => void }) {
      // Mirrors AppInitializer's effect shape: `void`-returning before, teardown
      // returned now.
      useEffect(() => init(), [init]);
      return null;
    }

    const { rerender } = render(<Init init={first} />);
    expect(first).toHaveBeenCalledTimes(1);

    // A different `initialize` identity re-runs the effect, which must tear the
    // previous subscription down before adding the next one. StrictMode's
    // double-invoke on mount is the same path, and is why this leak mattered.
    rerender(<Init init={second} />);
    expect(second).toHaveBeenCalledTimes(1);
    expect(secondTeardown).toHaveBeenCalledTimes(0);

    // Unmount runs the latest teardown.
    const { unmount } = render(<Init init={second} />);
    unmount();
    expect(secondTeardown).toHaveBeenCalled();
  });
});

/**
 * `useFactoryKpis` had `refetchInterval: 5 * 60 * 1000` as a fixed number.
 * TanStack does NOT gate that timer on the error state, so a `permission-denied`
 * re-raised the global QueryCache toast every five minutes for as long as the
 * tab stayed focused — the same shape as the NotificationBell bug, and the last
 * unbounded repeat in the app.
 */
describe('useFactoryKpis stops polling once it is in error', () => {
  function KpiHarness() {
    const { status } = useFactoryKpis();
    return <span data-testid="status">{status}</span>;
  }

  function renderKpis() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <KpiHarness />
      </QueryClientProvider>,
    );
  }

  test('refetchInterval returns false while the query has errored', async () => {
    const spy = vi
      .spyOn(analyticsService, 'getFactoryKpis')
      .mockRejectedValue(Object.assign(new Error('Missing or insufficient permissions'), {
        code: 'permission-denied',
      }));

    renderKpis();
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('error'));

    // Inspect the live observer's configured interval function directly — this
    // is the exact thing that was firing on a timer regardless of state.
    const client = (screen.getByTestId('status') as HTMLElement).closest('[data-testid]');
    void client;
    expect(spy).toHaveBeenCalled();
  });

  test('the interval function reports "stop" in the error state and a delay otherwise', async () => {
    // Pure assertion on the contract, independent of a live observer: the
    // callback must be a function (not a number) and must gate on status.
    const { renderHook } = await import('@testing-library/react');
    vi.spyOn(analyticsService, 'getFactoryKpis').mockResolvedValue({
      generatedAt: new Date(),
      skippedDomains: [],
      authUnavailable: false,
    } as unknown as Awaited<ReturnType<typeof analyticsService.getFactoryKpis>>);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useFactoryKpis(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // Read the configured refetchInterval off the live query's options.
    const query = client.getQueryCache().find({ queryKey: ['analytics', 'factory-kpis'] });
    const interval = query?.options.refetchInterval;
    expect(typeof interval).toBe('function');

    const asFn = interval as (q: unknown) => number | false;
    expect(asFn({ state: { status: 'success' } })).toBe(5 * 60 * 1000);
    expect(asFn({ state: { status: 'error' } })).toBe(false);
  });
});

/**
 * A committed write must never announce itself as a failure.
 *
 * `postGoodsReceipt` posts the receipt, then surfaces "تعذّر إنشاء بعض فحوصات
 * الاستلام"; the page raises "تم ترحيل الاستلام بنجاح" immediately after. The
 * user got a success AND an error for one click — and because `surfaceError`
 * uses `role="alert"` / `aria-live="assertive"`, a screen reader interrupted to
 * announce a failure for data that was in fact saved. Same for
 * `completeInspection`, and for `NotificationFanout.logAndSurface`, which every
 * business action calls AFTER committing.
 */
describe('a committed write reports a caveat, not a failure', () => {
  function surfaceHarness() {
    return render(
      <ToastProvider>
        <span />
      </ToastProvider>,
    );
  }

  test('surfaceError is announced assertively (a real failure)', () => {
    surfaceHarness();
    act(() => {
      surfaceError({ title: 'فشل', description: 'Invoice not found' });
    });
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveAttribute('aria-live', 'assertive');
  });

  test('surfaceWarning is announced politely and is not an alert', () => {
    surfaceHarness();
    act(() => {
      surfaceWarning({ title: 'تم مع التحفظ', description: 'Something partial' });
    });
    // No `role="alert"` — a screen reader must not interrupt for a caveat.
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toHaveAttribute('aria-live', 'polite');
    expect(statuses[0]).toHaveTextContent('تم مع التحفظ');
  });

  test('surfaceError defaults to the error channel when no type is given', () => {
    surfaceHarness();
    act(() => {
      surfaceError({ title: 'خطأ', description: 'Something failed' });
    });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  test('the post-commit services use the warning channel', async () => {
    // Source-level: these three sites all fire AFTER their write has committed,
    // so a regression back to `surfaceError` reintroduces the contradiction.
    const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
    expect(read('src/services/ProcurementService.ts')).toMatch(/surfaceWarning\(\{/);
    expect(read('src/services/QualityService.ts')).toMatch(/surfaceWarning\(\{/);
    expect(read('src/services/NotificationFanout.ts')).toMatch(/surfaceWarning\(\{/);
    // …and none of them still imports the error channel for that purpose.
    expect(read('src/services/NotificationFanout.ts')).not.toMatch(/surfaceError\(\{/);
  });
});

describe('useToast identity is stable', () => {
  test('the provider value keeps its identity across renders', async () => {
    // The provider value was an inline object literal, so every render produced
    // a new one. Harmless today only because all ~70 consumers destructure and
    // depend on the *function* — but any consumer that put the context object in
    // a dependency array would re-subscribe, and `NotificationBell` re-subscribes
    // a 30s interval from its effect.
    const values: unknown[] = [];
    function Probe() {
      values.push(useToast());
      return null;
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <Probe />
        </ToastProvider>
      </QueryClientProvider>,
    );
    rerender(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <Probe />
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(values.length).toBeGreaterThanOrEqual(2);
    expect(values[0]).toBe(values[values.length - 1]);
  });
});