import { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import {
  QueryClient,
  QueryClientProvider,
  MutationCache,
  QueryCache,
} from '@tanstack/react-query';
import { router } from './app/routes';
import { useAuthStore } from './stores/authStore';
import { AuthorizationService } from './services/AuthorizationService';
import { ErrorBoundary } from './app/components/ErrorBoundary';
import { surfaceError } from './lib/surfaceError';

/**
 * A read that fails is the harder half of this problem, because TanStack Query
 * resolves a query with `data === undefined` on rejection, and the dashboards
 * and list pages then treat undefined as "empty". `AuditLogsPage` rendered
 * "there are no logs" whenever the audit trail could not be read — a false
 * negative on a compliance surface — and the five dashboards collapsed to an
 * empty card grid plus "no low-stock products" / "لا توجد…". Nothing threw, so
 * nothing was caught.
 *
 * Handling it once here means a failed read always reaches the user as a
 * message, without touching the 26 individual hooks. Per-query `isError`
 * handling still works and still takes precedence where a page renders its own
 * error state; this is the floor, not a replacement.
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      retry: 1,
      // Deliberately false. `persistentLocalCache` in src/lib/firebase.ts keeps
      // serving the last snapshot when the connection drops, so this is what
      // makes offline reads free of Firestore charges — at the cost of a stale
      // read on tab focus. The offline banner in AppLayout is what makes that
      // trade visible to the user; see src/app/components/StatusBanners.tsx.
      refetchOnWindowFocus: false,
    },
    // 128 of the app's useMutation definitions declared no onError/onSettled, so
    // a rejected write (a service guard, a denied permission, a closed fiscal
    // period, a self-approval block) was swallowed by .mutate() and the UI
    // looked exactly as it did on success: the confirm dialog closed, the list
    // never changed, and no message appeared. Handling it once here means a
    // failed write can never again look successful, without touching the
    // business rules or the individual hooks.
    mutations: {
      retry: false,
    },
  },
  queryCache: new QueryCache({
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      surfaceError({
        title: 'تعذّر تحميل البيانات',
        description: message,
      });
    },
  }),
  mutationCache: new MutationCache({
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      surfaceError({
        title: 'تعذّر إتمام العملية',
        description: message,
      });
    },
  }),
});

/**
 * Nothing in the app listened for `error` or `unhandledrejection`. Every
 * floating promise — a `void exportFn()`, a `void markAsRead(id)`, a
 * `try/finally` with no `catch` — therefore vanished silently: the menu closed,
 * the button reset, nothing was shown, and the user believed the write had
 * succeeded. Routing both events into `surfaceError` is what makes those
 * failures visible, and it needs no per-call-site discipline to keep working.
 */
function installGlobalErrorHandlers(): void {
  if (typeof window === 'undefined') return;

  window.addEventListener('error', (event) => {
    // Resource load failures (a <script> or <img> that 404'd) surface here too
    // and are not the user's problem to read about.
    if (event.target && event.target !== window) return;
    surfaceError({
      title: 'حدث خطأ غير متوقع',
      description: (event.error as Error | undefined)?.message ?? event.message,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    // `preventDefault` stops the browser printing its own English console dump
    // on top of ours; the original reason is still logged by `surfaceError`.
    event.preventDefault();
    surfaceError({
      title: 'تعذّر إتمام العملية',
      description: (event.reason as Error | undefined)?.message ?? String(event.reason),
    });
  });
}

if (typeof window !== 'undefined') installGlobalErrorHandlers();

function AppInitializer({ children }: { children: React.ReactNode }) {
  const initialize = useAuthStore((s) => s.initialize);
  const isInitialized = useAuthStore((s) => s.isInitialized);

  useEffect(() => {
    // PHASE 2: AuthorizationService.init() was previously never called outside
    // its own unit test, so its permission cache was only ever bounded by the
    // 60s TTL. Installing the onIdTokenChanged listener here makes a sign-out
    // or token refresh drop the cached activation/permission verdict
    // immediately, which is what keeps a deactivated account from lingering in
    // the client after the server has already refused it. init() is idempotent.
    AuthorizationService.init();
    initialize();
  }, [initialize]);

  if (!isInitialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        {/* `authStore.initialize` only sets `isInitialized` once
            `onAuthStateChanged` invokes its callback. If Firebase stalls during
            token restore that callback never arrives and the spinner above ran
            forever with no message and no retry — the one screen where the user
            has no way out but the browser refresh button. */}
        <p className="sr-only">جارٍ التحميل...</p>
      </div>
    );
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <AppInitializer>
          <RouterProvider router={router} />
        </AppInitializer>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}
